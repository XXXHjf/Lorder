import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, extname, isAbsolute, resolve } from 'node:path';

const windows = process.platform === 'win32';
const cmdPercentVariable = 'LORDER_INTERNAL_CMD_PERCENT';

export function isMissingPath(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR');
}

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  if (!windows || env[name] !== undefined) return env[name];
  const key = Object.keys(env).find((key) => key.toUpperCase() === name);
  return key === undefined ? undefined : env[key];
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    if (!(await stat(file)).isFile()) return false;
    if (!windows) await access(file, constants.X_OK);
    return true;
  } catch (error) {
    if (isMissingPath(error) || (error instanceof Error && 'code' in error && error.code === 'EACCES')) return false;
    throw error;
  }
}

export async function findExecutableInPath(name: string, env = process.env): Promise<string | null> {
  const searchPath = envValue(env, 'PATH');
  if (searchPath === undefined) return null;
  const extensions = windows && !extname(name)
    ? (envValue(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(delimiter).filter(Boolean)
    : [''];

  for (const entry of searchPath.split(delimiter)) {
    const directory = windows ? entry.replace(/^"(.*)"$/, '$1') : entry;
    for (const extension of extensions) {
      const candidate = resolve(directory, name + extension);
      if (await isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

export async function resolveConfiguredExecutable(command: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  if (!isAbsolute(command) && !command.includes('/') && !(windows && command.includes('\\'))) {
    return findExecutableInPath(command, env);
  }
  const candidate = resolve(command);
  return (await isExecutable(candidate)) ? candidate : null;
}

function quoteBatchArg(value: string): string {
  // Doubled quotes stay within the quoted argument in cmd.exe and become literal quotes in argv.
  const escaped = value.replace(/(\\*)"/g, '$1$1""').replace(/\\+$/, '$&$&');
  // cmd expands variables once, so substituting '%' prevents expansion of text such as '%PATH%'.
  return '"' + escaped.replaceAll('%', '%' + cmdPercentVariable + '%') + '"';
}

interface SpawnOptions {
  executable: string;
  args: string[];
  cwd: string;
  stdinText?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

interface ProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

async function terminateProcess(child: ChildProcessWithoutNullStreams, batch: boolean): Promise<void> {
  if (batch && child.pid !== undefined) {
    // A batch launcher can leave its worker running after cmd.exe is killed.
    const killTree = spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
    const stopped = await new Promise<boolean>((resolveExit) => {
      killTree.once('error', () => resolveExit(false));
      killTree.once('close', (code) => resolveExit(code === 0));
    });
    if (stopped) return;
  }
  child.kill('SIGKILL');
}

export async function spawnWithStdin(options: SpawnOptions): Promise<ProcessResult> {
  const { executable, args, cwd, stdinText, env = process.env, timeoutMs } = options;
  const batch = windows && /\.(cmd|bat)$/i.test(executable);
  const command = batch ? process.env.ComSpec || 'cmd.exe' : executable;
  const failure = (message: string, cause?: unknown) =>
    new Error('Worker process "' + executable + '" ' + message, { cause });

  let child: ChildProcessWithoutNullStreams;
  try {
    if (batch && [executable, ...args].some((argument) => /[\r\n]/.test(argument))) {
      throw new Error('Windows batch arguments cannot contain line breaks.');
    }
    const commandArgs = batch ? ['/d', '/s', '/c', '"' + [executable, ...args].map(quoteBatchArg).join(' ') + '"'] : args;
    child = spawn(command, commandArgs, {
      cwd,
      env: batch ? { ...env, [cmdPercentVariable]: '%' } : env,
      shell: false,
      windowsVerbatimArguments: batch,
      windowsHide: true,
    });
  } catch (error) {
    throw failure('could not start. ' + String(error), error);
  }

  return new Promise((resolveResult, reject) => {
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    const timer = timeoutMs !== undefined && timeoutMs > 0 ? setTimeout(() => {
      timedOut = true;
      const closed = new Promise<void>((resolveClose) => child.once('close', () => resolveClose()));
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      void terminateProcess(child, batch).then(() => closed).then(
        () => reject(failure('timed out after ' + timeoutMs + ' ms.')),
        (error: unknown) => reject(failure('timed out and could not be terminated. ' + String(error), error)),
      );
    }, timeoutMs) : undefined;

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.once('error', (error) => {
      clearTimeout(timer);
      if (!timedOut) reject(failure('could not start or run. ' + error.message, error));
    });
    child.once('close', (exitCode, signal) => {
      clearTimeout(timer);
      if (timedOut) return;
      if (exitCode === null) {
        reject(failure('was terminated by ' + signal + '.'));
        return;
      }
      resolveResult({ exitCode, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8') });
    });
    child.stdin.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE' && error.code !== 'EOF' && error.code !== 'ERR_STREAM_DESTROYED') {
        clearTimeout(timer);
        child.kill('SIGKILL');
        reject(failure('could not receive stdin. ' + error.message, error));
      }
    });
    child.stdin.end(stdinText === undefined ? undefined : Buffer.from(stdinText, 'utf8'));
  });
}

const diagnosticLimit = 2000;

export function limitDiagnostic(text: string): string {
  if (text.length <= diagnosticLimit) return text;
  const separator = '\n…\n';
  const tail = 600;
  return text.slice(0, diagnosticLimit - tail - separator.length) + separator + text.slice(-tail);
}

export function errorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') return error.message;
  return '';
}

// Structured streams contain tool calls and intermediate replies. Only the
// adapter knows which fields of a terminal event are safe to report.
export function diagnosticText(text: string): string {
  const priority = /quota|usage limit|rate[ _-]?limit|unauthori[sz]ed|authentication|login|timed? out|timeout|额度|超时|认证|登录/i;
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line =>
    line && !/^[{[\]}"']|^(tool|command|step|trace|debug)\b/i.test(line)
    && (priority.test(line) || /\b(error|fatal|failure|failed|denied|invalid|cannot|unable|stderr)\b|错误|失败|拒绝|无法/i.test(line)));
  const important = lines.filter(line => priority.test(line));
  return limitDiagnostic((important.length ? important : lines.slice(-4)).join('\n'));
}

export function processDiagnostics({ stdout, stderr }: ProcessResult): string {
  return limitDiagnostic([stderr.trim(), stdout.trim()].filter(Boolean).join('\n'));
}

export function checkWorkerExit<T>(worker: string, result: ProcessResult, failure: (event: T) => string) {
  if (result.exitCode === 0) return;
  const lines = result.stdout.split(/\r?\n/);
  let detail = '';
  let structured = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line.startsWith('{') && !line.startsWith('[')) continue;
    structured = true;
    let event: T;
    try {
      event = JSON.parse(line);
    } catch (error) {
      // A worker can die midway through its last JSON line.
      if (error instanceof SyntaxError) continue;
      throw error;
    }
    detail = failure(event);
    if (detail) break;
  }
  if (!detail) {
    const plain = structured ? '' : diagnosticText(result.stdout);
    detail = [diagnosticText(result.stderr), plain].filter(Boolean).join('\n') || 'No terminal error message.';
  }
  throw new Error(limitDiagnostic(worker + ' exited with code ' + result.exitCode + '. ' + detail));
}

export function parseJsonLines<T extends object>(stdout: string, worker: string): T[] {
  return stdout.split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return [];
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch (error) {
      throw new Error(worker + ' emitted invalid JSON on stdout line ' + (index + 1) + '.', { cause: error });
    }
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      throw new Error(worker + ' emitted an invalid event on stdout line ' + (index + 1) + '.');
    }
    return [event as T];
  });
}
