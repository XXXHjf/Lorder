import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8'));
const npmCli = process.env.npm_execpath;
assert(npmCli, 'Run this check with npm run test:package.');

const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 1 && args[0] === '--skip-build'),
  'Use npm run test:package -- --skip-build to check an existing build.');

// Node reports the physical cwd. macOS exposes its temp directory through /var -> /private/var.
const scratch = await mkdtemp(join(await realpath(tmpdir()), 'lorder package-'));
const installDir = join(scratch, 'install');
const workspace = join(scratch, 'workspace');
const uiWorkspace = join(scratch, 'empty workspace');
const home = join(scratch, 'home');
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([key]) => !/^(?:npm_config_|node_options$)/i.test(key)));
Object.assign(env, {
  HOME: home,
  USERPROFILE: home,
  APPDATA: join(home, 'appdata'),
  LOCALAPPDATA: join(home, 'localappdata'),
  CODEX_HOME: join(home, '.codex'),
  AGENT_ENV_HUB_CLI: join(home, 'no-agent-env-hub.js'),
  LORDER_HOME: join(home, '.lorder'),
  TMPDIR: scratch,
  TEMP: scratch,
  TMP: scratch,
  npm_config_userconfig: join(home, '.npmrc'),
  npm_config_globalconfig: join(scratch, 'global.npmrc'),
  npm_config_cache: join(scratch, 'npm-cache'),
  npm_config_engine_strict: 'true',
  npm_config_update_notifier: 'false',
});

const hostFiles = [
  'antigravity/plugin.json',
  'codex/AGENTS.md',
  'claude-code/CLAUDE.md',
  'cursor/.cursor/rules/lorder.mdc',
];

function node(args, cwd) {
  return execFileSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout: 180_000 });
}

function npm(args, cwd) {
  return node([npmCli, ...args], cwd);
}

async function checkUi(cli, assets) {
  const child = spawn(process.execPath, [cli, 'ui', '--port', '0'], {
    cwd: uiWorkspace, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = new Promise(resolve => child.once('close', resolve));
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  let timeout;
  try {
    const url = await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error(`UI did not start.\n${stdout}${stderr}`)), 15_000);
      child.once('error', reject);
      child.once('close', code => reject(new Error(`UI exited with code ${code}.\n${stdout}${stderr}`)));
      child.stdout.on('data', chunk => {
        stdout += chunk;
        const match = /^Lorder UI listening on (http:\/\/127\.0\.0\.1:\d+)\r?\n/m.exec(stdout);
        if (match) resolve(match[1]);
      });
    }).finally(() => clearTimeout(timeout));

    async function request(path, options) {
      const response = await fetch(new URL(path, url), { ...options, signal: AbortSignal.timeout(10_000) });
      assert.equal(response.status, 200, `${path} returned HTTP ${response.status}`);
      return response;
    }

    const page = await request('/');
    assert.match(page.headers.get('content-type'), /^text\/html/);
    const html = await page.text();
    assert.match(html, /<title>Lorder /);
    const entrypoints = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), match => match[1]);
    assert(entrypoints.some(path => path.endsWith('.js')), 'The UI is missing its entry script.');
    assert(entrypoints.some(path => path.endsWith('.css')), 'The UI is missing its stylesheet.');
    for (const path of entrypoints) assert(assets.includes(path), `${path} is missing from the tarball.`);
    for (const path of assets) {
      const asset = await request(path);
      assert.match(asset.headers.get('content-type'), path.endsWith('.js') ? /^application\/javascript/ : /^text\/css/);
      assert((await asset.arrayBuffer()).byteLength > 0, `${path} is empty.`);
    }

    const { config, configPath, exists } = await (await request('/api/config')).json();
    assert.equal(configPath, join(uiWorkspace, 'lorder.config.json'));
    assert.equal(exists, false, 'The consumer should be able to open the UI before running init.');
    const { files } = await (await request('/api/preview', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config),
    })).json();
    for (const path of hostFiles) assert(files.some(file => file.relativePath === path), `Preview omitted ${path}.`);
  } finally {
    child.kill('SIGKILL');
    await closed;
  }
}

try {
  await Promise.all([installDir, workspace, uiWorkspace, home].map(path => mkdir(path)));
  const packArgs = ['pack', '--json', '--foreground-scripts=false', '--pack-destination', scratch];
  if (args.includes('--skip-build')) packArgs.push('--ignore-scripts');
  const report = JSON.parse(npm(packArgs, projectRoot));
  const pack = Array.isArray(report) ? report[0] : report[manifest.name];
  assert(pack, 'npm did not report the package tarball.');
  assert.equal(pack.name, manifest.name);
  assert.equal(pack.version, manifest.version);

  const paths = pack.files.map(file => file.path);
  const required = [
    'package.json', 'LICENSE', 'README.md', 'README.zh-CN.md', 'lorder.config.example.json',
    'dist/cli.js', 'dist/index.js', 'dist/index.d.ts', 'dist/web/index.html',
  ];
  for (const path of required) assert(paths.includes(path), `${path} is missing from the tarball.`);
  const modules = /^dist\/(?:compiler|config|presets|runner|server)\/(?:[^/]+\/)*[^/]+\.(?:js|d\.ts)$/;
  const webAssets = /^dist\/web\/assets\/[^/]+\.(?:js|css)$/;
  for (const path of paths) {
    assert(required.includes(path) || modules.test(path) || webAssets.test(path), `Unexpected package file ${path}.`);
  }

  await writeFile(join(installDir, 'package.json'), '{"private":true}\n');
  npm(['install', '--ignore-scripts', '--no-audit', '--no-fund', join(scratch, pack.filename)], installDir);
  assert.equal(npm(['exec', '--offline', '--no', '--', manifest.name, '--version'], installDir).trim(), manifest.version);
  node(['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { compileConfig, createDefaultConfig } from '${manifest.name}';
    assert(compileConfig(createDefaultConfig()).length > 0);
  `], installDir);
  await writeFile(join(installDir, 'consumer.mts'), `
    import { compileConfig, createDefaultConfig, type CompiledFile } from '${manifest.name}';
    export const files: CompiledFile[] = compileConfig(createDefaultConfig());
  `);
  node([
    join(projectRoot, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict',
    '--module', 'nodenext', '--target', 'es2023', 'consumer.mts',
  ], installDir);

  const cli = join(installDir, 'node_modules', manifest.name, manifest.bin.lorder);
  assert.equal(node([cli, '-v'], workspace).trim(), manifest.version);
  node([cli, 'init'], workspace);
  const config = JSON.parse(await readFile(join(workspace, 'lorder.config.json'), 'utf8'));
  assert.equal(config.schemaVersion, 1);
  node([cli, 'compile', '--out', 'host files'], workspace);
  for (const path of hostFiles) {
    assert((await readFile(join(workspace, 'host files', path), 'utf8')).trim(), `${path} is empty.`);
  }

  const assets = paths.filter(path => webAssets.test(path)).map(path => path.slice('dist/web'.length));
  await checkUi(cli, assets);
  console.log(`Verified ${pack.filename} with Node ${process.version}: CLI, library and types, exports for four hosts, and console.`);
} finally {
  await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
}
