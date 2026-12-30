import { CLI_DEFAULT_MODEL } from '../../config/presets.js';
import { readdir, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { grantCodexSandboxReadAcl } from '../acl.js';
import {
  findExecutableInPath,
  isMissingPath,
  parseJsonLines,
  checkWorkerExit, errorMessage, diagnosticText,
  resolveConfiguredExecutable,
  spawnWithStdin,
} from '../process.js';
import type { TokenUsage, WorkerAdapter } from '../types.js';

interface CodexEvent {
  type?: string;
  thread_id?: string;
  item?: { type?: string; text?: string };
  usage?: { input_tokens: number; cached_input_tokens?: number; output_tokens: number };
  message?: string;
  error?: { message?: string } | string;
}

export async function resolveCodexBinary(configuredPath?: string, env = process.env): Promise<{
  executable: string;
  source: 'configured' | 'localappdata' | 'path';
} | null> {
  const configured = configuredPath?.trim();
  if (configured) {
    const executable = await resolveConfiguredExecutable(configured, env);
    return executable ? { executable, source: 'configured' } : null;
  }

  if (env.LOCALAPPDATA) {
    const binDir = resolve(env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin');
    const entries = await readdir(binDir, { withFileTypes: true }).catch((error: unknown) => {
      if (isMissingPath(error)) return [];
      throw error;
    });
    const candidates = await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async ({ name }) => {
      const executable = join(binDir, name, 'codex.exe');
      const info = await stat(executable).catch((error: unknown) => {
        if (isMissingPath(error)) return undefined;
        throw error;
      });
      return info?.isFile() ? { executable, mtimeMs: info.mtimeMs } : null;
    }));
    const newest = candidates.filter((entry) => entry !== null).sort((first, second) =>
      second.mtimeMs - first.mtimeMs || (first.executable < second.executable ? -1 : 1),
    )[0];
    if (newest) return { executable: newest.executable, source: 'localappdata' };
  }

  const executable = await findExecutableInPath('codex', env);
  return executable ? { executable, source: 'path' } : null;
}

export const codexAdapter: WorkerAdapter = {
  id: 'codex',
  async run(ctx) {
    const { config, mode, workdir, model, effort, sandbox, env, timeoutMs } = ctx;
    const configured = config.workers.codex.binaryPath;
    const binary = await resolveCodexBinary(configured, env);
    if (!binary) throw new Error(configured.trim()
      ? 'Codex executable not found: "' + configured + '".'
      : 'Codex executable not found. Set workers.codex.binaryPath or add codex to PATH.');

    const { executable } = binary;
    const args = [
      'exec', ...(mode === 'resume' ? ['resume'] : []), '--json', '--skip-git-repo-check',
      // exec resume has no -C flag. The child process already starts in workdir.
      ...(mode === 'resume' ? [] : ['-C', workdir]), ...(model === CLI_DEFAULT_MODEL ? [] : ['-m', model]),
      '-c', 'model_reasoning_effort="' + effort + '"',
      '-c', 'service_tier="' + config.guardrails.serviceTier + '"',
      '-c', 'sandbox_mode="' + sandbox + '"',
      '-c', 'approval_policy="never"',
      '-c', 'features.multi_agent=false', '-c', 'features.multi_agent_v2=false',
    ];
    if (config.guardrails.disableHeavyDesktopPlugins) {
      for (const plugin of config.workers.codex.disabledPlugins) {
        args.push('-c', 'plugins.' + JSON.stringify(plugin) + '.enabled=false');
      }
    }
    if (ctx.worktree) args.push('--worktree');
    if (mode === 'resume') args.push(ctx.sessionId!);
    args.push('-');

    for (const file of ctx.contextFiles) {
      const location = relative(workdir, file);
      if (location === '..' || location.startsWith('..' + sep) || isAbsolute(location)) {
        await grantCodexSandboxReadAcl(file);
      }
    }

    const result = await spawnWithStdin({ executable, args, cwd: workdir, stdinText: ctx.prompt, env, timeoutMs });
    const { exitCode, stdout, stderr } = result;
    checkWorkerExit<CodexEvent>('Codex', result, event =>
      event.type === 'turn.failed' || event.type === 'error'
        ? errorMessage(event.error) || errorMessage(event.message) : '');

    let sessionId = mode === 'resume' ? ctx.sessionId : null;
    let output = '';
    let completed = false;
    let lastError = '';
    let usage: TokenUsage | null = null;
    for (const event of parseJsonLines<CodexEvent>(stdout, 'Codex')) {
      if (event.type === 'thread.started' && typeof event.thread_id === 'string') {
        sessionId = event.thread_id;
      } else if (event.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string') {
        output = event.item.text;
      } else if (event.type === 'turn.completed') {
        completed = true;
        if (event.usage) {
          usage = {
            inputTokens: event.usage.input_tokens,
            cachedInputTokens: event.usage.cached_input_tokens ?? 0,
            outputTokens: event.usage.output_tokens,
          };
        }
      } else if (event.type === 'turn.failed') {
        const message = errorMessage(event.error) || event.message || lastError || diagnosticText(stderr);
        throw new Error('Codex reported turn.failed. ' + message);
      } else if (event.type === 'error') {
        // A reconnect can recover. Require a fresh reply and completion after the interruption.
        lastError = errorMessage(event.error) || event.message || 'Codex reported an error.';
        output = '';
        completed = false;
        usage = null;
      }
    }

    if (!completed || !output.trim()) {
      const reason = completed ? 'an agent message' : 'a turn.completed event';
      const details = [lastError, diagnosticText(stderr)].filter(Boolean).join('\n');
      throw new Error('Codex finished without ' + reason + '. ' + details);
    }
    return { worker: 'codex', mode, executable, model, effort, sandbox, sessionId, usage, output, exitCode, stderr };
  },
};
