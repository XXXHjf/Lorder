import { existsSync } from 'node:fs';
import { lstat, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { compileAntigravity } from '../compiler/antigravity.js';
import { compileConfig } from '../compiler/index.js';
import { renderRules, renderWorkerSkill } from '../compiler/shared.js';
import { loadConfigFile, resolveConfigPath } from '../config/io.js';
import type { LorderConfig } from '../config/schema.js';
import { processDiagnostics, spawnWithStdin } from '../runner/process.js';
import { DEFAULT_CODEX_WORKER_BLOCK, PresetRecordSchema, type PresetRecord } from './schema.js';
import { ActivationChanges, isAbsent } from './changes.js';
import { replaceActivePreset, resolveGlobalActiveConfigPath, setActivePresetId } from './store.js';
import { extractLegacyCodexWorkerBlock, extractMarkerBlock, readTopLevelTomlKeys, reconcileMarkerBlock, upsertTopLevelTomlKeys } from './text.js';

export interface MachinePaths {
  homeDir: string;
  lorderHome: string;
  lorderCliPath: string;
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
  agentEnvHubCliPath: string;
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
const delegationHeading = /^# Lorder (?:delegation rules|委派规则)[ \t]*$/m;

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
  const projectSiblingCli = resolve(cwd, '../agent-env-hub/dist/server/cli.js');
  const hubCli = env.AGENT_ENV_HUB_CLI?.trim() || (existsSync(projectSiblingCli)
    ? projectSiblingCli
    : resolve(import.meta.dirname, '../../../agent-env-hub/dist/server/cli.js'));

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
    hubScanUrl: 'http://127.0.0.1:3847/api/scan',
    ...requested,
    homeDir,
    lorderHome,
    lorderCliPath: resolve(cwd, requested.lorderCliPath ?? resolve(import.meta.dirname, '../cli.js')),
    activeGlobalConfigPath: resolve(cwd, requested.activeGlobalConfigPath ?? resolveGlobalActiveConfigPath({ LORDER_HOME: lorderHome })),
    agentEnvHubCliPath: resolve(cwd, requested.agentEnvHubCliPath ?? hubCli),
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

async function syncHub(paths: MachinePaths, cwd: string, env: NodeJS.ProcessEnv): Promise<string> {
  if (paths.hubScanUrl !== null) {
    try {
      const response = await fetch(paths.hubScanUrl, { method: 'POST', signal: AbortSignal.timeout(1500) });
      await response.body?.cancel();
      if (response.ok) return 'Synced AgentEnv Hub skills over HTTP.';
    } catch (error) {
      if (!(error instanceof TypeError) && !(error instanceof DOMException && error.name === 'TimeoutError')) throw error;
    }
  }
  const result = await spawnWithStdin({
    executable: process.execPath,
    args: [resolve(paths.agentEnvHubCliPath), '--sync'],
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
  return raw === null ? null : parseMachineJson<{ disabled?: boolean }>(raw, path);
}

async function readPluginState(paths: MachinePaths) {
  const [legacy, lorder] = await Promise.all([
    readPluginManifest(paths.geminiCodexCommanderPluginDir),
    readPluginManifest(paths.geminiLorderPluginDir),
  ]);
  const raw = await readOptional(paths.geminiConfigPath);
  const config: GeminiConfig = raw === null ? {} : parseMachineJson(raw, paths.geminiConfigPath);
  const manifests = { [codexCommanderPlugin]: legacy, [lorderPlugin]: lorder };
  const enabled = (name: keyof typeof manifests) =>
    config.plugins?.[name]?.enabled ?? (manifests[name] !== null && manifests[name].disabled !== true);
  const plugins = { [codexCommanderPlugin]: enabled(codexCommanderPlugin), [lorderPlugin]: enabled(lorderPlugin) };
  const missingManifests = commanderPlugins.filter(name => plugins[name] && manifests[name] === null);
  return { config, plugins, missingManifests };
}

async function writePluginSwitches(paths: MachinePaths, changes: ActivationChanges, mode: PresetRecord['activation']['antigravityPlugin']) {
  const { config, plugins } = await readPluginState(paths);
  const settings = { ...config.plugins };
  let changed = false;
  for (const name of commanderPlugins) {
    const enabled = mode === (name === lorderPlugin ? 'lorder' : 'legacy-codex-commander');
    if (enabled ? settings[name]?.enabled === true : !plugins[name]) continue;
    settings[name] = { ...settings[name], enabled };
    changed = true;
  }
  if (changed) await changes.writeJson(paths.geminiConfigPath, { ...config, plugins: settings });
}

async function applyPreset(preset: PresetRecord, options: MachineOptions, changes: ActivationChanges) {
  const { config, activation } = preset;
  const cwd = options.cwd ?? process.cwd();
  const paths = resolveMachinePaths({ ...options, outDir: options.outDir ?? options.paths?.outDir ?? config.export.outDir });
  const { antigravityPlugin, codexRole, codexConfigModel: model, codexConfigEffort: model_reasoning_effort } = activation;
  const invokePrefix = `node "${paths.lorderCliPath}" run --config "${paths.activeGlobalConfigPath}"`;
  const workerSkill = `${renderWorkerSkill(config, { invokePrefix })}\n`;
  const localSkillDir = join(paths.codexSkillsDir, skillName);

  // Read inputs before publishing changes, including the legacy plugin's required manifest.
  const [agentsRaw, tomlRaw, scopesRaw, legacyPlugin] = await Promise.all([
    readOptional(paths.codexAgentsPath),
    model !== undefined || model_reasoning_effort !== undefined ? readOptional(paths.codexConfigPath) : null,
    readOptional(paths.agentEnvHubScopesPath),
    antigravityPlugin === 'legacy-codex-commander' ? statOptional(join(paths.geminiCodexCommanderPluginDir, 'plugin.json')) : null,
  ]);
  if (antigravityPlugin === 'legacy-codex-commander' && !legacyPlugin?.isFile()) {
    throw new Error(`Legacy Antigravity plugin manifest not found at "${join(paths.geminiCodexCommanderPluginDir, 'plugin.json')}".`);
  }
  const scopes = scopesRaw === null ? null : parseMachineJson<Record<string, unknown>>(scopesRaw, paths.agentEnvHubScopesPath);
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

  if (antigravityPlugin === 'disabled') await writePluginSwitches(paths, changes, 'disabled');
  if (codexRole !== 'commander' && updatedAgents !== (agentsRaw ?? '')) await changes.writeText(paths.codexAgentsPath, updatedAgents);

  if (model !== undefined || model_reasoning_effort !== undefined) {
    await changes.writeText(paths.codexConfigPath, upsertTopLevelTomlKeys(tomlRaw ?? '', { model, model_reasoning_effort }));
    actions.push('Updated Codex model settings.');
  }
  if (scopes) {
    const sync = () => syncHub(paths, cwd, options.env ?? process.env);
    const managedSkillDir = join(paths.agentEnvHubSkillsDir, skillName);
    const registered = scopes[skillName] && (await statOptional(managedSkillDir))?.isDirectory();
    let syncStarted = false;
    if (registered) {
      changes.onRollback(async () => { if (syncStarted) await sync(); });
    }
    await changes.writeText(join(managedSkillDir, 'SKILL.md'), workerSkill);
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
  } else {
    if ((await statOptional(localSkillDir, lstat))?.isSymbolicLink()) {
      throw new Error(`Cannot update linked skill "${localSkillDir}" without AgentEnv Hub scopes.`);
    }
    const localSkill = join(localSkillDir, 'SKILL.md');
    if (codexRole === 'commander') await changes.writeText(localSkill, workerSkill);
    else await changes.removeLocalSkill(localSkill);
    actions.push(`Applied the local Codex ${skillName} skill scope.`);
  }

  for (const file of compileConfig(config)) {
    await changes.writeText(join(paths.outDir, file.relativePath), file.content);
  }
  await changes.saveConfig(paths.configPath, config);
  if (paths.activeGlobalConfigPath !== paths.configPath) await changes.saveConfig(paths.activeGlobalConfigPath, config);
  actions.push('Saved the active config and compiled host exports.');

  if (codexRole === 'commander' && updatedAgents !== agentsRaw) await changes.writeText(paths.codexAgentsPath, updatedAgents);
  actions.push(`Applied the Codex role ${codexRole}.`);

  if (antigravityPlugin === 'lorder') {
    for (const file of compileAntigravity(config)) {
      const relativePath = file.relativePath.slice('antigravity/'.length);
      const content = relativePath === `skills/${skillName}/SKILL.md` ? workerSkill : file.content;
      await changes.writeText(join(paths.geminiLorderPluginDir, relativePath), content);
    }
  }
  if (antigravityPlugin !== 'disabled') {
    const codexCanDelegate = delegationHeading.test(updatedAgents) || (await statOptional(localSkillDir))?.isDirectory();
    if (codexCanDelegate) {
      actions.push('Kept Antigravity commander plugins disabled because Codex can still delegate.');
    } else {
      actions.push(`Applied the Antigravity plugin mode ${antigravityPlugin}.`);
    }
    await writePluginSwitches(paths, changes, codexCanDelegate ? 'disabled' : antigravityPlugin);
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
  const [{ plugins: antigravityPlugins, missingManifests }, toml, agentsMd, manifestRaw, skillDir, globalConfig, projectConfig] = await Promise.all([
    readPluginState(paths),
    readOptional(paths.codexConfigPath),
    readOptional(paths.codexAgentsPath),
    readOptional(paths.geminiSkillsManifestPath),
    statOptional(join(paths.codexSkillsDir, skillName)),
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
    codex: skillDir?.isDirectory() ?? false,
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
