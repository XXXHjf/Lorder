import { findExecutableInPath, parseJsonLines, processDiagnostics, resolveConfiguredExecutable, spawnWithStdin } from '../process.js';
import type { TokenUsage, WorkerAdapter } from '../types.js';

interface ClaudeUsage {
  input_tokens?: number;
  cache_read_input_tokens?: number;
  output_tokens?: number;
}

interface ClaudeEvent {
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

export async function resolveClaudeBinary(configuredPath?: string, env = process.env): Promise<{
  executable: string;
  source: 'configured' | 'path';
} | null> {
  const configured = configuredPath?.trim();
  if (configured) {
    const executable = await resolveConfiguredExecutable(configured, env);
    return executable ? { executable, source: 'configured' } : null;
  }
  const executable = await findExecutableInPath('claude', env);
  return executable ? { executable, source: 'path' } : null;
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
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--model', model];
    if (mode === 'resume') args.push('--resume', ctx.sessionId!);
    args.push(
      '--permission-mode', isReadOnly ? 'plan' : 'acceptEdits',
      '--allowedTools', isReadOnly ? 'Read,Grep,Glob,LS' : 'Read,Edit,Write,Bash,Grep,Glob,LS',
    );

    const result = await spawnWithStdin({ executable, args, cwd: workdir, stdinText: ctx.prompt, env, timeoutMs });
    const { exitCode, stdout, stderr } = result;
    if (exitCode !== 0) throw new Error('Claude Code exited with code ' + exitCode + '. ' + processDiagnostics(result));

    let sessionId = mode === 'resume' ? ctx.sessionId : null;
    let resultText: string | undefined;
    let usage: TokenUsage | null = null;
    const assistantText: string[] = [];
    for (const event of parseJsonLines<ClaudeEvent>(stdout, 'Claude Code')) {
      if (event.is_error === true) {
        const message = event.result || event.errors?.join('\n') || stderr.trim() || event.subtype || 'Unknown error.';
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
      throw new Error('Claude Code did not return a result or assistant text. ' + stderr.trim());
    }
    const output = resultText || assistantText.join('\n');
    return { worker: 'claude-code', mode, executable, model, effort, sandbox, sessionId, usage, output, exitCode, stderr };
  },
};
