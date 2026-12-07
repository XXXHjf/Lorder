import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, rmdir, symlink, utimes, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WORKER_ADAPTER_IDS, WORKER_MODES, createDefaultConfig, runDoctor, runWorker, type WorkerRunRequest } from '../src/index.js';
import { resolveCodexBinary } from '../src/runner/adapters/codex.js';
import { findExecutableInPath, spawnWithStdin } from '../src/runner/process.js';

const windows = process.platform === 'win32';
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const usage = { inputTokens: 31, cachedInputTokens: 7, outputTokens: 13 };
const literalArgument = 'quoted "value with spaces" & %LORDER_TEST_PATH% C:\\folder\\';
const stub = String.raw`
import { createHash } from 'node:crypto';
const args = process.argv.slice(2);
const fixtureCase = process.env.FIXTURE_CASE;
const emit = (event) => console.log(JSON.stringify(event));

if (fixtureCase === 'fail') {
  console.error('fixture failure on stderr');
  console.log('fixture failure on stdout');
  process.exitCode = 17;
} else if (fixtureCase === 'wait') {
  await new Promise((resolve) => setTimeout(resolve, 15_000));
} else if (args[0] === '--version') {
  console.log(kind + ' fixture 1.2.3');
} else {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (process.env.FIXTURE_EXPECTED_SHA && digest !== process.env.FIXTURE_EXPECTED_SHA) {
    throw new Error('stdin SHA-256 mismatch: ' + digest + ' for ' + bytes.length + ' bytes');
  }
  const record = {
    args, digest, bytes: bytes.length, cwd: process.cwd(),
    prompt: process.env.FIXTURE_EXPECTED_SHA ? undefined : bytes.toString('utf8'),
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      ['LORDER_MODE', 'LORDER_WORKDIR', 'LORDER_MODEL', 'LORDER_EFFORT', 'LORDER_SANDBOX',
        'LORDER_SESSION_ID', 'FIXTURE_ENV'].includes(key))),
  };
  const output = JSON.stringify(record);
  if (kind === 'codex') {
    emit({ type: 'thread.started', thread_id: 'codex-session' });
    if (fixtureCase === 'codex-error') {
      emit({ type: 'turn.failed', error: { message: 'Codex turn fixture failed' } });
    } else {
      emit({ type: 'item.completed', item: { type: 'agent_message', text: 'previous message' } });
      emit({ type: 'item.completed', item: { type: 'agent_message', text: output } });
      if (fixtureCase !== 'incomplete') {
        emit({ type: 'turn.completed', usage: { input_tokens: 31, cached_input_tokens: 7, output_tokens: 13 } });
      }
    }
  } else if (kind === 'claude-code') {
    emit({ type: 'system', session_id: 'claude-session' });
    emit({
      type: 'assistant', message: {
        content: [{ type: 'text', text: 'first' }, { type: 'tool_use' }, { type: 'text', text: 'second' }],
        usage: { input_tokens: 31, cache_read_input_tokens: 7, output_tokens: 13 },
      },
    });
    if (fixtureCase !== 'assistant-only') {
      emit(fixtureCase === 'claude-error'
        ? { type: 'result', is_error: true, errors: ['Claude fixture failed'] }
        : { type: 'result', result: output, usage: { input_tokens: 31, cache_read_input_tokens: 7, output_tokens: 13 } });
    }
  } else if (fixtureCase === 'plain') {
    console.log('  纯文本输出  ');
  } else {
    emit({ output, sessionId: 'custom-session', usage: { inputTokens: 31, cachedInputTokens: 7, outputTokens: 13 } });
  }
}
`;

let scratch: string;
let workdir: string;
let binaries: Record<(typeof WORKER_ADAPTER_IDS)[number], string>;
let env: NodeJS.ProcessEnv;

async function makeWorker(kind: string, name: string): Promise<string> {
  const script = join(scratch, name + '.mjs');
  await writeFile(script, '#!/usr/bin/env node\nconst kind = ' + JSON.stringify(kind) + ';\n' + stub, { mode: 0o755 });
  const command = join(scratch, name + (windows ? '.CMD' : ''));
  if (windows) {
    await writeFile(command, '@echo off\r\n"' + process.execPath + '" "%~dp0' + name + '.mjs" %*\r\n');
  } else {
    await symlink(script, command);
  }
  return command;
}

beforeAll(async () => {
  const testRoot = join(projectRoot, 'dist');
  await mkdir(testRoot, { recursive: true });
  scratch = await mkdtemp(join(testRoot, 'runner test '));
  workdir = join(scratch, 'work directory & data');
  await mkdir(workdir);
  const [codex, claude, custom] = await Promise.all([
    makeWorker('codex', 'codex'),
    makeWorker('claude-code', 'claude'),
    makeWorker('custom', 'custom-worker'),
  ]);
  binaries = { codex, 'claude-code': claude, custom };
  env = {
    ...process.env,
    PATH: [scratch, dirname(process.execPath)].join(delimiter),
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    LOCALAPPDATA: join(scratch, 'empty localappdata'),
    LORDER_TEST_PATH: 'must not be expanded',
  };
});

afterAll(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

function testConfig() {
  const config = createDefaultConfig({ ruleLanguage: 'zh-CN' });
  config.workers.codex.binaryPath = binaries.codex;
  config.workers['claude-code'].binaryPath = binaries['claude-code'];
  Object.assign(config.workers.custom, {
    enabled: true,
    command: binaries.custom,
    argsTemplate: ['mode={{mode}}', '{{workdir}}', '{{model}}', '{{effort}}', '{{sessionId}}', '{{sandbox}}', literalArgument],
    env: { FIXTURE_ENV: 'from config' },
  });
  return config;
}

describe.each(WORKER_ADAPTER_IDS)('%s worker', (worker) => {
  it.each(WORKER_MODES)('runs %s using real stdin and reports receipt data', async (mode) => {
    const config = testConfig();
    const prompt = '  请检查，保留 UTF-8。\r\n  ';
    const sessionId = mode === 'resume' ? 'previous "session ID"' : undefined;
    const model = 'fixture "model name"';
    const sandbox = mode === 'inspect' || mode === 'review' ? 'read-only' : 'workspace-write';
    const result = await runWorker(config, {
      worker, mode, workdir, model, effort: 'medium', sessionId, worktree: true,
      prompt: mode === 'review' ? undefined : prompt,
    }, env);
    expect(result).toMatchObject({
      worker, mode, model, sandbox, effort: 'medium', executable: binaries[worker],
      exitCode: 0, stderr: '', usage, sessionId: worker === 'claude-code' ? 'claude-session' : worker + '-session',
    });
    const record = JSON.parse(result.output);
    expect(record.cwd).toBe(workdir);
    if (mode === 'review') {
      expect(record.prompt).toContain('审查当前工作区');
    } else {
      expect(record.prompt).toBe(prompt);
    }
    expect(record.args).not.toContain(prompt);

    if (worker === 'codex') {
      expect(record.args).toEqual([
        'exec', ...(mode === 'resume' ? ['resume'] : []), '--json', '--skip-git-repo-check',
        '-C', workdir, '-m', model, '-c', 'model_reasoning_effort="medium"', '-c', 'service_tier="default"',
        '-c', 'sandbox_mode="' + sandbox + '"', '-c', 'approval_policy="never"',
        ...config.workers.codex.disabledPlugins.flatMap((plugin) => ['-c', 'plugins."' + plugin + '".enabled=false']),
        ...(mode === 'exec' ? ['--worktree'] : []), ...(sessionId ? [sessionId] : []), '-',
      ]);
      expect(record.args).not.toContain('-s');
    } else if (worker === 'claude-code') {
      const readOnly = sandbox === 'read-only';
      expect(record.args).toEqual([
        '-p', '--output-format', 'stream-json', '--verbose', '--model', model,
        ...(sessionId ? ['--resume', sessionId] : []), '--permission-mode', readOnly ? 'plan' : 'acceptEdits',
        '--allowedTools', readOnly ? 'Read,Grep,Glob,LS' : 'Read,Edit,Write,Bash,Grep,Glob,LS',
      ]);
    } else {
      expect(record.args).toEqual(['mode=' + mode, workdir, model, 'medium', sessionId ?? '', sandbox, literalArgument]);
      expect(record.env).toEqual({
        LORDER_MODE: mode, LORDER_WORKDIR: workdir, LORDER_MODEL: model, LORDER_EFFORT: 'medium',
        LORDER_SANDBOX: sandbox, LORDER_SESSION_ID: sessionId ?? '', FIXTURE_ENV: 'from config',
      });
    }
  });

  it('delivers more than 45,000 Chinese UTF-8 bytes with the exact SHA-256', async () => {
    const prompt = ' 开头\r\n' + '跨平台工兵：你好，世界！🌏\r\n'.repeat(1800) + '\n结尾 ';
    const bytes = Buffer.from(prompt, 'utf8');
    expect(bytes.length).toBeGreaterThan(45_000);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const result = await runWorker(testConfig(), { worker, mode: 'exec', workdir, prompt }, {
      ...env, FIXTURE_EXPECTED_SHA: digest,
    });
    expect(JSON.parse(result.output)).toMatchObject({ bytes: bytes.length, digest });
  });

  it('rejects a nonzero exit with its real diagnostics', async () => {
    await expect(runWorker(testConfig(), { worker, mode: 'exec', workdir, prompt: 'test' }, {
      ...env, FIXTURE_CASE: 'fail',
    })).rejects.toThrow(/code 17[\s\S]*fixture failure on stderr[\s\S]*fixture failure on stdout/);
  });
});

it('validates run requests and enforces the escalation effort guardrail', async () => {
  const config = testConfig();
  const request = { mode: 'exec', workdir, prompt: 'test' } as const;
  await expect(runWorker(config, { ...request, mode: 'invalid' as WorkerRunRequest['mode'] }, env))
    .rejects.toThrow('Invalid worker mode');
  await expect(runWorker(config, { ...request, mode: 'resume', sessionId: ' ' }, env)).rejects.toThrow('--session');
  await expect(runWorker(config, { ...request, workdir: join(workdir, 'missing') }, env)).rejects.toThrow('Working directory not found');
  await expect(runWorker(config, { ...request, prompt: '  ' }, env)).rejects.toThrow('non-empty prompt');
  config.workers.custom.enabled = false;
  await expect(runWorker(config, { ...request, worker: 'custom' }, env)).rejects.toThrow('disabled');
  await expect(runWorker(config, { ...request, escalation: true, effort: 'xhigh' }, env)).rejects.toThrow('forbidEscalationXhigh');
  await expect(runWorker(config, { ...request, model: 'GPT-Astra', effort: 'xhigh' }, env)).rejects.toThrow('forbidEscalationXhigh');
  config.workers.codex.escalationEffort = 'xhigh';
  config.guardrails.disableHeavyDesktopPlugins = false;
  const escalated = await runWorker(config, { ...request, escalation: true }, env);
  expect(escalated).toMatchObject({ worker: 'codex', model: config.workers.codex.escalationModel, effort: 'high' });
  expect(JSON.parse(escalated.output).args).not.toContain('plugins."computer-use@openai-bundled".enabled=false');
});

it('handles missing commands, protocol failures, Claude assistant text and custom plain stdout', async () => {
  const config = testConfig();
  const request = { mode: 'exec', workdir, prompt: 'test' } as const;
  const missing = join(scratch, 'missing command');
  config.workers.codex.binaryPath = missing;
  await expect(runWorker(config, request, env)).rejects.toThrow('Codex executable not found');
  config.workers.codex.binaryPath = binaries.codex;
  await expect(runWorker(config, request, { ...env, FIXTURE_CASE: 'codex-error' })).rejects.toThrow('Codex turn fixture failed');
  await expect(runWorker(config, request, { ...env, FIXTURE_CASE: 'incomplete' })).rejects.toThrow('turn.completed');

  const claude = { ...request, worker: 'claude-code' } as const;
  await expect(runWorker(config, claude, { ...env, FIXTURE_CASE: 'claude-error' })).rejects.toThrow('Claude fixture failed');
  await expect(runWorker(config, claude, { ...env, FIXTURE_CASE: 'assistant-only' }))
    .resolves.toMatchObject({ output: 'first\nsecond', sessionId: 'claude-session', usage });

  const custom = { ...request, worker: 'custom' } as const;
  await expect(runWorker(config, custom, { ...env, FIXTURE_CASE: 'plain' })).resolves.toMatchObject({ output: '纯文本输出', usage: null });
  config.workers.custom.command = '';
  await expect(runWorker(config, custom, env)).rejects.toThrow('workers.custom.command');
  config.workers.custom.command = missing;
  await expect(runWorker(config, custom, env)).rejects.toThrow('Custom worker command not found');
});

it('resolves the newest LocalAppData codex.exe by file mtime and breaks ties lexicographically', async () => {
  const localAppData = join(scratch, 'simulated LocalAppData');
  const bin = join(localAppData, 'OpenAI', 'Codex', 'bin');
  const recent = new Date('2026-06-11T10:30:00Z');
  const older = new Date('2026-04-01T10:30:00Z');
  for (const [hash, mtime] of [['old', older], ['z-new', recent], ['a-new', recent]] as const) {
    const directory = join(bin, hash);
    const executable = join(directory, 'codex.exe');
    await mkdir(directory, { recursive: true });
    await writeFile(executable, 'resolver fixture');
    await utimes(executable, mtime, mtime);
    await utimes(directory, recent, hash === 'old' ? recent : older);
  }
  const localEnv = { ...env, LOCALAPPDATA: localAppData };
  const newest = join(bin, 'a-new', 'codex.exe');
  await expect(resolveCodexBinary(undefined, localEnv)).resolves.toEqual({ executable: newest, source: 'localappdata' });
  await expect(resolveCodexBinary(' codex ', localEnv)).resolves.toEqual({ executable: binaries.codex, source: 'configured' });
  await expect(resolveCodexBinary(join(scratch, 'missing'), localEnv)).resolves.toBeNull();
  await expect(resolveCodexBinary(undefined, env)).resolves.toEqual({ executable: binaries.codex, source: 'path' });
});

it('finds PATH executables using platform rules and reports failed probes honestly', async () => {
  const pathEnv = windows ? { Path: '"' + scratch + '"', PATHEXT: '.CMD' } : env;
  await expect(findExecutableInPath('codex', pathEnv)).resolves.toBe(binaries.codex);
  if (!windows) {
    const file = join(scratch, 'not-executable');
    await writeFile(file, '#!/bin/sh\n', { mode: 0o644 });
    await expect(findExecutableInPath('not-executable', pathEnv)).resolves.toBeNull();
  }
  const config = testConfig();
  config.workers['claude-code'].binaryPath = '';
  const report = await runDoctor(config, { ...env, FIXTURE_CASE: 'fail' });
  expect(report.node).toMatchObject({ available: true, version: process.version });
  expect(report.workers.codex).toMatchObject({ available: false, source: 'configured', version: null, details: expect.stringContaining('code 17') });
  expect(report.workers['claude-code']).toMatchObject({ available: false, source: 'missing', version: null, details: expect.stringContaining('code 17') });
  expect(report.workers.custom).toMatchObject({ available: true, source: 'configured', version: null });
});

it('handles a real spawn error, early stdin closure, and timeout', async () => {
  const missing = join(scratch, 'missing executable');
  await expect(spawnWithStdin({ executable: missing, args: [], cwd: workdir })).rejects.toThrow(missing);
  await expect(spawnWithStdin({
    executable: process.execPath, args: ['-e', 'process.exit(23)'], cwd: workdir,
    stdinText: '工兵'.repeat(350_000),
  })).resolves.toMatchObject({ exitCode: 23 });
  await expect(spawnWithStdin({
    executable: process.execPath, args: ['-e', 'setTimeout(() => {}, 10000)'], cwd: workdir, timeoutMs: 100,
  })).rejects.toThrow('timed out after 100 ms');
});

it('times out a platform command and releases its working directory', async () => {
  const executable = windows ? join(scratch, 'custom batch launcher.BAT') : binaries.custom;
  if (windows) {
    await writeFile(executable, [
      '@echo off',
      'if "%~1"=="--version" (',
      '  echo custom fixture 1.2.3',
      '  exit /b 0',
      ')',
      'for /l %%i in (1,1,5000000) do rem',
      '',
    ].join('\r\n'));
  }
  const cwd = join(scratch, 'timeout working directory');
  await mkdir(cwd);
  await expect(spawnWithStdin({ executable, args: ['--version'], cwd: workdir, env }))
    .resolves.toMatchObject({ exitCode: 0, stdout: expect.stringContaining('custom fixture 1.2.3') });
  await expect(spawnWithStdin({
    executable, args: [], cwd, env: { ...env, FIXTURE_CASE: 'wait' }, timeoutMs: 250,
  })).rejects.toThrow('timed out after 250 ms');
  await rmdir(cwd);
});
