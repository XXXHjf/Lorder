import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { WORKER_ADAPTER_IDS, type LorderConfig, type WorkerAdapterId } from '../config/schema.js';
import { antigravityAdapter } from './adapters/antigravity.js';
import { claudeCodeAdapter } from './adapters/claude-code.js';
import { codexAdapter } from './adapters/codex.js';
import { customAdapter } from './adapters/custom.js';
import { diagnosticText, isMissingPath, limitDiagnostic } from './process.js';
import { readSessionSandbox, saveSessionSandbox } from './sessions.js';
import { WORKER_MODES, type WorkerAdapter, type WorkerRunRequest, type WorkerRunResult } from './types.js';

export * from './types.js';
export { runDoctor } from './doctor.js';

const adapters: Record<WorkerAdapterId, WorkerAdapter> = {
  codex: codexAdapter,
  'claude-code': claudeCodeAdapter,
  antigravity: antigravityAdapter,
  custom: customAdapter,
};

const reviewPrompts = {
  en: 'Review the current workspace changes for bugs, regressions, and missing tests. Report actionable findings with file and line references, in order of severity. Do not edit files.',
  'zh-CN': '审查当前工作区的改动，查找缺陷、回归问题和缺失的测试。按严重程度列出可执行的发现，注明文件和行号。不要修改文件。',
};

function workerInstructions(config: LorderConfig, sandbox: WorkerRunResult['sandbox']): string {
  const limit = config.delegation.thresholds.inspectMaxSummaryLines;
  const readOnly = sandbox === 'read-only';
  if (config.ruleLanguage === 'zh-CN') {
    return '你是后台工兵。仅执行主控交付的任务，禁止再次委派或调用 lorder run。\n' + (readOnly
      ? `仅进行只读排查或审查，禁止修改文件。摘要不超过 ${limit} 行。`
      : '严格守住任务单指定的文件边界。禁止 git commit、git push 或擅自安装依赖。禁止添加多余的兜底逻辑、双写或兼容开关。');
  }
  return 'You are a worker. Only perform the assigned task. Do not delegate or invoke lorder run.\n' + (readOnly
    ? `Read only. Do not modify files. Limit the summary to ${limit} lines.`
    : 'Stay within the assigned files. Do not commit, push, install unrequested dependencies, or add redundant fallbacks, dual writes or compatibility flags.');
}

export async function runWorker(config: LorderConfig, request: WorkerRunRequest, env = process.env): Promise<WorkerRunResult> {
  try {
    return await executeWorker(config, request, env);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(limitDiagnostic(message));
  }
}

async function executeWorker(config: LorderConfig, request: WorkerRunRequest, env: NodeJS.ProcessEnv): Promise<WorkerRunResult> {
  if (env.LORDER_WORKER === '1') throw new Error('Workers cannot delegate to another worker via lorder run.');
  const { mode } = request;
  if (!WORKER_MODES.includes(mode)) {
    throw new Error('Invalid worker mode "' + mode + '". Choose ' + WORKER_MODES.join(', ') + '.');
  }

  const worker = request.worker ?? config.defaultWorker;
  if (!WORKER_ADAPTER_IDS.includes(worker)) throw new Error('Unknown worker "' + worker + '".');
  if (request.worktree && (worker !== 'codex' || mode !== 'exec')) {
    throw new Error('--worktree is only supported for codex exec (--worker codex --mode exec).');
  }
  const settings = config.workers[worker];
  if (!settings.enabled) throw new Error('Worker "' + worker + '" is disabled in the config.');

  if (request.resumeWrite && mode !== 'resume') throw new Error('--resume-write requires --mode resume.');
  const sessionId = mode === 'resume' ? request.sessionId?.trim() || null : null;
  if (mode === 'resume' && !sessionId) throw new Error('Resume requires a non-empty session ID (--session).');
  if (sessionId?.startsWith('-')) throw new Error('The session ID (--session) cannot start with "-".');

  if (!request.workdir.trim()) throw new Error('A non-empty workdir is required.');
  const workdir = resolve(request.workdir);
  const directory = await stat(workdir).catch((error: unknown) => {
    if (!isMissingPath(error)) throw error;
    throw new Error('Working directory not found: "' + workdir + '".', { cause: error });
  });
  if (!directory.isDirectory()) throw new Error('Workdir is not a directory: "' + workdir + '".');

  let prompt = request.prompt;
  if (!prompt?.trim() && request.promptFile !== undefined) {
    prompt = await readFile(request.promptFile, 'utf8');
  }
  if (!prompt?.trim()) {
    if (mode !== 'review') throw new Error('A non-empty prompt is required for ' + mode + '. Use --prompt or --prompt-file.');
    prompt = reviewPrompts[config.ruleLanguage];
  }

  let model = request.model?.trim() ?? (request.escalation ? settings.escalationModel : settings.defaultModel);
  if (!model) throw new Error('Model must be non-empty.');
  let effort = request.effort ?? (request.escalation ? settings.escalationEffort : settings.defaultEffort);
  const escalationModel = settings.escalationModel.toLowerCase();
  const usesEscalationModel = escalationModel !== settings.defaultModel.toLowerCase()
    && model.toLowerCase() === escalationModel;
  if (config.guardrails.forbidEscalationXhigh && (request.escalation || usesEscalationModel)) {
    if (effort === 'xhigh' && request.effort === 'xhigh') {
      throw new Error('The forbidEscalationXhigh guardrail forbids xhigh effort for escalation. Use high or lower.');
    }
    if (effort === 'xhigh') effort = 'high';
    if (worker === 'antigravity' && /-(xhigh|max)$/i.test(model)) {
      const highModel = model.toLowerCase().replace(/-(xhigh|max)$/, '-high');
      if (request.model !== undefined || settings.defaultModel.toLowerCase() !== highModel) {
        throw new Error('The forbidEscalationXhigh guardrail forbids this Antigravity model. Choose a model with high effort or lower.');
      }
      model = settings.defaultModel;
      effort = 'high';
    }
  }

  if (worker === 'antigravity' && request.effort) {
    const suffix = /-(low|medium|high|xhigh|max)$/i.exec(model)?.[1].toLowerCase();
    if (suffix && (suffix === 'max' ? 'xhigh' : suffix) !== request.effort) {
      throw new Error('Explicit --effort conflicts with the Antigravity model suffix. Choose a matching model or omit --effort.');
    }
  }

  let sandbox: WorkerRunResult['sandbox'] = 'read-only';
  if (mode === 'exec' || request.resumeWrite === true) sandbox = 'workspace-write';
  else if (sessionId) sandbox = await readSessionSandbox(env, worker, sessionId, workdir);

  const instructions = workerInstructions(config, sandbox);
  const result = await adapters[worker].run({
    config, mode, workdir, model, effort, sessionId, sandbox,
    // Custom commands consume the original stdin bytes and get the worker contract via their environment.
    prompt: worker === 'custom' ? prompt : `${instructions}\n\n${prompt}`,
    env: { ...env, LORDER_WORKER: '1', LORDER_WORKER_INSTRUCTIONS: instructions },
    worktree: request.worktree ?? false,
    contextFiles: request.contextFiles?.map((file) => resolve(file)) ?? [],
    timeoutMs: request.timeoutMs,
  });
  result.stderr = diagnosticText(result.stderr);
  await saveSessionSandbox(env, result, workdir);

  if (request.outFile !== undefined) {
    await mkdir(dirname(request.outFile), { recursive: true });
    await writeFile(request.outFile, result.output, 'utf8');
  }
  return result;
}

export function formatWorkerReceipt(result: WorkerRunResult): string {
  const { worker, mode, model, effort, sandbox, sessionId, usage, output } = result;
  const lines = [worker + ' ' + mode + ' | ' + model + ' (' + effort + ') | ' + sandbox];
  if (sessionId) lines.push('Session ' + sessionId);
  if (usage) {
    lines.push('Tokens ' + usage.inputTokens + ' input, ' + usage.cachedInputTokens + ' cached, ' + usage.outputTokens + ' output');
  }
  lines.push('', output);
  return lines.join('\n');
}
