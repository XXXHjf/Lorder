import { createRequire } from 'node:module';
import { lstat, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { compileAntigravity } from '../compiler/antigravity.js';
import { compileConfig } from '../compiler/index.js';
import { isLorderWorkerSkill, renderRules, renderWorkerSkill } from '../compiler/shared.js';
import { loadConfigFile, resolveConfigPath } from '../config/io.js';
import type { LorderConfig } from '../config/schema.js';
import { processDiagnostics, spawnWithStdin } from '../runner/process.js';
import { DEFAULT_CODEX_WORKER_BLOCK, PresetRecordSchema, type PresetRecord } from './schema.js';
import { ActivationChanges, isAbsent, previousBytes } from './changes.js';
import { replaceActivePreset, resolveGlobalActiveConfigPath, setActivePresetId } from './store.js';
import { extractLegacyCodexWorkerBlock, extractMarkerBlock, readTopLevelTomlKeys, reconcileMarkerBlock, upsertTopLevelTomlKeys } from './text.js';

export interface MachinePaths {
  homeDir: string;
  lorderHome: string;
  lorderCliPath: string | null;
  configPath: string;
  activeGlobalConfigPath: string;
  outDir: string;
  geminiConfigPath: string;
  geminiSkillsManifestPath: string;
  geminiLorderPluginDir: string;
  geminiCodexCommanderPluginDir: string;
  codexConfigPath: string;
  codexAgentsPath: string;
  codexSkillsDir: string;
  agentEnvHubSkillsDir: string;
  agentEnvHubScopesPath: string;
  agentEnvHubCliPath: string | null;
  hubScanUrl: string | null;
}

export interface MachineOptions extends Partial<MachinePaths> {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  paths?: Partial<MachinePaths>;
}

const skillName = 'lorder-worker';
const codexCommanderPlugin = 'codex-commander';
const lorderPlugin = 'lorder';
const commanderPlugins = [codexCommanderPlugin, lorderPlugin] as const;
const require = createRequire(import.meta.url);
const npxCache = /(?:^|[\\/])_npx[\\/]/i;
const delegationHeading = /^# Lorder (?:delegation rules|委派规则)[ \t]*$/m;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

type GeminiConfig = Record<string, unknown> & { plugins?: Record<string, { enabled?: boolean; [key: string]: unknown }> };
type GeminiSkillsManifest = { include_only?: string[]; entries?: { include_only?: string[] }[] };
type MachineCheck = { id: string; label: string; ok: boolean; expected: unknown; actual: unknown };

export function resolveMachinePaths(options: MachineOptions = {}): MachinePaths {
  const { cwd = process.cwd(), env = process.env, paths, ...overrides } = options;
  const requested: Partial<MachinePaths> = {
    ...paths,
    ...Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined)),
  };
  const homeDir = resolve(requested.homeDir ?? (env.USERPROFILE || env.HOME || homedir()));
  const lorderHome = resolve(requested.lorderHome ?? (env.LORDER_HOME?.trim() || join(homeDir, '.lorder')));
  const geminiDir = join(homeDir, '.gemini', 'config');
  const codexDir = join(homeDir, '.codex');
  const hubDir = join(homeDir, '.agent-env-hub');
  const hubCli = requested.agentEnvHubCliPath === undefined ? env.AGENT_ENV_HUB_CLI?.trim() : requested.agentEnvHubCliPath;

  return {
    geminiConfigPath: join(geminiDir, 'config.json'),
    geminiSkillsManifestPath: join(geminiDir, 'skills.json'),
    geminiLorderPluginDir: join(geminiDir, 'plugins', lorderPlugin),
    geminiCodexCommanderPluginDir: join(geminiDir, 'plugins', codexCommanderPlugin),
    codexConfigPath: join(codexDir, 'config.toml'),
    codexAgentsPath: join(codexDir, 'AGENTS.md'),
    codexSkillsDir: join(codexDir, 'skills'),
    agentEnvHubSkillsDir: join(hubDir, 'skills'),
    agentEnvHubScopesPath: join(hubDir, 'skill-scopes.json'),
    hubScanUrl: env.AGENT_ENV_HUB_SCAN_URL?.trim() || null,
    ...requested,
    homeDir,
    lorderHome,
    lorderCliPath: requested.lorderCliPath ? resolve(cwd, requested.lorderCliPath) : null,
    activeGlobalConfigPath: resolve(cwd, requested.activeGlobalConfigPath ?? resolveGlobalActiveConfigPath({ LORDER_HOME: lorderHome })),
    agentEnvHubCliPath: hubCli ? resolve(cwd, hubCli) : null,
    configPath: resolveConfigPath(requested.configPath, cwd),
    outDir: resolve(cwd, requested.outDir ?? './dist/exports'),
  };
}

async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isAbsent(error)) return null;
    throw error;
  }
}

async function statOptional(path: string, inspect = stat) {
  try {
    return await inspect(path);
  } catch (error) {
    if (isAbsent(error)) return null;
    throw error;
  }
}

function parseMachineJson<T>(content: string, path: string): T {
  try {
    return JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`Invalid JSON in "${path}".`, { cause: error });
  }
}

function skillCommand(cliPath: string | null): string {
  if (cliPath !== null) return 'node ' + shellPath(cliPath);
  if (npxCache.test(import.meta.dirname) || npxCache.test(process.argv[1] ?? '')) {
    const { name, version } = require('../../package.json') as { name: string; version: string };
    return `npx ${name}@${version}`;
  }
  return 'lorder';
}

function shellPath(path: string): string {
  if (process.platform === 'win32') {
    return '"' + path.replace(/["`$]/g, '`$&') + '"';
  }
  return '"' + path.replace(/[\\"`$]/g, '\\$&') + '"';
}

function missingHubSync(paths: MachinePaths): Error {
  return new Error(`Cannot synchronize AgentEnv Hub skills for "${paths.agentEnvHubScopesPath}". Set AGENT_ENV_HUB_CLI to the Hub CLI entry point or AGENT_ENV_HUB_SCAN_URL to its scan endpoint.`);
}

async function syncHub(paths: MachinePaths, cwd: string, env: NodeJS.ProcessEnv): Promise<string> {
  if (paths.hubScanUrl !== null) {
    try {
      const response = await fetch(paths.hubScanUrl, { method: 'POST', signal: AbortSignal.timeout(1500) });
      await response.body?.cancel();
      if (response.ok) return 'Synced AgentEnv Hub skills over HTTP.';
      if (paths.agentEnvHubCliPath === null) throw new Error(`AgentEnv Hub skill scan returned HTTP ${response.status}.`);
    } catch (error) {
      if (!(error instanceof TypeError) && !(error instanceof DOMException && error.name === 'TimeoutError')) throw error;
      if (paths.agentEnvHubCliPath === null) throw new Error('Could not reach the configured AgentEnv Hub skill scan endpoint.', { cause: error });
    }
  }
  if (paths.agentEnvHubCliPath === null) throw missingHubSync(paths);
  const result = await spawnWithStdin({
    executable: process.execPath,
    args: [paths.agentEnvHubCliPath, '--sync'],
    cwd,
    env: { ...env, HOME: paths.homeDir, USERPROFILE: paths.homeDir },
  });
  if (result.exitCode !== 0) throw new Error(`AgentEnv Hub sync exited with code ${result.exitCode}. ${processDiagnostics(result)}`);
  return 'Synced AgentEnv Hub skills using --sync.';
}

export async function activatePreset(input: PresetRecord, { presetsPath, overwriteVersion, ...options }:
  MachineOptions & { presetsPath?: string; overwriteVersion?: string } = {}) {
  if (overwriteVersion !== undefined && !presetsPath) throw new Error('Overwriting requires a preset store.');
  const preset = PresetRecordSchema.parse(input);
  const changes = new ActivationChanges();
  let report;
  try {
    report = await applyPreset(preset, options, changes);
    if (report.audit.ok && presetsPath !== undefined) {
      if (overwriteVersion !== undefined) await replaceActivePreset(preset, presetsPath, overwriteVersion);
      else await setActivePresetId(preset.id, presetsPath);
    }
  } catch (error) {
    await changes.rollback(error);
    throw error;
  }
  if (!report.audit.ok) {
    const failures = report.audit.checks.filter(({ ok }) => !ok).map(({ id }) => id);
    await changes.rollback(`Machine audit failed: ${failures.join(', ')}`);
    report.actions.push('Rolled back the failed preset activation.');
  }
  return { ...report, rolledBack: !report.audit.ok };
}

async function readPluginManifest(dir: string) {
  const path = join(dir, 'plugin.json');
  const raw = await readOptional(path);
  return raw === null ? null : parseMachineJson<{ name?: string; disabled?: boolean }>(raw, path);
}

async function readPluginState(paths: MachinePaths) {
  const raw = await readOptional(paths.geminiConfigPath);
  const config = raw === null ? {} : parseMachineJson<GeminiConfig>(raw, paths.geminiConfigPath);
  if (!isRecord(config) || (config.plugins !== undefined && !isRecord(config.plugins))) {
    throw new Error(`Expected a plugin settings object in "${paths.geminiConfigPath}".`);
  }
  for (const name of commanderPlugins) {
    const settings = config.plugins?.[name];
    if (settings !== undefined && (!isRecord(settings) || (settings.enabled !== undefined && typeof settings.enabled !== 'boolean'))) {
      throw new Error(`Invalid settings for Antigravity plugin "${name}" in "${paths.geminiConfigPath}".`);
    }
  }

  const [legacy, lorder] = await Promise.all([
    config.plugins?.[codexCommanderPlugin]?.enabled === false ? null : readPluginManifest(paths.geminiCodexCommanderPluginDir),
    config.plugins?.[lorderPlugin]?.enabled === false ? null : readPluginManifest(paths.geminiLorderPluginDir),
  ]);
  const manifests = { [codexCommanderPlugin]: legacy, [lorderPlugin]: lorder };
  const enabled = (name: keyof typeof manifests) =>
    config.plugins?.[name]?.enabled ?? (manifests[name] !== null && manifests[name].disabled !== true);
  const plugins = { [codexCommanderPlugin]: enabled(codexCommanderPlugin), [lorderPlugin]: enabled(lorderPlugin) };
  const missingManifests = commanderPlugins.filter(name => plugins[name] && manifests[name] === null);
  return { config, plugins, missingManifests, lorderManifest: lorder };
}

function checkLegacyPlugin(plugins: Awaited<ReturnType<typeof readPluginState>>['plugins'], mode: PresetRecord['activation']['antigravityPlugin']) {
  if (mode !== 'legacy-codex-commander' && plugins[codexCommanderPlugin]) {
    throw new Error('The legacy Antigravity plugin "codex-commander" is enabled. Disable it in Antigravity before activating this preset.');
  }
}

async function writePluginSwitches(
  paths: MachinePaths,
  changes: ActivationChanges,
  mode: PresetRecord['activation']['antigravityPlugin'],
  allowCommander: boolean,
) {
  const { config, plugins, lorderManifest } = await readPluginState(paths);
  checkLegacyPlugin(plugins, mode);
  const settings = { ...config.plugins };
  let changed = false;
  const switches = mode === 'legacy-codex-commander' && allowCommander ? commanderPlugins : [lorderPlugin] as const;
  for (const name of switches) {
    const enabled = allowCommander && mode === (name === lorderPlugin ? 'lorder' : 'legacy-codex-commander');
    if (enabled ? settings[name]?.enabled === true : !plugins[name]) continue;
    if (name === lorderPlugin && !enabled && lorderManifest?.name !== undefined && lorderManifest.name !== lorderPlugin) {
      throw new Error('The Antigravity "lorder" plugin directory belongs to a different plugin. Resolve this conflict in Antigravity before activating the preset.');
    }
    settings[name] = { ...settings[name], enabled };
    changed = true;
  }
  if (changed) await changes.writeJson(paths.geminiConfigPath, { ...config, plugins: settings });
}

async function readRegularFile(path: string) {
  return (await previousBytes(path))?.toString('utf8') ?? null;
}

async function checkPluginExport(path: string, root: string, relativePath: string) {
  const pluginRoot = resolve(root);
  for (let dir = dirname(resolve(path)); ; dir = dirname(dir)) {
    const info = await statOptional(dir, lstat);
    if (info !== null && !info.isDirectory()) throw new Error(`Refusing to modify linked or non-directory plugin path "${dir}".`);
    if (dir === pluginRoot) break;
  }
  const existing = await readRegularFile(path);
  if (existing === null) return;
  const owned = relativePath === 'plugin.json'
    ? parseMachineJson<{ name?: string } | null>(existing, path)?.name === lorderPlugin
    : relativePath === 'rules/AGENTS.md' ? delegationHeading.test(existing.split('\n', 1)[0]) : isLorderWorkerSkill(existing);
  if (!owned) throw new Error(`Existing file "${path}" does not appear to be a Lorder plugin export.`);
}

async function applyPreset(preset: PresetRecord, options: MachineOptions, changes: ActivationChanges) {
  const { config, activation } = preset;
  const cwd = options.cwd ?? process.cwd();
  const paths = resolveMachinePaths({ ...options, outDir: options.outDir ?? options.paths?.outDir ?? config.export.outDir });
  const { antigravityPlugin, codexRole, codexConfigModel: model, codexConfigEffort: model_reasoning_effort } = activation;
  const command = skillCommand(paths.lorderCliPath);
  const invokePrefix = `${command} run --config ${shellPath(paths.activeGlobalConfigPath)}`;
  const workerSkill = `${renderWorkerSkill(config, { invokePrefix })}\n`;
  const localSkillDir = join(paths.codexSkillsDir, skillName);

  // Read inputs before publishing changes, including the legacy plugin's required manifest.
  const managedSkillDir = join(paths.agentEnvHubSkillsDir, skillName);
  const localSkill = join(localSkillDir, 'SKILL.md');
  const managedSkill = join(managedSkillDir, 'SKILL.md');
  const [agentsRaw, tomlRaw, scopesRaw, legacyPlugin, localDir, managedDir, pluginState] = await Promise.all([
    readOptional(paths.codexAgentsPath),
    model !== undefined || model_reasoning_effort !== undefined ? readOptional(paths.codexConfigPath) : null,
    readOptional(paths.agentEnvHubScopesPath),
    antigravityPlugin === 'legacy-codex-commander' ? statOptional(join(paths.geminiCodexCommanderPluginDir, 'plugin.json')) : null,
    statOptional(localSkillDir, lstat),
    statOptional(managedSkillDir, lstat),
    readPluginState(paths),
  ]);
  checkLegacyPlugin(pluginState.plugins, antigravityPlugin);
  if (antigravityPlugin === 'legacy-codex-commander' && !legacyPlugin?.isFile()) {
    throw new Error(`Legacy Antigravity plugin manifest not found at "${join(paths.geminiCodexCommanderPluginDir, 'plugin.json')}".`);
  }
  const scopes = scopesRaw === null ? null : parseMachineJson<Record<string, unknown>>(scopesRaw, paths.agentEnvHubScopesPath);
  if (scopesRaw !== null && !isRecord(scopes)) throw new Error(`Expected a skill scope map in "${paths.agentEnvHubScopesPath}".`);
  const hasScope = scopes !== null && Object.hasOwn(scopes, skillName);
  const registered = hasScope && managedDir?.isDirectory() === true;
  const useHub = scopes !== null && (codexRole === 'commander' || hasScope || managedDir !== null);
  if (localDir !== null && !localDir.isDirectory() && !(localDir.isSymbolicLink() && registered)) {
    throw new Error(`Cannot update linked or non-directory skill "${localSkillDir}" without its AgentEnv Hub registration.`);
  }
  if (managedDir !== null && (!managedDir.isDirectory() || !useHub)) throw missingHubSync(paths);
  if (localDir?.isSymbolicLink() && relative(await realpath(localSkillDir), await realpath(managedSkillDir)) !== '') {
    throw new Error(`Linked skill "${localSkillDir}" does not point to the registered AgentEnv Hub skill.`);
  }
  if (useHub && paths.hubScanUrl === null) {
    if (paths.agentEnvHubCliPath === null) throw missingHubSync(paths);
    if (!(await statOptional(paths.agentEnvHubCliPath))?.isFile()) {
      throw new Error(`AgentEnv Hub CLI not found at "${paths.agentEnvHubCliPath}". Check AGENT_ENV_HUB_CLI.`);
    }
  }
  const existingLocalSkill = localDir?.isDirectory() ? await readRegularFile(localSkill) : null;
  if (existingLocalSkill !== null && !isLorderWorkerSkill(existingLocalSkill)) {
    throw new Error(`Existing skill "${localSkill}" does not appear to be managed by Lorder.`);
  }
  if (useHub && !registered && existingLocalSkill !== null) {
    throw new Error(`Existing local skill "${localSkill}" must be moved or removed before registering it with AgentEnv Hub.`);
  }
  const existingManagedSkill = useHub ? await readRegularFile(managedSkill) : null;
  if (existingManagedSkill !== null && !isLorderWorkerSkill(existingManagedSkill)) {
    throw new Error(`Existing skill "${managedSkill}" does not appear to be managed by Lorder.`);
  }
  const pluginExports = antigravityPlugin === 'lorder' ? compileAntigravity(config) : [];
  for (const file of pluginExports) {
    const relativePath = file.relativePath.slice('antigravity/'.length);
    await checkPluginExport(join(paths.geminiLorderPluginDir, relativePath), paths.geminiLorderPluginDir, relativePath);
  }

  const skillReference = config.ruleLanguage === 'zh-CN'
    ? '需要派工时查阅 `lorder-worker`。'
    : 'Consult `lorder-worker` when delegating.';
  const block = {
    commander: `${renderRules(config)}\n\n${skillReference}`,
    worker: activation.codexWorkerBlock ?? DEFAULT_CODEX_WORKER_BLOCK,
    none: null,
  }[codexRole];
  const updatedAgents = reconcileMarkerBlock(agentsRaw ?? '', block);
  const actions: string[] = [];

  if (antigravityPlugin === 'disabled') await writePluginSwitches(paths, changes, 'disabled', false);
  if (codexRole !== 'commander' && updatedAgents !== (agentsRaw ?? '')) await changes.writeText(paths.codexAgentsPath, updatedAgents);

  if (model !== undefined || model_reasoning_effort !== undefined) {
    await changes.writeText(paths.codexConfigPath, upsertTopLevelTomlKeys(tomlRaw ?? '', { model, model_reasoning_effort }));
    actions.push('Updated Codex model settings.');
  }
  if (useHub) {
    const sync = () => syncHub(paths, cwd, options.env ?? process.env);
    let syncStarted = false;
    if (registered) {
      changes.onRollback(async () => { if (syncStarted) await sync(); });
    }
    await changes.writeText(managedSkill, workerSkill);
    await changes.writeJson(paths.agentEnvHubScopesPath, {
      ...scopes,
      [skillName]: { mode: 'selected', agentIds: codexRole === 'commander' ? ['codex'] : [] },
    });
    if (!registered) {
      // Hub only reconciles registered skills. Unmount a new skill before undoing its registration.
      changes.onRollback(async () => {
        const unmounted = { ...scopes, [skillName]: { mode: 'selected', agentIds: [] } };
        await writeFile(paths.agentEnvHubScopesPath, JSON.stringify(unmounted));
        await sync();
      });
    }
    syncStarted = true;
    actions.push(await sync());
    if (codexRole === 'commander' && await readOptional(localSkill) !== workerSkill) {
      throw new Error('AgentEnv Hub did not mount the generated Lorder worker skill for Codex.');
    }
  } else if (codexRole === 'commander') {
    await changes.writeText(localSkill, workerSkill);
    actions.push(`Installed the local Codex ${skillName} skill.`);
  } else if (existingLocalSkill !== null) {
    await changes.removeLocalSkill(localSkill);
    actions.push(`Removed the local Codex ${skillName} skill.`);
  }
  if (codexRole === 'commander' || antigravityPlugin === 'lorder') {
    if (command === 'lorder') actions.push('Make the lorder CLI available on the commander host PATH to use the installed worker skill.');
    if (command.startsWith('npx ')) actions.push(`The installed worker skill uses "${command}". npm may ask to install this version on first use.`);
  }

  for (const file of compileConfig(config)) {
    await changes.writeText(join(paths.outDir, file.relativePath), file.content);
  }
  await changes.saveConfig(paths.configPath, config);
  if (paths.activeGlobalConfigPath !== paths.configPath) await changes.saveConfig(paths.activeGlobalConfigPath, config);
  actions.push('Saved the active config and compiled host exports.');

  if (codexRole === 'commander' && updatedAgents !== agentsRaw) await changes.writeText(paths.codexAgentsPath, updatedAgents);
  actions.push(`Applied the Codex role ${codexRole}.`);

  for (const file of pluginExports) {
    const relativePath = file.relativePath.slice('antigravity/'.length);
    const content = relativePath === `skills/${skillName}/SKILL.md` ? workerSkill : file.content;
    await changes.writeText(join(paths.geminiLorderPluginDir, relativePath), content);
  }
  if (antigravityPlugin !== 'disabled') {
    const codexCanDelegate = delegationHeading.test(updatedAgents) || (await statOptional(localSkill))?.isFile();
    if (codexCanDelegate) {
      actions.push('Did not enable an Antigravity commander plugin because Codex can still delegate.');
    } else {
      actions.push(`Applied the Antigravity plugin mode ${antigravityPlugin}.`);
    }
    await writePluginSwitches(paths, changes, antigravityPlugin, !codexCanDelegate);
  } else {
    actions.push('Disabled Antigravity commander plugins.');
  }

  return { presetId: preset.id, actions, audit: await auditMachineState(preset, { ...options, paths }) };
}

function activeConfigSettings(config: LorderConfig | null) {
  if (!config) return null;
  const { defaultWorker, workers, delegation } = config;
  return { defaultWorker, defaultModel: workers[defaultWorker].defaultModel, delegationLevel: delegation.level, strategy: delegation.strategy ?? 'strict' };
}

function configDifferences(expected: LorderConfig, actual: LorderConfig) {
  const differences: string[] = [];
  function compare(left: unknown, right: unknown, path: string) {
    if (path === 'delegation.strategy') {
      if ((left ?? 'strict') !== (right ?? 'strict')) differences.push(path);
    } else if (path !== 'workers.custom.env' && left && right && typeof left === 'object' && typeof right === 'object' && !Array.isArray(left)) {
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
        compare(Reflect.get(left, key), Reflect.get(right, key), path ? `${path}.${key}` : key);
      }
    } else if (!isDeepStrictEqual(left, right)) {
      differences.push(path);
    }
  }
  compare(expected, actual, '');
  return differences;
}

async function readActiveConfig(path: string) {
  try {
    return await loadConfigFile(path);
  } catch (error) {
    if (error instanceof Error && error.cause && isAbsent(error.cause)) return null;
    throw error;
  }
}

const normalizeLines = (text: string) => text.replace(/\r\n/g, '\n');

export async function auditMachineState(expectedPreset: PresetRecord | null = null, options: MachineOptions = {}) {
  const paths = resolveMachinePaths(options);
  const [{ plugins: antigravityPlugins, missingManifests }, toml, agentsMd, manifestRaw, skillFile, globalConfig, projectConfig] = await Promise.all([
    readPluginState(paths),
    readOptional(paths.codexConfigPath),
    readOptional(paths.codexAgentsPath),
    readOptional(paths.geminiSkillsManifestPath),
    statOptional(join(paths.codexSkillsDir, skillName, 'SKILL.md')),
    readActiveConfig(paths.activeGlobalConfigPath),
    readActiveConfig(paths.configPath),
  ]);
  const manifest = manifestRaw === null ? {} : parseMachineJson<GeminiSkillsManifest>(manifestRaw, paths.geminiSkillsManifestPath);
  const activation = expectedPreset?.activation;
  const commander = expectedPreset?.commander.host;
  const dualPlugins = antigravityPlugins[codexCommanderPlugin] && antigravityPlugins.lorder;
  const anyCommanderPlugin = antigravityPlugins[codexCommanderPlugin] || antigravityPlugins.lorder;
  const codexConfig = readTopLevelTomlKeys(toml ?? '');
  const agents = agentsMd ?? '';
  const marker = extractMarkerBlock(agents);
  const codexAgentsMd = {
    hasMarker: /<!-- LORDER:(?:START|END) -->/.test(agents),
    hasDelegationRules: delegationHeading.test(agents),
    hasWorkerBoundary: marker !== null && normalizeLines(marker) === normalizeLines(activation?.codexWorkerBlock ?? DEFAULT_CODEX_WORKER_BLOCK),
    hasLegacyWorkerBoundary: marker === null && extractLegacyCodexWorkerBlock(agents) !== null,
  };
  const lorderWorkerSkill = {
    codex: skillFile?.isFile() ?? false,
    antigravityManifest: [manifest, ...(manifest.entries ?? [])].some(({ include_only }) => include_only?.includes(skillName)),
  };
  const expectedConfig = expectedPreset?.config ?? null;
  const baseline = expectedConfig ?? globalConfig;
  const differences = {
    global: expectedConfig && globalConfig ? configDifferences(expectedConfig, globalConfig) : [],
    project: baseline && projectConfig ? configDifferences(baseline, projectConfig) : [],
  };
  const activeConfigMatches = (!expectedConfig || globalConfig !== null)
    && differences.global.length === 0 && differences.project.length === 0;
  const globalWorker = globalConfig?.defaultWorker ?? null;
  const projectWorker = projectConfig?.defaultWorker ?? null;
  const codexDelegates = codexAgentsMd.hasDelegationRules || lorderWorkerSkill.codex;
  const antigravityDelegates = anyCommanderPlugin || lorderWorkerSkill.antigravityManifest;
  const antiRecursion = !dualPlugins && !(antigravityDelegates && codexDelegates)
    && (!expectedConfig || commander !== expectedConfig.defaultWorker)
    && (commander !== 'codex' || !antigravityDelegates)
    && (commander !== 'antigravity' || !codexDelegates)
    && (!antigravityDelegates || (globalWorker !== 'antigravity' && projectWorker !== 'antigravity'))
    && (!codexDelegates || (globalWorker !== 'codex' && projectWorker !== 'codex'));

  const checks: MachineCheck[] = [
    {
      id: 'antigravityPlugins', label: 'Antigravity plugin enablement',
      ok: missingManifests.length === 0 && !dualPlugins && (!activation || (antigravityPlugins[codexCommanderPlugin] === (activation.antigravityPlugin === 'legacy-codex-commander')
        && antigravityPlugins.lorder === (activation.antigravityPlugin === 'lorder'))),
      expected: activation?.antigravityPlugin ?? 'At most one enabled plugin', actual: { ...antigravityPlugins, missingManifests },
    },
    {
      id: 'codexConfig', label: 'Codex top-level model settings',
      ok: (activation?.codexConfigModel === undefined || codexConfig.model === activation.codexConfigModel)
        && (activation?.codexConfigEffort === undefined || codexConfig.model_reasoning_effort === activation.codexConfigEffort),
      expected: { model: activation?.codexConfigModel, model_reasoning_effort: activation?.codexConfigEffort }, actual: codexConfig,
    },
    {
      id: 'codexAgentsMd', label: 'Codex AGENTS.md role',
      ok: !activation || ({
        commander: marker !== null && delegationHeading.test(marker),
        worker: codexAgentsMd.hasWorkerBoundary && !codexAgentsMd.hasDelegationRules,
        none: !codexAgentsMd.hasMarker && !codexAgentsMd.hasLegacyWorkerBoundary,
      })[activation.codexRole],
      expected: activation?.codexRole ?? null, actual: codexAgentsMd,
    },
    {
      id: 'lorderWorkerSkill', label: 'Lorder worker skill visibility',
      ok: !activation || (lorderWorkerSkill.codex === (activation.codexRole === 'commander')
        && (activation.antigravityPlugin === 'lorder' || !lorderWorkerSkill.antigravityManifest)),
      expected: activation ? { codex: activation.codexRole === 'commander', antigravityManifest: activation.antigravityPlugin === 'lorder' ? 'optional' : false } : null,
      actual: lorderWorkerSkill,
    },
    {
      id: 'activeConfigSync', label: 'Active Lorder configuration sync', ok: activeConfigMatches,
      expected: activeConfigSettings(expectedConfig),
      actual: { global: activeConfigSettings(globalConfig), project: activeConfigSettings(projectConfig), differences },
    },
    {
      id: 'antiRecursion', label: 'Commander and worker recursion', ok: antiRecursion,
      expected: 'No self-delegation or two-way delegation', actual: { commander: commander ?? null, codexDelegates, antigravityDelegates, globalWorker, projectWorker },
    },
  ];
  const observed = { antigravityPlugins, codexConfig, codexAgentsMd, lorderWorkerSkill, globalWorker, projectWorker };
  return { ok: checks.every(({ ok }) => ok), checkedAt: new Date().toISOString(), activePresetId: expectedPreset?.id ?? null, checks, observed };
}

export type MachineAuditReport = Awaited<ReturnType<typeof auditMachineState>>;
