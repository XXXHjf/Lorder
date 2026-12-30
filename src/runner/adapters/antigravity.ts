import { CLI_DEFAULT_MODEL } from '../../config/presets.js';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { EFFORT_LEVELS } from '../../config/schema.js';
import { findExecutableInPath, parseJsonLines, checkWorkerExit, errorMessage, diagnosticText, resolveConfiguredExecutable, spawnWithStdin } from '../process.js';
import type { WorkerAdapter } from '../types.js';

interface AntigravityResult {
  conversation_id?: string;
  status: string;
  response?: string;
  error?: unknown;
  usage?: { input_tokens?: number; cache_read_tokens?: number; output_tokens?: number };
}

interface AntigravityStepUpdate {
  step_type?: string;
  text_delta?: string;
}

interface AntigravityEvent {
  error?: unknown;
  event: string;
  conversation_id?: string;
  result?: AntigravityResult;
  step_update?: AntigravityStepUpdate;
  step_type?: string;
  text_delta?: string;
}

const gitVerb = '(status|diff|log|show|rev-parse)';
const pathOrRef = '[a-zA-Z0-9_./][-a-zA-Z0-9_./]*';
const revision = pathOrRef + '(~[0-9]+|[\\^][0-9]*)*(:' + pathOrRef + ')?';
const gitArg = '(' + revision + '|--|--short|--porcelain|--stat|--cached|--staged|--name-only|--name-status'
  + '|--oneline|--show-toplevel|-s|-sb|-n[0-9]*|-[0-9]+|-U[0-9]+|--unified=[0-9]+)';

// Windows matches the command line. POSIX matches tokens separately, so
// enumerate common argument counts without a regex group spanning tokens.
export function gitReadRules(windows: boolean): string[] {
  if (windows) return [`command(regex:^git ${gitVerb}( ${gitArg})*$)`];
  return Array.from({ length: 9 }, (_, count) =>
    `command(regex:^git$ ^${gitVerb}$${` ^${gitArg}$`.repeat(count)})`);
}

const readOnlySettings = JSON.stringify({
  agentMode: '',
  toolPermission: 'request-review',
  permissions: {
    deny: ['write_file(*)', 'command(regex:git .*--output.*)'],
    allow: ['read_file(*)', ...gitReadRules(process.platform === 'win32')],
  },
});

export async function resolveAntigravityBinary(configuredPath?: string, env = process.env): Promise<{
  executable: string;
  source: 'configured' | 'home' | 'path';
} | null> {
  const configured = configuredPath?.trim();
  if (configured) {
    const executable = await resolveConfiguredExecutable(configured, env);
    return executable ? { executable, source: 'configured' } : null;
  }

  const homeDir = env.USERPROFILE || env.HOME || homedir();
  const homeBinary = join(homeDir, '.gemini', 'bin', process.platform === 'win32' ? 'agy.exe' : 'agy');
  const executableAtHome = await resolveConfiguredExecutable(homeBinary, env);
  if (executableAtHome) return { executable: executableAtHome, source: 'home' };
  const executable = await findExecutableInPath('agy', env);
  return executable ? { executable, source: 'path' } : null;
}

export const antigravityAdapter: WorkerAdapter = {
  id: 'antigravity',
  async run(ctx) {
    const { config, mode, workdir, model, effort, sandbox, env, timeoutMs } = ctx;
    const configured = config.workers.antigravity.binaryPath;
    const binary = await resolveAntigravityBinary(configured, env);
    if (!binary) throw new Error(configured.trim()
      ? `Antigravity executable not found: "${configured}".`
      : 'Antigravity executable not found. Set workers.antigravity.binaryPath or add agy to PATH.');

    const { executable } = binary;
    const modelName = model.toLowerCase();
    const modelEffort = modelName.endsWith('-max') ? 'xhigh' : EFFORT_LEVELS.find((level) => modelName.endsWith(`-${level}`));
    const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', ...(model === CLI_DEFAULT_MODEL ? [] : ['--model', model]), '--disable-slash-commands'];
    if (modelEffort === undefined) args.push('--effort', effort);
    if (mode === 'resume') args.push('--conversation', ctx.sessionId!);
    if (sandbox === 'read-only') args.push('--settings', readOnlySettings);
    else args.push('--dangerously-skip-permissions');

    const externalDirs = new Set<string>();
    for (const file of ctx.contextFiles) {
      const rel = relative(workdir, file);
      if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) externalDirs.add(dirname(file));
    }
    for (const dir of externalDirs) args.push('--add-dir', dir);
    if (timeoutMs !== undefined && timeoutMs > 0) args.push('--print-timeout', `${Math.max(1, Math.ceil(timeoutMs / 1000))}s`);

    const stdinText = `${JSON.stringify({ event: 'user', message: { content: ctx.prompt } })}\n`;
    const processResult = await spawnWithStdin({ executable, args, cwd: workdir, stdinText, env, timeoutMs });
    const { stdout, stderr, exitCode } = processResult;
    checkWorkerExit<AntigravityEvent>('Antigravity', processResult, event =>
      event.event === 'result' ? errorMessage(event.result?.error) : event.event === 'error' ? errorMessage(event.error) : '');

    let sessionId = mode === 'resume' ? ctx.sessionId : null;
    let result: AntigravityResult | undefined;
    const responseDeltas: string[] = [];
    for (const event of parseJsonLines<AntigravityEvent>(stdout, 'Antigravity')) {
      if (event.event === 'init' || event.event === 'result') {
        sessionId = event.conversation_id ?? event.result?.conversation_id ?? sessionId;
      }
      if (event.event === 'error') throw new Error('Antigravity reported an error. ' + errorMessage(event.error));
      if (event.event === 'result') result = event.result;
      const step = event.step_update ?? event;
      if (event.event === 'step_update' && step.step_type === 'agent_response' && step.text_delta !== undefined) {
        responseDeltas.push(step.text_delta);
      }
    }
    if (result?.status !== 'SUCCESS') {
      const error = errorMessage(result?.error);
      const details = [error, diagnosticText(stderr)].filter(Boolean).join('\n');
      throw new Error([`Antigravity did not return a successful result (${result?.status ?? 'missing result'}).`, details].filter(Boolean).join(' '));
    }
    const counts = result.usage;
    const usage = counts ? {
      inputTokens: counts.input_tokens ?? 0,
      cachedInputTokens: counts.cache_read_tokens ?? 0,
      outputTokens: counts.output_tokens ?? 0,
    } : null;
    const output = result.response ?? responseDeltas.join('');
    return { worker: 'antigravity', mode, executable, model, effort: modelEffort ?? effort, sandbox, sessionId, usage, output, exitCode, stderr };
  },
};
