import { checkWorkerExit, errorMessage, resolveConfiguredExecutable, spawnWithStdin } from '../process.js';
import type { TokenUsage, WorkerAdapter } from '../types.js';

interface CustomOutput {
  output?: unknown;
  sessionId?: unknown;
  usage?: Partial<TokenUsage>;
}

function readStructuredOutput(text: string): CustomOutput | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  return value && typeof value === 'object' && 'output' in value && typeof value.output === 'string' ? value : null;
}

export const customAdapter: WorkerAdapter = {
  id: 'custom',
  async run(ctx) {
    const { config, mode, workdir, model, effort, sandbox, timeoutMs } = ctx;
    const worker = config.workers.custom;
    const command = worker.command.trim();
    if (!command) throw new Error('Configure a command in workers.custom.command.');

    const env = { ...ctx.env, ...worker.env };
    const executable = await resolveConfiguredExecutable(command, env);
    if (!executable) throw new Error('Custom worker command not found: "' + command + '".');

    const sessionId = ctx.sessionId ?? '';
    const substitutions: Record<string, string> = { mode, workdir, model, effort, sessionId, sandbox };
    const args = worker.argsTemplate.map((argument) =>
      argument.replace(/\{\{(mode|workdir|model|effort|sessionId|sandbox)\}\}/g, (_match, key: string) => substitutions[key]));
    Object.assign(env, {
      LORDER_WORKER: ctx.env.LORDER_WORKER,
      LORDER_WORKER_INSTRUCTIONS: ctx.env.LORDER_WORKER_INSTRUCTIONS,
      LORDER_MODE: mode,
      LORDER_WORKDIR: workdir,
      LORDER_MODEL: model,
      LORDER_EFFORT: effort,
      LORDER_SANDBOX: sandbox,
      LORDER_SESSION_ID: sessionId,
    });

    const result = await spawnWithStdin({ executable, args, cwd: workdir, stdinText: ctx.prompt, env, timeoutMs });
    const { exitCode, stdout, stderr } = result;
    checkWorkerExit<{ error?: unknown; type?: string; event?: string }>('Custom worker', result, event => {
      const kind = event.type ?? event.event;
      return kind === 'error' || kind === 'result' || (!kind && Object.keys(event).length === 1)
        ? errorMessage(event.error) : '';
    });

    const text = stdout.trim();
    const structured = readStructuredOutput(text);
    const counts = structured?.usage;
    const usage = typeof counts?.inputTokens === 'number' && typeof counts.cachedInputTokens === 'number'
      && typeof counts.outputTokens === 'number'
      ? { inputTokens: counts.inputTokens, cachedInputTokens: counts.cachedInputTokens, outputTokens: counts.outputTokens }
      : null;
    return {
      worker: 'custom', mode, executable, model, effort, sandbox, usage, exitCode, stderr,
      sessionId: typeof structured?.sessionId === 'string' ? structured.sessionId : ctx.sessionId,
      output: typeof structured?.output === 'string' ? structured.output : text,
    };
  },
};
