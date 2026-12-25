import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activatePreset, applyDelegationPreset, auditMachineState, createDefaultConfig, DEFAULT_CODEX_WORKER_BLOCK, deletePreset,
  extractLegacyCodexWorkerBlock, extractMarkerBlock, loadConfigFile, loadPresetStore, PresetRecordSchema,
  PresetStoreSchema, readTopLevelTomlKeys, reconcileMarkerBlock, resolveGlobalActiveConfigPath, resolveMachinePaths,
  resolvePresetsPath, savePresetStore, setActivePresetId, startUiServer, upsertPreset, upsertTopLevelTomlKeys, type PresetRecord,
} from '../src/index.js';

function makePreset(host: 'antigravity' | 'codex' | 'cursor'): PresetRecord {
  const config = createDefaultConfig();
  config.defaultWorker = host === 'codex' ? 'antigravity' : 'codex';
  return {
    id: host, name: host, description: '', updatedAt: '2026-01-01T00:00:00Z',
    commander: { host, model: 'fixture-model', effort: 'high' },
    activation: {
      antigravityPlugin: host === 'antigravity' ? 'lorder' : 'disabled',
      codexRole: host === 'codex' ? 'commander' : host === 'antigravity' ? 'worker' : 'none',
    },
    config,
  };
}

async function writeFixture(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, 'utf8');
}

describe('preset schema and store', () => {
  it('rejects all commander and worker conflicts and invalid store references', () => {
    const agy = makePreset('antigravity');
    const codex = makePreset('codex');
    const cursor = makePreset('cursor');
    expect(PresetRecordSchema.safeParse(agy).success).toBe(true);
    expect(PresetRecordSchema.safeParse(codex).success).toBe(true);
    const conflicts = [
      { ...agy, config: { ...agy.config, defaultWorker: 'antigravity' } },
      { ...agy, activation: { ...agy.activation, antigravityPlugin: 'disabled' } },
      { ...agy, activation: { ...agy.activation, codexRole: 'commander' } },
      { ...codex, activation: { ...codex.activation, codexRole: 'worker' } },
      { ...codex, activation: { ...codex.activation, antigravityPlugin: 'legacy-codex-commander' } },
      { ...cursor, activation: { ...cursor.activation, antigravityPlugin: 'lorder' } },
      { ...cursor, activation: { ...cursor.activation, codexRole: 'commander' } },
      { ...cursor, id: '../preset' },
    ];
    for (const invalid of conflicts) expect(PresetRecordSchema.safeParse(invalid).success).toBe(false);
    expect(PresetStoreSchema.safeParse({ schemaVersion: 1, activePresetId: 'missing', presets: [agy] }).success).toBe(false);
    expect(PresetStoreSchema.safeParse({ schemaVersion: 1, activePresetId: null, presets: [agy, agy] }).success).toBe(false);
  });

  it('persists an atomic store, replaces entries by ID, and protects the active entry', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lorder-preset-store-'));
    try {
      const env = { LORDER_HOME: ` ${dir} ` };
      const path = resolvePresetsPath(undefined, env);
      expect(path).toBe(join(dir, 'presets.json'));
      expect(resolveGlobalActiveConfigPath(env)).toBe(join(dir, 'active.config.json'));
      expect(await loadPresetStore(path)).toEqual({ schemaVersion: 1, activePresetId: null, presets: [] });

      const agy = makePreset('antigravity');
      const codex = makePreset('codex');
      await upsertPreset(agy, path);
      await upsertPreset(codex, path);
      const renamed = { ...agy, name: 'New name' };
      await upsertPreset(renamed, path);
      expect(await setActivePresetId('codex', path)).toMatchObject({ activePresetId: 'codex', presets: [renamed, codex] });
      await expect(setActivePresetId('missing', path)).rejects.toThrow('does not exist');
      await expect(deletePreset('codex', path)).rejects.toThrow('Cannot delete active preset');
      await expect(savePresetStore({ schemaVersion: 1, activePresetId: 'missing', presets: [codex] }, path)).rejects.toThrow();
      expect(await deletePreset('antigravity', path)).toEqual({ schemaVersion: 1, activePresetId: 'codex', presets: [codex] });
      expect(await readdir(dir)).toEqual(['presets.json']);
      await writeFile(path, '{invalid');
      await expect(loadPresetStore(path)).rejects.toBeInstanceOf(SyntaxError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('surgical configuration edits', () => {
  it.each(['\n', '\r\n'])('patches only TOML model keys before the first table (%j)', (eol) => {
    const prefix = ['# prelude', 'developer_instructions = """', 'model = "instruction text"', '[inside.instructions]', '"""',
      "  model  =  'old#model'   # keep this comment", ''].join(eol);
    const suffix = ['[mcp_servers.demo]', 'model = "nested"', 'model_reasoning_effort = "a comment # inside quotes"', '',
      '[projects.demo]', 'trust_level = "trusted"'].join(eol);
    expect(readTopLevelTomlKeys(prefix + suffix)).toEqual({ model: 'old#model' });
    const patched = upsertTopLevelTomlKeys(prefix + suffix, { model: 'new "model"', model_reasoning_effort: 'high' });
    expect(patched).toBe(prefix.replace("'old#model'", '"new \\"model\\""') + `model_reasoning_effort = "high"${eol}` + suffix);
    expect(readTopLevelTomlKeys(patched)).toEqual({ model: 'new "model"', model_reasoning_effort: 'high' });
  });

  it.each(['"', "'"])('updates TOML keys quoted with %j in place', (quote) => {
    const content = `${quote}model${quote} = "gpt-6.2-sol" # keep\n`
      + `${quote}model_reasoning_effort${quote} = 'medium'\n[profiles.demo]\n${quote}model${quote} = "gpt-6.2-sol"\n`;
    expect(readTopLevelTomlKeys(content)).toEqual({ model: 'gpt-6.2-sol', model_reasoning_effort: 'medium' });
    const updates = { model: 'gpt-6.3-astra', model_reasoning_effort: 'high' };
    const patched = upsertTopLevelTomlKeys(content, updates);
    expect(patched).toBe(content.replace('"gpt-6.2-sol"', '"gpt-6.3-astra"').replace("'medium'", '"high"'));
    expect(readTopLevelTomlKeys(patched)).toEqual(updates);
  });

  it.each(['\n', '\r\n'])('replaces or removes only the legacy and marked Markdown sections (%j)', (eol) => {
    const before = `# Before${eol}Keep exactly.  ${eol}${eol}`;
    const legacy = `# 后台工兵执行边界（受主控派活时）${eol}${eol}Old worker rules.`;
    const after = `${eol}${eol}## Personal notes${eol}Keep this too.`;
    expect(extractLegacyCodexWorkerBlock(before + legacy + after)).toBe(legacy);
    const updated = reconcileMarkerBlock(before + legacy + after, '# New rules\n\nNew content.');
    expect(updated).toBe(`${before}<!-- LORDER:START -->${eol}# New rules${eol}${eol}New content.${eol}<!-- LORDER:END -->${after}`);
    expect(reconcileMarkerBlock(updated, 'Other rules')).toBe(`${before}<!-- LORDER:START -->${eol}Other rules${eol}<!-- LORDER:END -->${after}`);
    expect(reconcileMarkerBlock(updated, null)).toBe(before + after);
    expect(reconcileMarkerBlock(before + legacy + after, null)).toBe(before + after);
    expect(extractMarkerBlock(reconcileMarkerBlock(before + after, 'Appended'))).toBe('Appended');
    expect(reconcileMarkerBlock(reconcileMarkerBlock(before, 'Appended'), null)).toBe(before);
  });
});

describe('preset activation', () => {
  let dir: string;
  let options: { cwd: string; homeDir: string; lorderHome: string; lorderCliPath: string; hubScanUrl: string | null };
  let paths: ReturnType<typeof resolveMachinePaths>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'lorder-machine-test-'));
    options = { cwd: dir, homeDir: join(dir, 'simulated home'), lorderHome: join(dir, 'lorder home'),
      lorderCliPath: join(dir, 'bin with spaces', 'cli.js'), hubScanUrl: null };
    paths = resolveMachinePaths({ ...options, env: {} });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('switches between both commander roles, legacy and disabled plugins, and keeps unrelated settings', async () => {
    const geminiBase = { unrelated: { enabled: true }, plugins: { thirdParty: { enabled: true, note: 'preserve' }, 'codex-commander': { channel: 'stable' } } };
    const legacy = `${DEFAULT_CODEX_WORKER_BLOCK.replace(/\n/g, '\r\n')}\r\n\r\n# User section\r\nPreserve exactly.  \r\n`;
    const tables = '[mcp_servers.demo]\r\ncommand = "demo"\r\n[projects.sample]\r\nmodel = "nested"\r\n';
    await writeFixture(paths.geminiConfigPath, JSON.stringify(geminiBase));
    await writeFixture(join(paths.geminiCodexCommanderPluginDir, 'plugin.json'), '{}');
    await writeFixture(paths.codexAgentsPath, legacy);
    await writeFixture(paths.codexConfigPath, `model = 'initial' # keep\r\n${tables}`);

    const codex = makePreset('codex');
    codex.activation.codexConfigModel = 'codex-commander-fixture';
    codex.activation.codexConfigEffort = 'high';
    const agy = makePreset('antigravity');
    agy.config.export.hosts = ['codex'];
    agy.activation.codexConfigModel = 'codex-worker-fixture';
    agy.activation.codexConfigEffort = 'medium';
    const invokePrefix = `node "${paths.lorderCliPath}" run --config "${paths.activeGlobalConfigPath}"`;
    const skill = join(paths.codexSkillsDir, 'lorder-worker', 'SKILL.md');

    expect((await activatePreset(codex, options)).audit).toMatchObject({ ok: true, activePresetId: 'codex' });
    expect(await readFile(skill, 'utf8')).toContain(`${invokePrefix} --mode exec`);
    const rules = extractMarkerBlock(await readFile(paths.codexAgentsPath, 'utf8'));
    expect(rules).toContain('`lorder-worker`');
    expect(rules).not.toContain(invokePrefix);
    expect(rules).not.toContain('brief.md');

    expect((await activatePreset(agy, options)).audit.ok).toBe(true);
    expect(await loadConfigFile(paths.configPath)).toEqual(agy.config);
    expect(await loadConfigFile(paths.activeGlobalConfigPath)).toEqual(agy.config);
    await expect(readFile(skill, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(join(paths.geminiLorderPluginDir, 'skills', 'lorder-worker', 'SKILL.md'), 'utf8')).toContain(invokePrefix);
    const agents = await readFile(paths.codexAgentsPath, 'utf8');
    expect(extractMarkerBlock(agents)?.replace(/\r\n/g, '\n')).toBe(DEFAULT_CODEX_WORKER_BLOCK);
    expect(agents.endsWith('# User section\r\nPreserve exactly.  \r\n')).toBe(true);
    expect(await readFile(paths.codexConfigPath, 'utf8')).toBe(`model = "codex-worker-fixture" # keep\r\nmodel_reasoning_effort = "medium"\r\n${tables}`);
    expect(JSON.parse(await readFile(paths.geminiConfigPath, 'utf8'))).toEqual({
      ...geminiBase, plugins: { ...geminiBase.plugins, 'codex-commander': { channel: 'stable', enabled: false }, lorder: { enabled: true } },
    });

    agy.activation.antigravityPlugin = 'legacy-codex-commander';
    agy.activation.codexWorkerBlock = '# Custom boundary\nOnly use the assigned files.';
    expect((await activatePreset(agy, options)).audit.observed.antigravityPlugins).toEqual({ 'codex-commander': true, lorder: false });
    expect(extractMarkerBlock(await readFile(paths.codexAgentsPath, 'utf8'))?.replace(/\r\n/g, '\n')).toBe(agy.activation.codexWorkerBlock);
    expect((await activatePreset(makePreset('cursor'), options)).audit).toMatchObject({ ok: true, observed: { codexAgentsMd: { hasMarker: false } } });
    expect((await activatePreset(codex, options)).audit.ok).toBe(true);
  });

  it('requires the legacy manifest before touching the active config', async () => {
    const agy = makePreset('antigravity');
    agy.activation.antigravityPlugin = 'legacy-codex-commander';
    await expect(activatePreset(agy, options)).rejects.toThrow('Legacy Antigravity plugin manifest not found');
    await expect(readFile(paths.activeGlobalConfigPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('inherits model and effort independently, including legacy commander metadata', async () => {
    const preset = makePreset('codex');
    const toml = "model = 'local' # keep\nmodel_reasoning_effort = 'low'\n[profiles.work]\nmodel = 'profile'\n";
    await writeFixture(paths.codexConfigPath, toml);
    await activatePreset(preset, options);
    expect(await readFile(paths.codexConfigPath, 'utf8')).toBe(toml);
    preset.commander = { host: 'codex' };
    const store = await upsertPreset(preset, join(dir, 'presets.json'));
    expect(store.presets[0].commander).toEqual({ host: 'codex' });
    preset.activation.codexConfigEffort = 'high';
    expect((await activatePreset(preset, options)).audit.ok).toBe(true);
    const changed = toml.replace("'low'", '"high"');
    expect(await readFile(paths.codexConfigPath, 'utf8')).toBe(changed);
    delete preset.activation.codexConfigEffort;
    preset.activation.codexConfigModel = 'chosen';
    await activatePreset(preset, options);
    expect(await readFile(paths.codexConfigPath, 'utf8')).toBe(changed.replace("'local'", '"chosen"'));
  });

  it('saves only explicit commander settings through the preset CLI and reports failed activation', async () => {
    const originalArgs = process.argv;
    const originalExitCode = process.exitCode;
    vi.stubEnv('HOME', options.homeDir);
    vi.stubEnv('USERPROFILE', options.homeDir);
    vi.stubEnv('LORDER_HOME', options.lorderHome);
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const run = async (...args: string[]) => {
      output.mockClear();
      process.argv = [process.execPath, 'cli', 'preset', ...args, '--config', paths.configPath, '--json'];
      vi.resetModules();
      await import('../src/cli.js');
      await vi.waitFor(() => expect(output).toHaveBeenCalledOnce());
      return JSON.parse(output.mock.calls[0][0]);
    };
    try {
      await writeFixture(paths.configPath, JSON.stringify(makePreset('codex').config));
      const save = ['save', '--name', 'Codex', '--commander', 'codex', '--id'];
      const inherited = await run(...save, 'inherit');
      expect(inherited.preset.commander).toEqual({ host: 'codex' });
      expect(inherited.preset.activation).toEqual({ antigravityPlugin: 'disabled', codexRole: 'commander' });
      const chosen = await run(...save, 'chosen', '--commander-model', 'selected', '--commander-effort', 'high');
      expect(chosen.preset.activation).toMatchObject({ codexConfigModel: 'selected', codexConfigEffort: 'high' });
      await run('use', 'inherit', '--out', paths.outDir);
      await writeFixture(paths.geminiSkillsManifestPath, '{"include_only":["lorder-worker"]}');
      const failed = await run('use', 'chosen', '--out', paths.outDir);
      expect(failed).toMatchObject({ rolledBack: true, audit: { ok: false } });
      expect(process.exitCode).toBe(1);
      expect(errors).toHaveBeenCalledWith(expect.stringContaining('lorderWorkerSkill'));
      expect((await loadPresetStore()).activePresetId).toBe('inherit');
      await expect(readFile(paths.codexConfigPath)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      process.argv = originalArgs;
      process.exitCode = originalExitCode;
      vi.unstubAllEnvs();
    }
  });

  it('rejects a rolled-back preset over HTTP and retains the previous ID', async () => {
    const presetsPath = join(dir, 'store.json');
    await upsertPreset(makePreset('antigravity'), presetsPath);
    await upsertPreset(makePreset('codex'), presetsPath);
    const server = await startUiServer({ cwd: dir, port: 0, machinePaths: paths, presetsPath, hubScanUrl: null });
    try {
      const use = (id: string) => fetch(`${server.url}/api/presets/${id}/activate`, { method: 'POST' });
      expect((await use('antigravity')).status).toBe(200);
      await writeFixture(paths.geminiSkillsManifestPath, '{"include_only":["lorder-worker"]}');
      const failed = await use('codex');
      expect(failed.status).toBe(409);
      expect(await failed.json()).toMatchObject({
        error: expect.stringContaining('lorderWorkerSkill'), activePresetId: 'antigravity', report: { rolledBack: true },
      });
      expect((await loadPresetStore(presetsPath)).activePresetId).toBe('antigravity');
      expect((await auditMachineState(makePreset('antigravity'), options)).ok).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('restores the previous preset, local skill, plugin and exports after a late audit failure', async () => {
    await writeFixture(paths.geminiConfigPath, '{"plugins":{"lorder":{"enabled":false}}}');
    const presetsPath = join(dir, 'store.json');
    const codex = makePreset('codex');
    const agy = makePreset('antigravity');
    agy.activation.codexConfigModel = 'temporary';
    agy.activation.codexWorkerBlock = '# Lorder delegation rules';
    agy.config.projectName = 'changed';
    agy.config.export.hosts = ['codex'];
    await upsertPreset(codex, presetsPath);
    await upsertPreset(agy, presetsPath);
    await activatePreset(codex, { ...options, presetsPath });
    const manifest = join(paths.geminiLorderPluginDir, 'plugin.json');
    const userFile = join(paths.geminiLorderPluginDir, 'user.txt');
    const exported = join(paths.outDir, 'codex', 'AGENTS.md');
    await writeFixture(exported, 'old export');
    await writeFixture(manifest, '{"previous":true}');
    await writeFixture(userFile, 'keep');
    const existing = [presetsPath, paths.codexAgentsPath, paths.geminiConfigPath, paths.configPath,
      paths.activeGlobalConfigPath, join(paths.codexSkillsDir, 'lorder-worker', 'SKILL.md'), manifest, userFile, exported];
    const readExisting = () => Promise.all(existing.map((file) => readFile(file, 'utf8')));
    const before = await readExisting();
    const result = await activatePreset(agy, { ...options, presetsPath });
    expect(result).toMatchObject({ rolledBack: true, audit: { ok: false } });
    expect(await readExisting()).toEqual(before);
    expect((await loadPresetStore(presetsPath)).activePresetId).toBe('codex');
    expect(await readdir(paths.geminiLorderPluginDir)).toEqual(['plugin.json', 'user.txt']);
    await expect(readFile(paths.codexConfigPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('undoes earlier writes when a plugin file cannot be published', async () => {
    const conflict = join(paths.geminiLorderPluginDir, 'rules', 'AGENTS.md');
    await mkdir(conflict, { recursive: true });
    await writeFixture(paths.codexAgentsPath, 'original\r\n');
    await expect(activatePreset(makePreset('antigravity'), options)).rejects.toThrow();
    expect(await readFile(paths.codexAgentsPath, 'utf8')).toBe('original\r\n');
    expect(await readdir(conflict)).toEqual([]);
    expect(await readdir(paths.geminiLorderPluginDir)).toEqual(['rules']);
    for (const path of [paths.configPath, paths.activeGlobalConfigPath]) {
      await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
    }
    await expect(readdir(paths.outDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('unmounts a newly registered Hub skill if the active ID cannot be saved', async () => {
    const presetsPath = join(dir, 'store.json');
    const hubScanUrl = 'http://fixture.invalid/api/scan';
    const original = '{"other":{"mode":"global"}}';
    await writeFixture(paths.agentEnvHubScopesPath, original);
    const localSkill = join(paths.codexSkillsDir, 'lorder-worker', 'SKILL.md');
    const managedSkill = join(paths.agentEnvHubSkillsDir, 'lorder-worker', 'SKILL.md');
    const scans: string[][] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const scopes = JSON.parse(await readFile(paths.agentEnvHubScopesPath, 'utf8'));
      const agents = scopes['lorder-worker'].agentIds;
      scans.push(agents);
      if (agents.includes('codex')) await writeFixture(localSkill, await readFile(managedSkill, 'utf8'));
      else await rm(dirname(localSkill), { recursive: true });
      return new Response('{}');
    });
    await expect(activatePreset(makePreset('codex'), { ...options, hubScanUrl, presetsPath })).rejects.toThrow('does not exist');
    expect(scans).toEqual([['codex'], []]);
    expect(await readFile(paths.agentEnvHubScopesPath, 'utf8')).toBe(original);
    for (const file of [localSkill, managedSkill, paths.codexAgentsPath, paths.configPath, paths.geminiConfigPath]) {
      await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
    }
  });

  it('does not publish active configs or exports when Hub sync fails', async () => {
    const agentEnvHubCliPath = join(dir, 'failing hub cli.mjs');
    await writeFixture(paths.agentEnvHubScopesPath, '{}');
    await writeFixture(agentEnvHubCliPath, 'process.exit(7);');

    await expect(activatePreset(makePreset('codex'), { ...options, agentEnvHubCliPath }))
      .rejects.toThrow('AgentEnv Hub sync exited with code 7');
    for (const path of [paths.activeGlobalConfigPath, paths.configPath]) {
      await expect(readFile(path, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    }
    await expect(readdir(paths.outDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('keeps the Antigravity commander disabled if Hub sync leaves Codex delegation available', async () => {
    const hubScanUrl = 'http://127.0.0.1:12345/api/scan';
    await writeFixture(paths.agentEnvHubScopesPath, '{}');
    await writeFixture(join(paths.codexSkillsDir, 'lorder-worker', 'SKILL.md'), 'stale Codex skill');
    const scan = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}'));
    const { audit, rolledBack } = await activatePreset(makePreset('antigravity'), { ...options, hubScanUrl });
    expect(rolledBack).toBe(true);
    expect(scan).toHaveBeenCalledTimes(2);
    expect(audit).toMatchObject({ ok: false, observed: { antigravityPlugins: { 'codex-commander': false, lorder: false } } });
    expect(audit.checks.find(({ id }) => id === 'antiRecursion')?.ok).toBe(false);
  });

  it('restores an existing Hub scope and skill before asking Hub to remount them', async () => {
    const hubScanUrl = 'http://fixture.invalid/api/scan';
    const original = '{"lorder-worker":{"mode":"selected","agentIds":["codex"]},"other":{"mode":"global"}}';
    const managedSkill = join(paths.agentEnvHubSkillsDir, 'lorder-worker', 'SKILL.md');
    const localSkill = join(paths.codexSkillsDir, 'lorder-worker', 'SKILL.md');
    await writeFixture(paths.agentEnvHubScopesPath, original);
    await writeFixture(managedSkill, 'previous');
    await writeFixture(localSkill, 'previous');
    const scan = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async () => {
      await rm(dirname(localSkill), { recursive: true });
      throw new Error('partial Hub sync');
    }).mockImplementationOnce(async () => {
      expect(await readFile(paths.agentEnvHubScopesPath, 'utf8')).toBe(original);
      await writeFixture(localSkill, await readFile(managedSkill, 'utf8'));
      return new Response('{}');
    });
    await expect(activatePreset(makePreset('antigravity'), { ...options, hubScanUrl })).rejects.toThrow('partial Hub sync');
    expect(scan).toHaveBeenCalledTimes(2);
    expect(await readFile(localSkill, 'utf8')).toBe('previous');
  });

  it('uses Hub HTTP when available and falls back to the injected Hub CLI only when needed', async () => {
    const codex = makePreset('codex');
    const localSkill = join(paths.codexSkillsDir, 'lorder-worker', 'SKILL.md');
    const managedSkill = join(paths.agentEnvHubSkillsDir, 'lorder-worker', 'SKILL.md');
    const hubScanUrl = 'http://127.0.0.1:12345/api/scan';
    await writeFixture(paths.agentEnvHubScopesPath, '{"other":{"mode":"global"}}');
    const scan = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async () => {
      await writeFixture(localSkill, await readFile(managedSkill, 'utf8'));
      return new Response('{}');
    }).mockRejectedValueOnce(new TypeError('Hub HTTP unavailable'));
    expect((await activatePreset(codex, { ...options, hubScanUrl })).audit.ok).toBe(true);
    expect(scan).toHaveBeenCalledWith(hubScanUrl, { method: 'POST', signal: expect.any(AbortSignal) });
    expect(JSON.parse(await readFile(paths.agentEnvHubScopesPath, 'utf8'))).toEqual({
      other: { mode: 'global' }, 'lorder-worker': { mode: 'selected', agentIds: ['codex'] },
    });

    const agentEnvHubCliPath = join(dir, 'fake hub cli.mjs');
    await writeFixture(agentEnvHubCliPath, `
      import { readFile, rm } from 'node:fs/promises';
      const scopes = JSON.parse(await readFile(${JSON.stringify(paths.agentEnvHubScopesPath)}, 'utf8'));
      if (process.argv[2] !== '--sync' || scopes['lorder-worker'].agentIds.length || process.env.USERPROFILE !== ${JSON.stringify(paths.homeDir)}) {
        console.error('Unexpected Hub CLI input');
        process.exit(7);
      }
      await rm(${JSON.stringify(dirname(localSkill))}, { recursive: true });
    `);
    const env = { AGENT_ENV_HUB_CLI: agentEnvHubCliPath };
    const agy = makePreset('antigravity');
    expect((await activatePreset(agy, { ...options, hubScanUrl, env })).audit.ok).toBe(true);
    expect(JSON.parse(await readFile(paths.agentEnvHubScopesPath, 'utf8'))['lorder-worker']).toEqual({ mode: 'selected', agentIds: [] });
    await writeFile(agentEnvHubCliPath, 'console.error("sync fixture failed"); process.exit(7);');
    await expect(activatePreset(codex, { ...options, env })).rejects.toThrow(/code 7[^\n]*sync fixture failed/);
    expect(await loadConfigFile(paths.activeGlobalConfigPath)).toEqual(agy.config);
    expect(await loadConfigFile(paths.configPath)).toEqual(agy.config);
  });

  it('checks both configs against the preset and reports only safe paths for nested differences', async () => {
    const preset = makePreset('codex');
    delete preset.config.delegation.strategy;
    preset.config.workers.custom.env = { PRIVATE_KEY: 'original-secret' };
    await activatePreset(preset, options);
    const config = structuredClone(preset.config);
    config.delegation.strategy = 'strict';
    await writeFixture(paths.configPath, JSON.stringify(config));
    expect((await auditMachineState(preset, options)).ok).toBe(true);
    config.workers.custom.env.PRIVATE_KEY = 'changed-secret';
    config.workers.custom.argsTemplate.push('private-argument');
    config.review.enabled = !config.review.enabled;
    config.guardrails.serviceTier = 'priority';
    await writeFixture(paths.configPath, JSON.stringify(config));
    const sync = async (target: PresetRecord | null) =>
      (await auditMachineState(target, options)).checks.find(check => check.id === 'activeConfigSync');
    expect(await sync(null)).toMatchObject({ ok: false });
    await writeFixture(paths.activeGlobalConfigPath, JSON.stringify(config));
    const fields = expect.arrayContaining(['workers.custom.env', 'workers.custom.argsTemplate', 'review.enabled', 'guardrails.serviceTier']);
    expect(await sync(preset)).toMatchObject({ ok: false, actual: { differences: { global: fields, project: fields } } });
    expect(JSON.stringify(await auditMachineState(preset, options))).not.toMatch(/PRIVATE_KEY|secret|private-argument/);
  });

  it('uses manifest defaults, honors explicit switches and flags an enabled plugin without a manifest', async () => {
    const legacy = join(paths.geminiCodexCommanderPluginDir, 'plugin.json');
    await writeFixture(legacy, '{"disabled":true}');
    await writeFixture(join(paths.geminiLorderPluginDir, 'plugin.json'), '{}');
    expect((await auditMachineState(null, options)).observed.antigravityPlugins).toEqual({ 'codex-commander': false, lorder: true });
    await writeFixture(paths.geminiConfigPath, '{"plugins":{"codex-commander":{"enabled":true},"lorder":{"enabled":false}}}');
    expect((await auditMachineState(null, options)).observed.antigravityPlugins).toEqual({ 'codex-commander': true, lorder: false });
    await rm(legacy);
    expect((await auditMachineState(null, options)).checks.find(c => c.id === 'antigravityPlugins'))
      .toMatchObject({ ok: false, actual: { missingManifests: ['codex-commander'] } });
  });

  it('merges changes made during Hub sync and preserves unchanged Gemini bytes', async () => {
    const preset = makePreset('cursor');
    await activatePreset(preset, options);
    await expect(readFile(paths.geminiConfigPath)).rejects.toMatchObject({ code: 'ENOENT' });
    const original = '{"plugins":{"lorder":{"enabled":false}}}';
    await writeFixture(paths.geminiConfigPath, original);
    await activatePreset(preset, options);
    expect(await readFile(paths.geminiConfigPath, 'utf8')).toBe(original);
    await writeFixture(paths.agentEnvHubScopesPath, '{}');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      await writeFixture(paths.geminiConfigPath, '{"new":42,"plugins":{"other":{},"lorder":{"enabled":false,"channel":"stable"}}}');
      return new Response('{}');
    });
    expect((await activatePreset(makePreset('antigravity'), { ...options, hubScanUrl: 'http://fixture.invalid' })).audit.ok).toBe(true);
    expect(JSON.parse(await readFile(paths.geminiConfigPath, 'utf8'))).toEqual({
      new: 42, plugins: { other: {}, lorder: { enabled: true, channel: 'stable' } },
    });
  });

  it.each(['activeGlobalConfigPath', 'configPath'] as const)('reports model and delegation drift in %s', async (pathKey) => {
    const preset = makePreset('codex');
    expect((await activatePreset(preset, options)).audit.ok).toBe(true);
    const config = await loadConfigFile(paths[pathKey]);
    const changed = structuredClone(config);
    changed.delegation.strategy = config.delegation.strategy === 'adaptive' ? 'strict' : 'adaptive';
    await writeFixture(paths[pathKey], JSON.stringify(changed));
    expect((await auditMachineState(preset, options)).checks.find(c => c.id === 'activeConfigSync')?.ok).toBe(false);
    config.workers[config.defaultWorker].defaultModel = 'unexpected';
    await writeFixture(paths[pathKey], JSON.stringify(config));
    let audit = await auditMachineState(preset, options);
    expect(audit.ok).toBe(false);
    expect(audit.checks.find(({ id }) => id === 'activeConfigSync')?.ok).toBe(false);

    await writeFixture(paths[pathKey], JSON.stringify(applyDelegationPreset(preset.config, 'L3')));
    audit = await auditMachineState(preset, options);
    expect(audit.ok).toBe(false);
    expect(audit.checks.find(({ id }) => id === 'activeConfigSync')?.ok).toBe(false);
  });

  it('audits the actual filesystem for drift, including two-way delegation and wrong default workers', async () => {
    const codex = makePreset('codex');
    codex.activation.codexConfigModel = 'expected';
    await activatePreset(codex, options);
    await writeFixture(paths.geminiConfigPath, '{"plugins":{"codex-commander":{"enabled":true},"lorder":{"enabled":true}}}');
    await writeFixture(paths.geminiSkillsManifestPath, '{"entries":[{"path":"fixture","include_only":["lorder-worker"]}]}');
    await writeFixture(paths.codexConfigPath, 'model = "unexpected"\n');
    await writeFixture(paths.activeGlobalConfigPath, JSON.stringify(makePreset('antigravity').config));
    const audit = await auditMachineState(codex, options);
    expect(audit.ok).toBe(false);
    expect(audit.checks.map(({ id, ok }) => [id, ok])).toEqual([
      ['antigravityPlugins', false], ['codexConfig', false], ['codexAgentsMd', true],
      ['lorderWorkerSkill', false], ['activeConfigSync', false], ['antiRecursion', false],
    ]);
  });
});
