import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultConfig, applyDelegationPreset } from '../src/config/presets.js';
import { type PresetRecord } from '../src/presets/index.js';
import { startUiServer, type UiServerHandle } from '../src/server/index.js';

describe('lorder ui HTTP server', () => {
  const handles: UiServerHandle[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(handles.splice(0).map((handle) => handle.close()));
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function createTestServer() {
    const dir = await mkdtemp(join(tmpdir(), 'lorder-server-test-'));
    tempDirs.push(dir);
    const webDistDir = join(dir, 'dist-web');
    await mkdir(join(webDistDir, 'assets'), { recursive: true });
    await writeFile(
      join(webDistDir, 'index.html'),
      '<!doctype html><html><head><link rel="stylesheet" href="/assets/app.css"></head><body><script src="/assets/app.js"></script></body></html>',
      'utf8',
    );
    await writeFile(join(webDistDir, 'assets', 'app.js'), 'console.log("lorder-ui");', 'utf8');
    await writeFile(join(webDistDir, 'assets', 'app.css'), 'body { margin: 0; }', 'utf8');

    const configPath = join(dir, 'lorder.config.json');
    const outDir = join(dir, 'exports');
    const handle = await startUiServer({
      host: '127.0.0.1',
      port: 0,
      cwd: dir,
      configPath,
      outDir,
      webDistDir,
      presetsPath: 'test-presets.json',
      env: { PATH: '', HOME: join(dir, 'home'), USERPROFILE: join(dir, 'home') },
      machinePaths: { homeDir: join(dir, 'home'), lorderHome: join(dir, 'lorder home') },
      hubScanUrl: null,
    });
    handles.push(handle);
    return { dir, configPath, outDir, handle };
  }

  it('serves static assets, reads/writes config, compiles exports, and runs doctor', async () => {
    const { configPath, outDir, handle } = await createTestServer();

    const htmlRes = await fetch(`${handle.url}/`);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('content-type')).toContain('text/html');
    expect(await htmlRes.text()).toContain('/assets/app.js');

    const jsRes = await fetch(`${handle.url}/assets/app.js`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('javascript');

    const cssRes = await fetch(`${handle.url}/assets/app.css`);
    expect(cssRes.status).toBe(200);

    const missingAssetRes = await fetch(`${handle.url}/assets/missing.js`);
    expect(missingAssetRes.status).toBe(404);

    const traversalRes = await fetch(`${handle.url}/..%2Florder.config.json`);
    expect(traversalRes.status).toBe(403);

    const initialConfigRes = await fetch(`${handle.url}/api/config`);
    expect(initialConfigRes.status).toBe(200);
    const initialBody = (await initialConfigRes.json()) as {
      exists: boolean;
      config: ReturnType<typeof createDefaultConfig>;
    };
    expect(initialBody.exists).toBe(false);
    expect(initialBody.config.delegation.level).toBe('L2');

    const updated = applyDelegationPreset(createDefaultConfig({ ruleLanguage: 'zh-CN' }), 'L3');
    updated.workers.codex.defaultModel = 'my-custom-codex-model';

    const putRes = await fetch(`${handle.url}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated),
    });
    expect(putRes.status).toBe(200);

    const previewRes = await fetch(`${handle.url}/api/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated),
    });
    expect(previewRes.status).toBe(200);
    const previewJson = (await previewRes.json()) as { files: Array<{ relativePath: string; content: string }> };
    expect(previewJson.files).toHaveLength(8);

    const compileRes = await fetch(`${handle.url}/api/compile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated),
    });
    expect(compileRes.status).toBe(200);
    const compileJson = (await compileRes.json()) as { files: Array<{ relativePath: string }> };
    expect(compileJson.files).toHaveLength(8);

    const exportedAgents = await readFile(join(outDir, 'antigravity', 'rules', 'AGENTS.md'), 'utf8');
    expect(exportedAgents).toContain('my-custom-codex-model');

    const persistedConfigRes = await fetch(`${handle.url}/api/config`);
    const persistedJson = (await persistedConfigRes.json()) as {
      exists: boolean;
      config: ReturnType<typeof createDefaultConfig>;
    };
    expect(persistedJson.exists).toBe(true);
    expect(persistedJson.config.delegation.level).toBe('L3');
    expect(persistedJson.config.workers.codex.defaultModel).toBe('my-custom-codex-model');

    const diskBeforeBadPut = await readFile(configPath, 'utf8');

    const badPutRes = await fetch(`${handle.url}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schemaVersion: 999, badKey: true }),
    });
    expect(badPutRes.status).toBe(400);
    const badPutJson = (await badPutRes.json()) as { error: string; issues: unknown[] };
    expect(badPutJson.issues.length).toBeGreaterThan(0);

    const diskAfterBadPut = await readFile(configPath, 'utf8');
    expect(diskAfterBadPut).toBe(diskBeforeBadPut);

    const doctorRes = await fetch(`${handle.url}/api/doctor`);
    expect(doctorRes.status).toBe(200);
    const doctorJson = (await doctorRes.json()) as { node: { available: boolean }; workers: Record<string, unknown> };
    expect(doctorJson.node.available).toBe(true);
    expect(doctorJson.workers).toHaveProperty('codex');
    expect(doctorJson.workers).toHaveProperty('claude-code');
    expect(doctorJson.workers).toHaveProperty('antigravity');
  });

  it('keeps the console on loopback and rejects cross-site reads', async () => {
    await expect(startUiServer({ host: '0.0.0.0', port: 0 })).rejects.toThrow('loopback');
    const { handle } = await createTestServer();
    const res = await fetch(handle.url + '/api/config', { headers: { 'Sec-Fetch-Site': 'cross-site' } });
    expect(res.status).toBe(403);
  });

  it('does not launch executables selected by a project file on console load', async () => {
    const { configPath, handle } = await createTestServer();
    const config = createDefaultConfig();
    config.workers.codex.binaryPath = process.execPath;
    await writeFile(configPath, JSON.stringify(config), 'utf8');
    const res = await fetch(handle.url + '/api/doctor');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      workers: { codex: { source: 'configured', version: null, available: true } },
    });
  });

  it.each([
    ['GET', '/api/config'],
    ['POST', '/api/presets'],
    ['PUT', '/api/config'],
    ['DELETE', '/api/presets/agy'],
  ])('rejects a cross-origin %s to %s', async (method, path) => {
    const { handle } = await createTestServer();
    const res = await fetch(`${handle.url}${path}`, { method, headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
  });

  it('stores and switches presets with live audits and rejects invalid mutations', async () => {
    const { dir, handle } = await createTestServer();
    const api = `${handle.url}/api/presets`;
    const post = (path: string, body?: unknown) => fetch(`${api}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: handle.url }, body: JSON.stringify(body),
    });
    const remove = (id: string) => fetch(`${api}/${id}`, { method: 'DELETE' });
    expect(await (await fetch(api)).json()).toMatchObject({
      activePresetId: null, presets: [], presetsPath: join(dir, 'test-presets.json'), audit: { activePresetId: null },
    });

    const agy: PresetRecord = {
      id: 'agy', name: 'Antigravity first', description: '', updatedAt: new Date().toISOString(),
      commander: { host: 'antigravity', model: 'example-high', effort: 'high' },
      activation: { antigravityPlugin: 'lorder', codexRole: 'worker' }, config: createDefaultConfig(),
    };
    const codex: PresetRecord = {
      ...agy, id: 'codex', name: 'Codex first', commander: { host: 'codex', model: 'example-standard', effort: 'high' },
      activation: { antigravityPlugin: 'disabled', codexRole: 'commander', codexConfigModel: 'example-standard' },
      config: { ...createDefaultConfig(), defaultWorker: 'antigravity' },
    };
    expect((await post('', { ...agy, activation: { ...agy.activation, codexRole: 'commander' } })).status).toBe(400);
    expect((await post('/missing/activate')).status).toBe(404);
    expect((await Promise.all([post('', agy), post('', codex)])).map((res) => res.status)).toEqual([200, 200]);
    expect((await (await fetch(api)).json()).presets).toHaveLength(2);
    expect(await (await post('/codex/activate')).json()).toMatchObject({
      activePresetId: 'codex', report: { presetId: 'codex' }, audit: { ok: true, checks: expect.any(Array) },
      config: { defaultWorker: 'antigravity' },
    });
    expect((await post('', codex)).status).toBe(409);
    expect((await post('/agy/overwrite', { config: agy.config })).status).toBe(409);
    expect((await post('/codex/overwrite', { config: {} })).status).toBe(400);
    const draft = structuredClone(codex.config);
    draft.workers['claude-code'].enabled = !draft.workers['claude-code'].enabled;
    await writeFile(join(dir, 'lorder.config.json'), JSON.stringify(draft));
    expect((await (await fetch(api)).json()).audit.ok).toBe(false);
    const updated = await (await post('/codex/overwrite', { config: draft, updatedAt: codex.updatedAt })).json();
    expect((await post('/codex/overwrite', { config: codex.config, updatedAt: codex.updatedAt })).status).toBe(409);
    expect(updated).toMatchObject({ audit: { ok: true }, store: { activePresetId: 'codex',
      presets: [agy, { ...codex, config: draft, updatedAt: expect.any(String) }] } });
    const manifest = join(dir, 'home', '.gemini', 'config', 'skills.json');
    await mkdir(join(dir, 'home', '.gemini', 'config'), { recursive: true });
    await writeFile(manifest, '{"include_only":["lorder-worker"]}');
    const rollback = await post('/codex/overwrite', { config: codex.config, updatedAt: updated.store.presets[1].updatedAt });
    expect(rollback.status).toBe(409);
    expect(await rollback.json()).toMatchObject({ report: { rolledBack: true } });
    expect((await (await fetch(api)).json()).presets).toEqual(updated.store.presets);
    expect(JSON.parse(await readFile(join(dir, 'lorder home', 'active.config.json'), 'utf8'))).toEqual(draft);
    await rm(manifest);
    expect((await remove('codex')).status).toBe(409);
    expect(await (await post('/agy/activate')).json()).toMatchObject({ activePresetId: 'agy', audit: { ok: true } });
    expect(await (await remove('codex')).json()).toMatchObject({ deleted: true, store: { activePresetId: 'agy', presets: [agy] } });

    const gemini = join(dir, 'home', '.gemini', 'config', 'config.json');
    await mkdir(join(dir, 'home', '.gemini', 'config', 'plugins', 'codex-commander'), { recursive: true });
    await writeFile(join(dir, 'home', '.gemini', 'config', 'plugins', 'codex-commander', 'plugin.json'), '{}');
    await writeFile(gemini, JSON.stringify({ plugins: { 'codex-commander': { enabled: true }, lorder: { enabled: true } } }));
    const audit = await (await fetch(`${api}/audit`)).json();
    expect(audit).toMatchObject({ activePresetId: 'agy', ok: false });
    expect(audit.checks.filter(({ ok }: { ok: boolean }) => !ok).map(({ id }: { id: string }) => id))
      .toEqual(['antigravityPlugins', 'antiRecursion']);
  });
});
