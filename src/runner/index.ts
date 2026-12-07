import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { WORKER_ADAPTER_IDS, type LorderConfig, type WorkerAdapterId } from '../config/schema.js';
import { claudeCodeAdapter } from './adapters/claude-code.js';
import { codexAdapter } from './adapters/codex.js';
import { customAdapter } from './adapters/custom.js';
import { isMissingPath } from './process.js';
import { WORKER_MODES, type WorkerAdapter, type WorkerRunRequest, type WorkerRunResult } from './types.js';

export * from './types.js';
export { runDoctor } from './doctor.js';

const adapters: Record<WorkerAdapterId, WorkerAdapter> = {
  codex: codexAdapter,
  'claude-code': claudeCodeAdapter,
  custom: customAdapter,
};

const reviewPrompts = {
  en: 'Review the current workspace changes for bugs, regressions, and missing tests. Report actionable findings with file and line references, in order of severity. Do not edit files.',
  'zh-CN': '审查当前工作区的改动，查找缺陷、回归问题和缺失的测试。按严重程度列出可执行的发现，注明文件和行号。不要修改文件。',
};

export async function runWorker(config: LorderConfig, request: WorkerRunRequest, env = process.env): Promise<WorkerRunResult> {
  const { mode } = request;
  if (!WORKER_MODES.includes(mode)) {
    throw new Error('Invalid worker mode "' + mode + '". Choose ' + WORKER_MODES.join(', ') + '.');
  }

  const worker = request.worker ?? config.defaultWorker;
  if (!WORKER_ADAPTER_IDS.includes(worker)) throw new Error('Unknown worker "' + worker + '".');
  const settings = config.workers[worker];
  if (!settings.enabled) throw new Error('Worker "' + worker + '" is disabled in the config.');

  const sessionId = request.sessionId?.trim() || null;
  if (mode === 'resume' && !sessionId) throw new Error('Resume requires a non-empty session ID (--session).');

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

  const model = request.model?.trim() ?? (request.escalation ? settings.escalationModel : settings.defaultModel);
  if (!model) throw new Error('Model must be non-empty.');
  let effort = request.effort ?? (request.escalation ? settings.escalationEffort : settings.defaultEffort);
  if (config.guardrails.forbidEscalationXhigh && (request.escalation || model.toLowerCase().includes('astra')) && effort === 'xhigh') {
    if (request.effort === 'xhigh') {
      throw new Error('The forbidEscalationXhigh guardrail forbids xhigh effort for escalation or Astra models. Use high or lower.');
    }
    effort = 'high';
  }

  const result = await adapters[worker].run({
    config, mode, workdir, prompt, model, effort, sessionId, env,
    sandbox: mode === 'inspect' || mode === 'review' ? 'read-only' : 'workspace-write',
    worktree: request.worktree ?? false,
    contextFiles: request.contextFiles?.map((file) => resolve(file)) ?? [],
    timeoutMs: request.timeoutMs,
  });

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
