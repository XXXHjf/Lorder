import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultConfig, applyDelegationPreset } from '../src/config/presets.js';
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
    expect(previewJson.files).toHaveLength(6);

    const compileRes = await fetch(`${handle.url}/api/compile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated),
    });
    expect(compileRes.status).toBe(200);
    const compileJson = (await compileRes.json()) as { files: Array<{ relativePath: string }> };
    expect(compileJson.files).toHaveLength(6);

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
  });
});
