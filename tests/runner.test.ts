import { createHash } from 'node:crypto';
import { copyFile, readFile, mkdir, mkdtemp, rm, rmdir, symlink, utimes, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WORKER_ADAPTER_IDS, WORKER_MODES, createDefaultConfig, runDoctor, runWorker, type WorkerRunRequest } from '../src/index.js';
import { activatePreset } from '../src/presets/activator.js';
import { loadConfigFile } from '../src/config/io.js';
import { gitReadRules, resolveAntigravityBinary } from '../src/runner/adapters/antigravity.js';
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

if (fixtureCase === 'large-failure') {
  console.error('irrelevant warning\n'.repeat(4000));
  emit({ type: 'item.completed', event: 'step_update', text: 'private transcript'.repeat(5000) });
  const error = { message: 'Quota exhausted ' + 'x'.repeat(6000) + ' Retry tomorrow', trace: 'private trace' };
  if (kind === 'codex') emit({ type: 'turn.failed', error });
  if (kind === 'antigravity') emit({ event: 'result', result: { status: 'ERROR', error } });
  if (kind === 'claude-code') emit({ type: 'result', is_error: true, errors: [error.message] });
  if (kind === 'custom') emit({ error });
  emit({ type: 'tool', event: 'step_update', error: 'private tool error' });
  console.log('{"truncated":');
  process.exitCode = 17;
} else if (fixtureCase === 'missing-receipt') {
  emit({ type: 'item.completed', event: 'step_update', text: 'private transcript' });
  console.error('authentication failed');
  console.error('warning\n'.repeat(3000));
} else if (fixtureCase === 'fail') {
  console.error('tool call: private transcript\n{\n  "text": "private quota error"\n}');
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
    workerMarker: process.env.LORDER_WORKER, instructions: process.env.LORDER_WORKER_INSTRUCTIONS,
    prompt: process.env.FIXTURE_EXPECTED_SHA ? undefined : bytes.toString('utf8'),
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      ['LORDER_MODE', 'LORDER_WORKDIR', 'LORDER_MODEL', 'LORDER_EFFORT', 'LORDER_SANDBOX',
        'LORDER_SESSION_ID', 'FIXTURE_ENV'].includes(key))),
  };
  const output = JSON.stringify(record);
  if (kind === 'antigravity') {
    const input = JSON.parse(record.prompt);
    if (fixtureCase !== 'agy-deltas') emit({ event: 'init', conversation_id: 'antigravity-session' });
    emit({ event: 'step_update', step_update: { step_type: 'thinking', text_delta: 'ignore' } });
    emit({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'first ' } });
    emit({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'second' } });
    if (fixtureCase === 'agy-error') {
      console.error('agy stderr');
      emit({ event: 'result', result: { status: 'ERROR', error: { message: 'agy backend failed' } } });
    } else if (fixtureCase !== 'incomplete') {
      emit({ event: 'result', result: {
        conversation_id: fixtureCase === 'agy-deltas' ? undefined : 'antigravity-final',
        status: 'SUCCESS', response: fixtureCase === 'agy-deltas' ? undefined : JSON.stringify({ ...record, input }),
        usage: { input_tokens: 31, cache_read_tokens: 7, output_tokens: 13 },
      } });
    }
  } else if (kind === 'codex') {
    emit({ type: 'thread.started', thread_id: 'codex-session' });
    if (fixtureCase === 'codex-nonzero') {
      emit({ type: 'item.completed', item: { text: 'private tool transcript' } });
      emit({ type: 'turn.failed', error: { message: 'Usage limit reached' } });
      process.exitCode = 1;
    } else if (fixtureCase === 'codex-error') {
      emit({ type: 'turn.failed', error: { message: 'Codex turn fixture failed' } });
    } else {
      emit({ type: 'item.completed', item: { type: 'agent_message', text: 'previous message' } });
      if (fixtureCase?.startsWith('reconnect')) emit({ type: 'error', message: 'Reconnecting 1/5' });
      emit({ type: 'item.completed', item: { type: 'agent_message', text: fixtureCase === 'reconnect-empty' ? '  ' : output } });
      if (fixtureCase !== 'incomplete' && fixtureCase !== 'reconnect-incomplete') {
        emit({ type: 'turn.completed', usage: { input_tokens: 31, cached_input_tokens: 7, output_tokens: 13 } });
      }
      if (fixtureCase === 'reconnect-failed') emit({ type: 'turn.failed', error: 'terminal failure' });
      if (fixtureCase === 'reconnect-nonzero') process.exitCode = 1;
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
    emit({ output, sessionId: process.env.FIXTURE_SESSION || 'custom-session', usage: { inputTokens: 31, cachedInputTokens: 7, outputTokens: 13 } });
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
  const [codex, claude, antigravity, custom] = await Promise.all([
    makeWorker('codex', 'codex'),
    makeWorker('claude-code', 'claude'),
    makeWorker('antigravity', 'agy'),
    makeWorker('custom', 'custom-worker'),
  ]);
  binaries = { codex, 'claude-code': claude, antigravity, custom };
  env = {
    ...process.env,
    PATH: [scratch, dirname(process.execPath)].join(delimiter),
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    LOCALAPPDATA: join(scratch, 'empty localappdata'),
    USERPROFILE: join(scratch, 'empty home'),
    HOME: join(scratch, 'empty home'),
    LORDER_HOME: join(scratch, 'lorder home'),
    LORDER_WORKER: undefined,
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
  config.workers.antigravity.binaryPath = binaries.antigravity;
  Object.assign(config.workers.custom, {
    enabled: true,
    command: binaries.custom,
    argsTemplate: ['mode={{mode}}', '{{workdir}}', '{{model}}', '{{effort}}', '{{sessionId}}', '{{sandbox}}', literalArgument],
    env: { FIXTURE_ENV: 'from config' },
  });
  return config;
}

it.each([true, false])('restricts Git queries (Windows = %s)', (isWindows) => {
  const rules = gitReadRules(isWindows).map(rule => rule.slice('command(regex:'.length, -1));
  function allowed(command: string) {
    if (isWindows) return new RegExp(rules[0]).test(command);
    const args = command.split(' ');
    return rules.some(rule => {
      const patterns = rule.split(' ');
      return patterns.length === args.length && patterns.every((pattern, i) => new RegExp(pattern).test(args[i]));
    });
  }
  for (const command of [
    'git status', 'git status -sb', 'git status -s', 'git log -n 5 --oneline',
    'git diff HEAD~1 HEAD^ -U3', 'git diff --unified=3', 'git show abc123:src/index.ts',
    'git diff --cached -- src/runner/index.ts', 'git rev-parse --show-toplevel',
  ]) expect(allowed(command), command).toBe(true);
  for (const command of [
    'git diff --output=out', 'git diff --ext-diff', 'git show --textconv HEAD',
    'git log -o out', 'git status && git add .', 'git status;pwd', 'git show HEAD>out',
    'git log $(pwd)', 'git reset HEAD', 'git -c core.pager=evil show',
  ]) expect(allowed(command), command).toBe(false);
});

it('rejects explicit worktrees outside codex exec and leaves serial exec in place', async () => {
  const config = testConfig();
  const task = { workdir, prompt: 'test' };
  for (const worker of WORKER_ADAPTER_IDS) {
    for (const mode of WORKER_MODES) {
      if (worker === 'codex' && mode === 'exec') continue;
      await expect(runWorker(config, { ...task, worker, mode, worktree: true }, env))
        .rejects.toThrow(/--worktree.*codex exec/);
    }
  }
  config.guardrails.worktreeIsolation = true;
  const result = await runWorker(config, { ...task, worker: 'codex', mode: 'exec' }, env);
  expect(JSON.parse(result.output).args).not.toContain('--worktree');
});

it('requires a final Codex reply, completion and zero exit after reconnection', async () => {
  const config = testConfig();
  const run = (fixture: string) => runWorker(config, { worker: 'codex', mode: 'exec', workdir, prompt: 'test' },
    { ...env, FIXTURE_CASE: fixture });
  const result = await run('reconnect');
  expect(JSON.parse(result.output).cwd).toBe(workdir);
  expect(result.usage).toEqual(usage);
  await expect(run('reconnect-empty')).rejects.toThrow(/agent message.*Reconnecting/);
  await expect(run('reconnect-incomplete')).rejects.toThrow(/turn.completed.*Reconnecting/);
  await expect(run('reconnect-failed')).rejects.toThrow('terminal failure');
  await expect(run('reconnect-nonzero')).rejects.toThrow(/exited with code 1.*Reconnecting/);
});

it.each(['codex', 'claude-code', 'antigravity'] as const)('leaves model selection to %s by default', async (worker) => {
  const config = testConfig();
  for (const escalation of [false, true]) {
    const result = await runWorker(config, { worker, mode: 'inspect', prompt: 'test', workdir, escalation }, env);
    expect(result).toMatchObject({ model: 'cli-default', effort: escalation ? 'high' : 'medium' });
    const { args } = JSON.parse(result.output);
    for (const flag of ['-m', '--model', 'cli-default']) expect(args).not.toContain(flag);
  }
});

describe.each(WORKER_ADAPTER_IDS)('%s worker', (worker) => {
  it.each(WORKER_MODES)('runs %s using real stdin and reports receipt data', async (mode) => {
    const config = testConfig();
    const prompt = '  请检查，保留 UTF-8。\r\n  ';
    const sessionId = mode === 'resume' ? 'previous "session ID"' : undefined;
    const model = 'fixture "model name"';
    const sandbox = mode === 'exec' ? 'workspace-write' : 'read-only';
    const result = await runWorker(config, {
      worker, mode, workdir, model, effort: 'medium', sessionId, worktree: worker === 'codex' && mode === 'exec',
      prompt: mode === 'review' ? undefined : prompt,
    }, env);
    expect(result).toMatchObject({
      worker, mode, model, sandbox, effort: 'medium', executable: binaries[worker],
      exitCode: 0, stderr: '', usage, sessionId: {
        codex: 'codex-session', 'claude-code': 'claude-session', custom: 'custom-session', antigravity: 'antigravity-final',
      }[worker],
    });
    const record = JSON.parse(result.output);
    expect(record.cwd).toBe(workdir);
    expect(record.workerMarker).toBe('1');
    expect(record.instructions).toContain('禁止再次委派');
    if (worker === 'antigravity') {
      expect(record.prompt).toMatch(/\n$/);
      expect(record.input.event).toBe('user');
    }
    const content = worker === 'antigravity' ? record.input.message.content : record.prompt;
    if (worker !== 'custom') expect(content.startsWith(record.instructions + '\n\n')).toBe(true);
    if (mode === 'review') expect(content).toContain('审查当前工作区');
    else expect(content.endsWith(prompt)).toBe(true);
    expect(record.args).not.toContain(prompt);

    if (worker === 'codex') {
      expect(record.args).toEqual([
        'exec', ...(mode === 'resume' ? ['resume'] : []), '--json', '--skip-git-repo-check',
        ...(mode === 'resume' ? [] : ['-C', workdir]), '-m', model, '-c', 'model_reasoning_effort="medium"', '-c', 'service_tier="default"',
        '-c', 'sandbox_mode="' + sandbox + '"', '-c', 'approval_policy="never"',
        '-c', 'features.multi_agent=false', '-c', 'features.multi_agent_v2=false',
        ...config.workers.codex.disabledPlugins.flatMap((plugin) => ['-c', 'plugins."' + plugin + '".enabled=false']),
        ...(mode === 'exec' ? ['--worktree'] : []), ...(sessionId ? [sessionId] : []), '-',
      ]);
      expect(record.args).not.toContain('-s');
    } else if (worker === 'claude-code') {
      const readOnly = sandbox === 'read-only';
      expect(record.args).toEqual([
        '-p', '--output-format', 'stream-json', '--verbose', '--model', model, '--effort', 'medium',
        ...(sessionId ? ['--resume', sessionId] : []), '--permission-mode', readOnly ? 'plan' : 'acceptEdits',
        ...(readOnly ? ['--tools', 'Read,Grep,Glob'] : ['--allowedTools', 'Read,Edit,Write,Bash,Grep,Glob,LS', '--disallowedTools', 'Agent,Task']),
      ]);
    } else if (worker === 'antigravity') {
      expect(record.args.slice(0, 9)).toEqual([
        '--input-format', 'stream-json', '--output-format', 'stream-json', '--model', model,
        '--disable-slash-commands', '--effort', 'medium',
      ]);
      const offset = sessionId ? 11 : 9;
      if (sessionId) expect(record.args.slice(9, offset)).toEqual(['--conversation', sessionId]);
      if (sandbox === 'read-only') {
        expect(record.args[offset]).toBe('--settings');
        const settings = JSON.parse(record.args[offset + 1]);
        expect(settings).toEqual({
          agentMode: '',
          toolPermission: 'request-review',
          permissions: {
            deny: ['write_file(*)', 'command(regex:git .*--output.*)'],
            allow: ['read_file(*)', ...gitReadRules(windows)],
          },
        });
        expect(record.args).not.toContain('--mode');
        expect(record.args).not.toContain('--dangerously-skip-permissions');
        expect(record.input.message.content).toContain('摘要不超过 30 行');
      } else {
        expect(record.args.slice(offset)).toEqual(['--dangerously-skip-permissions']);
        expect(record.input.message.content).toContain('禁止 git commit、git push');
      }
    } else {
      expect(record.args).toEqual(['mode=' + mode, workdir, model, 'medium', sessionId ?? '', sandbox, literalArgument]);
      expect(record.env).toEqual({
        LORDER_MODE: mode, LORDER_WORKDIR: workdir, LORDER_MODEL: model, LORDER_EFFORT: 'medium',
        LORDER_SANDBOX: sandbox, LORDER_SESSION_ID: sessionId ?? '', FIXTURE_ENV: 'from config',
      });
    }
  });

  it('inherits permissions only for the returned session and persists explicit write grants', async () => {
    const config = testConfig();
    const isolated = { ...env, LORDER_HOME: join(scratch, 'sessions for ' + worker) };
    const task = { worker, workdir, prompt: 'test' };
    const exec = await runWorker(config, { ...task, mode: 'exec' }, isolated);
    const resume = { ...task, mode: 'resume', sessionId: exec.sessionId! } as const;
    await expect(runWorker(config, { ...resume, workdir: scratch }, isolated)).resolves.toMatchObject({ sandbox: 'read-only' });
    const writable = await runWorker(config, resume, isolated);
    expect(writable.sandbox).toBe('workspace-write');
    if (worker === 'antigravity') expect(JSON.parse(writable.output).args).toContain('--dangerously-skip-permissions');

    // The fixture reuses the ID, so a successful read-only run must replace the prior grant.
    await runWorker(config, { ...task, mode: 'inspect' }, isolated);
    const readOnly = await runWorker(config, { ...resume, escalation: true }, isolated);
    expect(readOnly.sandbox).toBe('read-only');
    if (worker === 'antigravity') expect(JSON.parse(readOnly.output).args).not.toContain('--dangerously-skip-permissions');
    if (worker === 'claude-code') expect(JSON.parse(readOnly.output).args).toContain('--tools');
    await expect(runWorker(config, { ...resume, resumeWrite: true }, isolated)).resolves.toMatchObject({ sandbox: 'workspace-write' });
    await expect(runWorker(config, resume, isolated)).resolves.toMatchObject({ sandbox: 'workspace-write' });
  });

  it('delivers more than 45,000 Chinese UTF-8 bytes without truncating the prompt', async () => {
    const prompt = ' 开头\r\n' + '跨平台工兵：你好，世界！🌏\r\n'.repeat(1800) + '\n结尾 ';
    const bytes = Buffer.from(prompt, 'utf8');
    expect(bytes.length).toBeGreaterThan(45_000);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const result = await runWorker(testConfig(), { worker, mode: 'exec', workdir, prompt }, {
      ...env, FIXTURE_EXPECTED_SHA: worker === 'custom' ? digest : undefined,
    });
    const output = JSON.parse(result.output);
    if (worker === 'antigravity') expect(output.input.message.content.endsWith(prompt)).toBe(true);
    else if (worker === 'custom') expect(output).toMatchObject({ bytes: bytes.length, digest });
    else expect(output.prompt.endsWith(prompt)).toBe(true);
  });

  it('keeps the terminal failure and omits large tool traces even after a truncated event', async () => {
    const failure = await runWorker(testConfig(), { worker, mode: 'exec', workdir, prompt: 'test' },
      { ...env, FIXTURE_CASE: 'large-failure' }).catch((error: Error) => error);
    expect(failure).toBeInstanceOf(Error);
    const message = (failure as Error).message;
    expect(message.length).toBeLessThanOrEqual(2000);
    expect(message).toMatch(/code 17.*Quota exhausted[\s\S]*Retry tomorrow/);
    expect(message).not.toMatch(/private|warning|truncated/);
  });

  if (worker !== 'custom') it('reports authentication errors when a completion receipt is missing', async () => {
    await expect(runWorker(testConfig(), { worker, mode: 'exec', workdir, prompt: 'test' },
      { ...env, FIXTURE_CASE: 'missing-receipt' })).rejects.toThrow(/authentication failed$/);
  });

  it('rejects a nonzero exit with its real diagnostics', async () => {
    await expect(runWorker(testConfig(), { worker, mode: 'exec', workdir, prompt: 'test' }, {
      ...env, FIXTURE_CASE: 'fail',
    })).rejects.toThrow(/^(?![\s\S]*private)[\s\S]*code 17[\s\S]*fixture failure on stderr[\s\S]*fixture failure on stdout/);
  });
});

it('routes to the opposite worker on each commander change without modifying the client model', async () => {
  const homeDir = join(scratch, 'switch');
  const lorderHome = join(homeDir, '.lorder');
  const isolated = { ...env, LORDER_HOME: lorderHome };
  const client = join(homeDir, '.codex', 'config.toml');
  const original = 'model = "chosen-by-user"';
  await mkdir(dirname(client), { recursive: true });
  await writeFile(client, original);
  for (const host of ['codex', 'antigravity', 'codex'] as const) {
    const config = testConfig();
    config.defaultWorker = host === 'codex' ? 'antigravity' : 'codex';
    const report = await activatePreset({
      id: host, name: host, description: '', updatedAt: '2026-12-15', commander: { host }, config,
      activation: {
        antigravityPlugin: host === 'codex' ? 'disabled' : 'lorder',
        codexRole: host === 'codex' ? 'commander' : 'worker',
      },
    }, { cwd: homeDir, paths: { homeDir, lorderHome }, hubScanUrl: null });
    expect(report.audit.ok).toBe(true);
    expect(await readFile(client, 'utf8')).toBe(original);
    const active = await loadConfigFile(join(lorderHome, 'active.config.json'));
    const task = { mode: 'inspect', workdir, prompt: 'delivery'.repeat(1000) } as const;
    const result = await runWorker(active, task, isolated);
    expect(result.worker).toBe(config.defaultWorker);
    expect(result.output).toContain(task.prompt);
    const resume = await runWorker(active, { ...task, mode: 'resume', sessionId: result.sessionId! }, isolated);
    expect(resume.sandbox).toBe('read-only');
  }
});

it('isolates grants by worker, session and LORDER_HOME and never records a failed upgrade', async () => {
  const config = testConfig();
  const isolated = { ...env, LORDER_HOME: join(scratch, 'isolated'), FIXTURE_SESSION: 'codex-session' };
  const task = { worker: 'custom', workdir, prompt: 'test' } as const;
  await runWorker(config, { ...task, mode: 'exec' }, isolated);
  const resume = { ...task, mode: 'resume', sessionId: 'codex-session' } as const;
  await expect(runWorker(config, { ...resume, worker: 'codex' }, isolated)).resolves.toMatchObject({ sandbox: 'read-only' });
  await expect(runWorker(config, resume, { ...isolated, LORDER_HOME: join(scratch, 'other user') }))
    .resolves.toMatchObject({ sandbox: 'read-only' });
  const otherSession = { ...isolated, FIXTURE_SESSION: '../untrusted/session' };
  const unknown = { ...resume, sessionId: otherSession.FIXTURE_SESSION };
  await expect(runWorker(config, { ...unknown, resumeWrite: true }, { ...otherSession, FIXTURE_CASE: 'fail' }))
    .rejects.toThrow('code 17');
  await expect(runWorker(config, unknown, otherSession)).resolves.toMatchObject({ sandbox: 'read-only' });
  await expect(runWorker(config, resume, isolated)).resolves.toMatchObject({ sandbox: 'workspace-write' });
});

it('validates run requests and enforces the escalation effort guardrail', async () => {
  const config = testConfig();
  const request = { mode: 'exec', workdir, prompt: 'test' } as const;
  await expect(runWorker(config, { ...request, mode: 'invalid' as WorkerRunRequest['mode'] }, env))
    .rejects.toThrow('Invalid worker mode');
  await expect(runWorker(config, { ...request, mode: 'resume', sessionId: ' ' }, env)).rejects.toThrow('--session');
  await expect(runWorker(config, { ...request, mode: 'resume', sessionId: '--dangerously-bypass-approvals-and-sandbox' }, env))
    .rejects.toThrow('--session');
  await expect(runWorker(config, { ...request, mode: 'review', resumeWrite: true }, env)).rejects.toThrow('--resume-write');
  await expect(runWorker(config, request, { ...env, LORDER_WORKER: '1' })).rejects.toThrow('cannot delegate');
  await expect(runWorker(config, { ...request, workdir: join(workdir, 'missing') }, env)).rejects.toThrow('Working directory not found');
  await expect(runWorker(config, { ...request, prompt: '  ' }, env)).rejects.toThrow('non-empty prompt');
  config.workers.custom.enabled = false;
  await expect(runWorker(config, { ...request, worker: 'custom' }, env)).rejects.toThrow('disabled');
  await expect(runWorker(config, { ...request, escalation: true, effort: 'xhigh' }, env)).rejects.toThrow('forbidEscalationXhigh');
  config.workers.codex.escalationModel = 'example-review';
  await expect(runWorker(config, { ...request, model: 'EXAMPLE-REVIEW', effort: 'xhigh' }, env)).rejects.toThrow('forbidEscalationXhigh');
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
  await expect(runWorker(config, request, { ...env, FIXTURE_CASE: 'codex-nonzero' }))
    .rejects.toThrow(/^Codex exited with code 1\.(?![\s\S]*private tool transcript)[\s\S]*Usage limit reached/);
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

it('discovers Antigravity in home before PATH and probes its real version', async () => {
  const homeBin = join(env.USERPROFILE!, '.gemini', 'bin', windows ? 'agy.exe' : 'agy');
  await mkdir(dirname(homeBin), { recursive: true });
  await mkdir(homeBin);
  await expect(resolveAntigravityBinary(undefined, env)).resolves.toEqual({ executable: binaries.antigravity, source: 'path' });
  await rmdir(homeBin);
  await copyFile(process.execPath, homeBin);
  await expect(resolveAntigravityBinary(undefined, env)).resolves.toEqual({ executable: homeBin, source: 'home' });
  await expect(resolveAntigravityBinary(' agy ', env)).resolves.toEqual({ executable: binaries.antigravity, source: 'configured' });
  await expect(resolveAntigravityBinary(join(scratch, 'missing agy'), env)).resolves.toBeNull();
  const config = testConfig();
  config.workers.antigravity.binaryPath = '';
  expect((await runDoctor(config, env)).workers.antigravity).toMatchObject({
    available: true, source: 'home', version: process.version, executable: homeBin,
  });
});

it('passes Antigravity only external context directories and handles the NDJSON result contract', async () => {
  const config = testConfig();
  Object.assign(config.workers.antigravity, {
    defaultModel: 'example-high', defaultEffort: 'high', escalationModel: 'example-xhigh', escalationEffort: 'xhigh',
  });
  const request = { worker: 'antigravity', mode: 'exec', workdir, prompt: 'test' } as const;
  const result = await runWorker(config, {
    ...request, model: 'example-high', effort: 'high', timeoutMs: 2200,
    contextFiles: [join(workdir, 'in.txt'), join(scratch, 'a.txt'), join(scratch, 'b.txt'), join(scratch, 'other', 'c.txt')],
  }, env);
  const { args } = JSON.parse(result.output);
  expect(result.effort).toBe('high');
  expect(args).not.toContain('--effort');
  expect(args.slice(-6)).toEqual(['--add-dir', scratch, '--add-dir', join(scratch, 'other'), '--print-timeout', '3s']);
  await expect(runWorker(config, { ...request, mode: 'resume', sessionId: 'old-agy' }, { ...env, FIXTURE_CASE: 'agy-deltas' }))
    .resolves.toMatchObject({ output: 'first second', sessionId: 'old-agy', usage });
  await expect(runWorker(config, request, { ...env, FIXTURE_CASE: 'agy-error' }))
    .rejects.toThrow(/agy backend failed[\s\S]*agy stderr/);
  await expect(runWorker(config, request, { ...env, FIXTURE_CASE: 'incomplete' })).rejects.toThrow('missing result');
  await expect(runWorker(config, { ...request, escalation: true }, env))
    .resolves.toMatchObject({ model: 'example-high', effort: 'high' });
  config.guardrails.forbidEscalationXhigh = false;
  await expect(runWorker(config, { ...request, escalation: true }, env))
    .resolves.toMatchObject({ model: 'example-xhigh', effort: 'xhigh' });
  await expect(runWorker(config, { ...request, model: 'example-high', effort: 'medium' }, env))
    .rejects.toThrow('Explicit --effort conflicts');
  await expect(runWorker(config, { ...request, model: 'example-max' }, env))
    .resolves.toMatchObject({ effort: 'xhigh' });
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
