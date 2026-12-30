import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDefaultConfig, saveConfigFile } from '../src/index.js';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const windows = process.platform === 'win32';
const configFile = 'cli settings.json';
let scratch: string;
let cli: string;
let env: NodeJS.ProcessEnv;
let codex: string;
let claude: string;
let git: string;
let customScript: string;

async function makeCommand(name: string, scriptBody: string): Promise<string> {
  const script = join(scratch, name + '.mjs');
  await writeFile(script, '#!/usr/bin/env node\n' + scriptBody, { mode: 0o755 });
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
  scratch = await mkdtemp(join(testRoot, 'runner-cli-test-'));
  const buildDir = join(scratch, 'build');
  const compile = spawnSync(process.execPath, [
    join(projectRoot, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.json', '--outDir', buildDir,
  ], { cwd: projectRoot, encoding: 'utf8' });
  expect(compile.status, compile.stderr || compile.stdout).toBe(0);
  await copyFile(join(projectRoot, 'package.json'), join(scratch, 'package.json'));
  cli = join(buildDir, 'cli.js');

  [codex, claude, git] = await Promise.all([
    makeCommand('fake-codex', 'console.log("codex fixture 1.0.0");'),
    makeCommand('fake-claude', 'console.log("claude fixture 2.0.0");'),
    makeCommand('git', 'console.log("git version 3.0.0");'),
  ]);
  customScript = join(scratch, 'custom worker.mjs');
  await writeFile(customScript, String.raw`
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = Buffer.concat(chunks).toString('utf8');
if (input === 'fail the fixture') {
  console.error('custom fixture cannot complete the task');
  process.exitCode = 19;
} else {
  const output = JSON.stringify({ input, cwd: process.cwd(), args: process.argv.slice(2) });
  console.log(JSON.stringify({ output, sessionId: process.env.LORDER_SESSION_ID || 'cli-session' }));
}
`);

  const config = createDefaultConfig();
  config.workers.codex.binaryPath = codex;
  config.workers['claude-code'].binaryPath = claude;
  Object.assign(config.workers.custom, {
    enabled: true,
    command: process.execPath,
    argsTemplate: [customScript, '{{mode}}', '{{model}}', '{{effort}}', '{{sandbox}}'],
  });
  await saveConfigFile(join(scratch, configFile), config);
  env = {
    ...process.env,
    PATH: [scratch, dirname(process.execPath)].join(delimiter),
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    LOCALAPPDATA: join(scratch, 'empty localappdata'),
    HOME: join(scratch, 'home'),
    USERPROFILE: join(scratch, 'home'),
    LORDER_HOME: join(scratch, 'lorder home'),
  };
});

afterAll(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

function runCli(...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], { cwd: scratch, env, encoding: 'utf8', timeout: 10_000 });
}

it('prints the package version for either version flag', async () => {
  const manifest = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8'));
  for (const flag of ['--version', '-v']) {
    const result = runCli(flag);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe(manifest.version);
  }
  expect(runCli('--help').stdout).toContain('-v, --version');
  expect(runCli('--version', 'extra').status).toBe(1);
});

it('reports actual tool availability as JSON with and without an explicit config', () => {
  const result = runCli('doctor', '--json', '--config', configFile);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toBe('');
  const report = JSON.parse(result.stdout);
  expect(report).toMatchObject({
    platform: process.platform,
    arch: process.arch,
    checkedAt: expect.any(String),
    node: { available: true, executable: process.execPath, version: process.version },
    git: { available: true, executable: git, version: 'git version 3.0.0', source: 'path' },
    workers: {
      codex: { available: true, executable: codex, version: 'codex fixture 1.0.0', source: 'configured' },
      'claude-code': { available: true, executable: claude, version: 'claude fixture 2.0.0', source: 'configured' },
      custom: { available: true, executable: process.execPath, version: null, source: 'configured' },
    },
  });
  expect(new Date(report.checkedAt).toISOString()).toBe(report.checkedAt);

  const defaults = runCli('doctor', '--json');
  expect(defaults.status, defaults.stderr).toBe(0);
  expect(JSON.parse(defaults.stdout).workers.custom).toMatchObject({ available: false, source: 'missing' });
  expect(runCli('doctor', '--config', configFile).stdout).toContain('Lorder doctor');
  const badConfig = runCli('doctor', '--config', 'missing.json');
  expect(badConfig.status).toBe(1);
  expect(badConfig.stderr).toContain('Config file not found');
});

it('runs a worker with a prompt file, writes the output, and emits a JSON receipt', async () => {
  const workdir = join(scratch, 'selected workspace');
  const prompt = '  检查中文输入的换行。\r\n第二行\n';
  await mkdir(workdir);
  await writeFile(join(scratch, 'task input.txt'), prompt, 'utf8');
  const result = runCli(
    'run', '--mode', 'resume', '--worker', 'custom', '--workdir', 'selected workspace',
    '--config', configFile, '--prompt-file', 'task input.txt', '--session', 'old session',
    '--model', 'override', '--effort', 'medium', '--out-file', 'receipts/output.txt',
    '--context-file', 'task input.txt', '--context-file', configFile, '--json',
  );
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toBe('');
  const receipt = JSON.parse(result.stdout);
  expect(receipt).toMatchObject({
    worker: 'custom', mode: 'resume', model: 'override', effort: 'medium', sessionId: 'old session', exitCode: 0,
    sandbox: 'read-only', executable: process.execPath, stderr: '', usage: null,
  });
  expect(JSON.parse(receipt.output)).toEqual({
    input: prompt, cwd: workdir, args: ['resume', 'override', 'medium', 'read-only'],
  });
  expect(await readFile(join(scratch, 'receipts', 'output.txt'), 'utf8')).toBe(receipt.output);
});

it('prints a readable receipt and validates ui options', () => {
  const result = runCli('run', '--config', configFile, '--mode', 'review', '--worker', 'custom', '--escalation');
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('custom review | custom-default (high) | read-only');
  expect(result.stdout).toContain('Session cli-session');
  expect(result.stdout).toContain('Review the current workspace changes');
  expect(runCli('ui', '--help').stdout).toContain('lorder ui');
  const ui = runCli('ui', '--port', 'invalid');
  expect(ui.status).toBe(1);
  expect(ui.stderr).toContain('Invalid --port');
});

it('exits nonzero with clear diagnostics for invalid requests, missing executables, and child failure', async () => {
  const config = createDefaultConfig();
  config.workers.codex.binaryPath = join(scratch, 'missing-codex');
  await saveConfigFile(join(scratch, 'missing-binary.json'), config);
  const failures = [
    { args: ['--mode', 'bad'], message: 'Invalid --mode' },
    { args: ['--mode', 'resume', '--prompt', 'test'], message: '--session' },
    { args: ['--mode', 'exec', '--worker', 'custom'], message: 'non-empty prompt' },
    { args: ['--mode', 'exec', '--prompt', 'test', '--prompt-file', 'file'], message: 'Choose either' },
    { args: ['--mode', 'exec', '--prompt', 'test', '--config', 'missing-binary.json'], message: 'Codex executable not found' },
    { args: ['--mode', 'exec', '--worker', 'custom', '--prompt', 'fail the fixture'], message: 'code 19. custom fixture cannot complete the task' },
  ];
  for (const { args, message } of failures) {
    const settings = args.includes('--config') ? [] : ['--config', configFile];
    const result = runCli('run', ...settings, ...args, '--json');
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain(message);
    expect(result.stdout).toBe('');
  }
});

it('saves, activates, audits, and deletes presets and uses the global config only when no project config exists', async () => {
  const config = createDefaultConfig();
  config.defaultWorker = 'custom';
  Object.assign(config.workers.custom, { enabled: true, command: process.execPath, argsTemplate: [customScript] });
  await saveConfigFile(join(scratch, configFile), config);
  const settings = ['--presets-file', 'preset fixtures.json'];
  const runPreset = (...args: string[]) => runCli('preset', ...args, ...settings, '--json');

  const saved = runPreset('save', '--id', 'codex-first', '--name', 'Codex first', '--commander', 'codex', '--config', configFile);
  expect(saved.status, saved.stderr).toBe(0);
  expect(JSON.parse(saved.stdout).preset.activation).toMatchObject({ codexRole: 'commander', antigravityPlugin: 'disabled' });
  const second = runPreset('save', '--id', 'agy-first', '--name', 'AGY first', '--commander', 'antigravity', '--config', configFile);
  expect(second.status, second.stderr).toBe(0);
  expect(JSON.parse(second.stdout).preset.activation).toMatchObject({ codexRole: 'none', antigravityPlugin: 'lorder' });
  expect(JSON.parse(runPreset('list').stdout).presets).toHaveLength(2);

  const used = runPreset('use', 'codex-first', '--config', configFile, '--out', 'preset exports');
  expect(used.status, used.stderr).toBe(0);
  expect(JSON.parse(used.stdout)).toMatchObject({ presetId: 'codex-first', audit: { ok: true } });
  expect(JSON.parse(runPreset('status', '--config', configFile).stdout)).toMatchObject({ activePresetId: 'codex-first', audit: { ok: true } });
  const fallback = runCli('run', '--mode', 'exec', '--prompt', 'global preset', '--json');
  expect(fallback.status, fallback.stderr).toBe(0);
  expect(JSON.parse(fallback.stdout).worker).toBe('custom');
  expect(runCli('run', '--mode', 'exec', '--prompt', 'explicit path', '--config', 'absent.json').status).toBe(1);
  expect(runPreset('delete', 'codex-first').stderr).toContain('Cannot delete active preset');
  expect(JSON.parse(runPreset('delete', 'agy-first').stdout)).toMatchObject({ deleted: true });

  const manifest = join(env.USERPROFILE!, '.gemini', 'config', 'skills.json');
  await mkdir(join(env.USERPROFILE!, '.gemini', 'config'), { recursive: true });
  await writeFile(manifest, JSON.stringify({ entries: [{ path: 'fixture', include_only: ['lorder-worker'] }] }));
  const failedAudit = runPreset('use', 'codex-first', '--config', configFile, '--out', 'preset exports');
  expect(failedAudit.status).toBe(1);
  expect(JSON.parse(failedAudit.stdout).audit).toMatchObject({ ok: false });
  expect(failedAudit.stderr).toContain('lorderWorkerSkill');
});
