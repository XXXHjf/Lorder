import { CLI_DEFAULT_MODEL } from '../../config/presets.js';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { findExecutableInPath, isMissingPath, parseJsonLines, checkWorkerExit, errorMessage, diagnosticText, resolveConfiguredExecutable, spawnWithStdin } from '../process.js';
import type { TokenUsage, WorkerAdapter } from '../types.js';

interface ClaudeUsage {
  input_tokens?: number;
  cache_read_input_tokens?: number;
  output_tokens?: number;
}

interface ClaudeEvent {
  error?: unknown;
  type?: string;
  subtype?: string;
  session_id?: string;
  is_error?: boolean;
  errors?: string[];
  result?: string;
  usage?: ClaudeUsage;
  message?: {
    content?: { type: string; text?: string }[];
    usage?: ClaudeUsage;
  };
}

function claudeFailure(event: ClaudeEvent) {
  return errorMessage(event.result) || event.errors?.map(errorMessage).filter(Boolean).join('\n')
    || errorMessage(event.error) || errorMessage(event.subtype);
}

export async function resolveClaudeBinary(configuredPath?: string, env = process.env): Promise<{
  executable: string;
  source: 'configured' | 'path' | 'localappdata';
} | null> {
  const configured = configuredPath?.trim();
  if (configured) {
    const executable = await resolveConfiguredExecutable(configured, env);
    return executable ? { executable, source: 'configured' } : null;
  }
  const executable = await findExecutableInPath('claude', env);
  if (executable) return { executable, source: 'path' };
  if (process.platform !== 'win32' || !env.LOCALAPPDATA) return null;
  const root = join(env.LOCALAPPDATA, 'Claude-3p', 'claude-code');
  const versions = await readdir(root).catch((error: unknown) => {
    if (isMissingPath(error)) return [];
    throw error;
  });
  for (const version of versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))) {
    if (!/^\d+\.\d+\.\d+$/.test(version)) continue;
    const candidate = await resolveConfiguredExecutable(join(root, version, 'claude.exe'), env);
    if (candidate) return { executable: candidate, source: 'localappdata' };
  }
  return null;
}

export const claudeCodeAdapter: WorkerAdapter = {
  id: 'claude-code',
  async run(ctx) {
    const { config, mode, workdir, model, effort, sandbox, env, timeoutMs } = ctx;
    const configured = config.workers['claude-code'].binaryPath;
    const binary = await resolveClaudeBinary(configured, env);
    if (!binary) throw new Error(configured.trim()
      ? 'Claude Code executable not found: "' + configured + '".'
      : 'Claude Code executable not found. Set workers.claude-code.binaryPath or add claude to PATH.');

    const { executable } = binary;
    const isReadOnly = sandbox === 'read-only';
    const args = ['-p', '--output-format', 'stream-json', '--verbose', ...(model === CLI_DEFAULT_MODEL ? [] : ['--model', model]), '--effort', effort];
    if (mode === 'resume') args.push('--resume', ctx.sessionId!);
    if (isReadOnly) args.push('--permission-mode', 'plan', '--tools', 'Read,Grep,Glob');
    else args.push('--permission-mode', 'acceptEdits', '--allowedTools', 'Read,Edit,Write,Bash,Grep,Glob,LS', '--disallowedTools', 'Agent,Task');

    const result = await spawnWithStdin({ executable, args, cwd: workdir, stdinText: ctx.prompt, env, timeoutMs });
    const { exitCode, stdout, stderr } = result;
    checkWorkerExit<ClaudeEvent>('Claude Code', result, event =>
      event.type === 'result' && event.is_error ? claudeFailure(event) : event.type === 'error' ? errorMessage(event.error) : '');

    let sessionId = mode === 'resume' ? ctx.sessionId : null;
    let resultText: string | undefined;
    let usage: TokenUsage | null = null;
    const assistantText: string[] = [];
    for (const event of parseJsonLines<ClaudeEvent>(stdout, 'Claude Code')) {
      if (event.type === 'error' || (event.type === 'result' && event.is_error === true)) {
        const message = claudeFailure(event) || diagnosticText(stderr) || 'Unknown error.';
        throw new Error('Claude Code reported an error. ' + message);
      }
      if (typeof event.session_id === 'string') sessionId = event.session_id;
      if (event.type === 'result' && typeof event.result === 'string') resultText = event.result;
      if (event.type === 'assistant' && event.message?.content) {
        for (const block of event.message.content) {
          if (block.type === 'text' && typeof block.text === 'string') assistantText.push(block.text);
        }
      }
      const counts = event.usage ?? event.message?.usage;
      if (counts) {
        usage = {
          inputTokens: counts.input_tokens ?? 0,
          cachedInputTokens: counts.cache_read_input_tokens ?? 0,
          outputTokens: counts.output_tokens ?? 0,
        };
      }
    }

    if (resultText === undefined && assistantText.length === 0) {
      throw new Error('Claude Code did not return a result or assistant text. ' + diagnosticText(stderr));
    }
    const output = resultText || assistantText.join('\n');
    return { worker: 'claude-code', mode, executable, model, effort, sandbox, sessionId, usage, output, exitCode, stderr };
  },
};
