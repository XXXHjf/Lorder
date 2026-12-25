import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderWorkerSkill } from '../src/compiler/shared.js';
import {
  ConfigValidationError,
  DEFAULT_CONFIG_FILENAME,
  DELEGATION_PRESETS,
  DOMAIN_KEYS,
  HOST_TARGETS,
  MODEL_PRESETS,
  PRESET_LEVELS,
  WORKER_ADAPTER_IDS,
  applyDelegationPreset,
  compileConfig,
  createDefaultConfig,
  detectDelegationLevel,
  loadConfigFile,
  parseConfig,
  resolveConfigPath,
  saveConfigFile,
  updateDelegationDomain,
  updateDelegationThreshold,
  validateConfig,
  writeCompiledOutputs,
  type LorderConfig,
} from '../src/index.js';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const expectedPaths = [
  'antigravity/plugin.json',
  'antigravity/rules/AGENTS.md',
  'antigravity/skills/lorder-worker/SKILL.md',
  'codex/AGENTS.md',
  'codex/.codex/skills/lorder-worker/SKILL.md',
  'claude-code/CLAUDE.md',
  'claude-code/.claude/skills/lorder-worker/SKILL.md',
  'cursor/.cursor/rules/lorder.mdc',
];

function customConfig(): LorderConfig {
  const config = createDefaultConfig({ strategy: 'strict' });
  config.delegation.level = 'custom';
  return config;
}

describe('delegation presets', () => {
  it.each([
    ['L1', ['auto', 'commander', 'commander', 'auto', 'worker', 'worker'], [80, 6, 50, 3]],
    ['L2', ['worker', 'worker', 'commander', 'worker', 'worker', 'worker'], [20, 3, 30, 1]],
    ['L3', ['worker', 'worker', 'auto', 'worker', 'worker', 'worker'], [10, 2, 25, 1]],
    ['L4', ['worker', 'worker', 'worker', 'worker', 'worker', 'worker'], [0, 2, 20, 0]],
  ] as const)('uses the expected routes and limits for %s', (level, routes, limits) => {
    const config = createDefaultConfig({ level, ruleLanguage: 'zh-CN', projectName: 'sample-app' });
    const { domains, thresholds } = config.delegation;
    expect(config).toMatchObject({ projectName: 'sample-app', ruleLanguage: 'zh-CN', delegation: { strategy: 'strict', level } });
    expect(DOMAIN_KEYS.map((key) => domains[key])).toEqual(routes);
    expect([
      thresholds.maxDirectEditLines,
      thresholds.inspectTriggerFiles,
      thresholds.inspectMaxSummaryLines,
      thresholds.maxRetryAttemptsBeforeHandoff,
    ]).toEqual(limits);
    expect(detectDelegationLevel(domains, thresholds)).toBe(level);
    expect(parseConfig(config)).toEqual(config);
  });

  it('switches to custom on edits and detects a preset again once all values match', () => {
    const original = createDefaultConfig();
    const domainEdit = updateDelegationDomain(original, 'frontendVisualAndMotion', 'auto');
    const thresholdEdit = updateDelegationThreshold(domainEdit, 'inspectTriggerFiles', 2);

    expect(updateDelegationThreshold(original, 'maxDirectEditLines', 20).delegation.level).toBe('L2');
    expect(domainEdit.delegation.level).toBe('custom');
    expect(thresholdEdit.delegation.level).toBe('custom');
    expect(thresholdEdit.delegation.strategy).toBe('adaptive');
    expect(updateDelegationDomain(domainEdit, 'frontendVisualAndMotion', 'commander')).toEqual(original);
    expect(updateDelegationThreshold(thresholdEdit, 'inspectTriggerFiles', 3)).toEqual(domainEdit);

    const almostL3 = updateDelegationThreshold(thresholdEdit, 'maxDirectEditLines', 10);
    expect(updateDelegationThreshold(almostL3, 'inspectMaxSummaryLines', 25).delegation.level).toBe('L3');
    expect(original.delegation).toEqual({ strategy: 'adaptive', level: 'L2', ...DELEGATION_PRESETS.L2 });
  });

  it('applies the complete preset without sharing mutable settings with the defaults', () => {
    const config = createDefaultConfig({ projectName: 'sample-app' });
    const applied = applyDelegationPreset(config, 'L4');
    expect(applied).toEqual({ ...config, delegation: { strategy: 'strict', level: 'L4', ...DELEGATION_PRESETS.L4 } });
    applied.delegation.domains.backendAndAlgorithms = 'commander';
    applied.delegation.thresholds.maxDirectEditLines = 10;
    config.workers.codex.disabledPlugins.pop();
    expect(createDefaultConfig({ level: 'L4' }).delegation.domains.backendAndAlgorithms).toBe('worker');
    expect(DELEGATION_PRESETS.L4.thresholds.maxDirectEditLines).toBe(0);
    expect(createDefaultConfig().workers.codex.disabledPlugins).toHaveLength(4);
  });

  it('matches presets by value regardless of object key order and exposes the model choices', () => {
    const { domains, thresholds } = createDefaultConfig().delegation;
    const reversed = Object.fromEntries(Object.entries(domains).reverse()) as typeof domains;
    expect(detectDelegationLevel(reversed, thresholds)).toBe('L2');
    expect(MODEL_PRESETS).toEqual({
      codex: ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-5.3-codex', 'gpt-5.4', 'gpt-5.2-codex', 'gpt-5-codex', 'o3'],
      'claude-code': ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5', 'sonnet', 'opus'],
      antigravity: ['gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-4-neon-medium', 'gemini-4-neon-low',
        'gemini-4-carbon-high', 'gemini-4-hydrogen-high'],
      custom: ['custom-default', 'deepseek-coder', 'qwen3-coder', 'gemini-2.5-pro'],
    });
  });

  it('keeps the example byte-identical to the default config and uses the default choices', async () => {
    const config = createDefaultConfig();
    expect(await readFile(join(projectRoot, 'lorder.config.example.json'), 'utf8'))
      .toBe(`${JSON.stringify(config, null, 2)}\n`);
    expect(config).toMatchObject({
      schemaVersion: 1,
      projectName: 'lorder-project',
      ruleLanguage: 'en',
      defaultWorker: 'codex',
      delegation: { strategy: 'adaptive', level: 'L2' },
      export: { outDir: './dist/exports', hosts: HOST_TARGETS },
    });
  });
});

describe('config validation', () => {
  it('rejects an empty config', () => {
    expect(validateConfig({}).ok).toBe(false);
  });

  it('fills in the default Antigravity worker for an older v1 config', () => {
    const config = createDefaultConfig();
    const { antigravity: _antigravity, ...workers } = config.workers;
    expect(parseConfig({ ...config, workers })).toEqual(config);
  });

  it('normalizes trimmed fields and accepts a string-to-string environment map', () => {
    const config = createDefaultConfig();
    config.projectName = '  sample app  ';
    config.workers.codex.defaultModel = '  sample-model  ';
    config.workers.codex.disabledPlugins = ['  sample-plugin  '];
    config.export.outDir = '  output  ';
    config.defaultWorker = 'custom';
    Object.assign(config.workers.custom, {
      enabled: true,
      command: 'sample-worker',
      env: { WORKER_PROFILE: '', WORKER_LABEL: 'sample' },
    });

    expect(validateConfig(config)).toMatchObject({
      ok: true,
      config: {
        projectName: 'sample app',
        workers: { codex: { defaultModel: 'sample-model', disabledPlugins: ['sample-plugin'] } },
        export: { outDir: 'output' },
      },
    });
    expect(parseConfig(config).workers.custom.env).toEqual(config.workers.custom.env);
  });

  it('reports all four cross-field problems and exposes issues on parse errors', () => {
    const config = createDefaultConfig();
    config.workers.custom.enabled = true;
    config.workers.custom.command = '  ';
    config.workers.codex.enabled = false;
    config.export.hosts = ['cursor', 'cursor'];
    config.delegation.domains.backendAndAlgorithms = 'commander';

    const result = validateConfig(config);
    if (result.ok) throw new Error('Expected config validation to fail.');
    expect(result.issues.map(({ path }) => path)).toEqual([
      ['workers', 'custom', 'command'],
      ['defaultWorker'],
      ['export', 'hosts'],
      ['delegation', 'level'],
    ]);
    expect(result.issues[3].message).toContain("'custom'");
    expect(() => parseConfig(config)).toThrow(ConfigValidationError);
    expect(() => parseConfig(config)).toThrow('workers.custom.command');
    expect(new ConfigValidationError(result.issues).issues).toEqual(result.issues);
  });

  it('accepts custom overrides and rejects mismatched preset thresholds', () => {
    const config = createDefaultConfig();
    config.delegation.thresholds.maxDirectEditLines = 21;
    expect(validateConfig(config)).toMatchObject({ ok: false, issues: [{ path: ['delegation', 'level'] }] });
    config.delegation.level = 'custom';
    expect(parseConfig(config)).toEqual(config);
  });

  const objectPaths = [
    [], ['delegation'], ['delegation', 'domains'], ['delegation', 'thresholds'],
    ['review'], ['contracts'], ['guardrails'], ['workers'], ['workers', 'codex'],
    ['workers', 'claude-code'], ['workers', 'custom'], ['export'],
  ];
  it.each(objectPaths.map((path) => [path.join('.') || 'root', path] as const))(
    'rejects unknown keys in %s', (_label, path) => {
      const config = createDefaultConfig();
      const target = path.reduce((current, key) => Reflect.get(current, key), config);
      Object.assign(target, { unrecognized: true });
      expect(validateConfig(config)).toMatchObject({ ok: false, issues: [{ path }] });
    },
  );

  const invalidFields = [
    [['schemaVersion'], 2],
    [['projectName'], '   '],
    [['projectName'], 'a'.repeat(81)],
    [['ruleLanguage'], 'fr'],
    [['defaultWorker'], 'other'],
    [['delegation', 'strategy'], 'other'],
    [['delegation', 'level'], 'L5'],
    [['delegation', 'domains', 'docsAndDataScripts'], 'other'],
    [['review', 'enabled'], 'true'],
    [['contracts', 'requireFivePartBrief'], 1],
    [['guardrails', 'serviceTier'], 'fast'],
    [['workers', 'codex', 'defaultModel'], ''],
    [['workers', 'codex', 'defaultEffort'], 'extreme'],
    [['workers', 'codex', 'disabledPlugins'], ['  ']],
    [['workers', 'claude-code', 'binaryPath'], false],
    [['workers', 'custom', 'argsTemplate'], [10]],
    [['workers', 'custom', 'env'], { WORKER_PROFILE: 12 }],
    [['export', 'outDir'], '  '],
    [['export', 'hosts'], []],
    [['export', 'hosts'], ['other']],
  ] as const;
  it.each(invalidFields.map(([path, value]) => [path.join('.'), path, value] as const))(
    'rejects invalid values at %s', (_label, path, value) => {
      const config = createDefaultConfig();
      const parent = path.slice(0, -1).reduce((current, key) => Reflect.get(current, key), config);
      Reflect.set(parent, path[path.length - 1], value);
      expect(validateConfig(config)).toMatchObject({ ok: false });
    },
  );

  it.each([
    ['thresholds', 'maxDirectEditLines', 0, 500],
    ['thresholds', 'inspectTriggerFiles', 1, 50],
    ['thresholds', 'inspectMaxSummaryLines', 5, 200],
    ['thresholds', 'maxRetryAttemptsBeforeHandoff', 0, 10],
    ['review', 'minFilesChanged', 1, 100],
    ['review', 'minNetLinesChanged', 1, 5000],
    ['review', 'maxRounds', 1, 5],
  ] as const)('enforces integer bounds for %s.%s', (section, key, min, max) => {
    const config = customConfig();
    const target = section === 'review' ? config.review : config.delegation.thresholds;
    for (const value of [min, max]) {
      Reflect.set(target, key, value);
      expect(validateConfig(config).ok).toBe(true);
    }
    for (const value of [min - 1, max + 1, min + 0.5]) {
      Reflect.set(target, key, value);
      expect(validateConfig(config).ok).toBe(false);
    }
  });
});

describe('host compiler', () => {
  it.each(['en', 'zh-CN'] as const)('keeps legacy v1 configurations strict without rewriting them in %s', (ruleLanguage) => {
    const strict = createDefaultConfig({ strategy: 'strict', ruleLanguage });
    const legacy = structuredClone(strict);
    delete legacy.delegation.strategy;
    const parsed = parseConfig(legacy);
    expect(parsed.delegation).not.toHaveProperty('strategy');
    const files = compileConfig(parsed);
    expect(files).toEqual(compileConfig(strict));
    expect(files[1].content).toContain(ruleLanguage === 'en' ? 'Direct edits may change up to 20 lines' : '主控最多直接修改 20 行');
    expect(files[1].content).toContain('--resume-write');
    expect(files[1].content).not.toContain('brief.md');
    expect(files[2].content.match(/^[1-5]\. \*\*/gm)).toHaveLength(5);
    expect(files[2].content).toContain('--prompt "');
    expect(files[2].content).toContain('--prompt-file "brief.md"');
    expect(files[2].content).toContain('--mode resume --session <id>');
    expect(files[2].content).toContain('--resume-write');
  });

  it.each(['en', 'zh-CN'] as const)('routes adaptive work by task and ignores strict limits in %s', (ruleLanguage) => {
    const config = createDefaultConfig({ ruleLanguage });
    const files = compileConfig(config);
    const rules = files[1].content;
    const skill = files[2].content;
    const phrases = ruleLanguage === 'en'
      ? ['simple, well-defined tasks directly', 'complex, parallelizable or long-running', 'independent read-only review',
        'only when explicitly requested', 'must not delegate further', 'model, effort and permissions']
      : ['简单明确的任务由主控直接完成', '复杂、可并行或长耗时', '独立只读审查', '仅在用户明确要求时复核计划',
        '不得再次派工', '模型、思考强度和权限'];
    for (const phrase of phrases) expect(rules).toContain(phrase);
    expect(rules).toContain(config.workers[config.defaultWorker].defaultModel);
    expect(rules).not.toMatch(/Delegation thresholds|委派阈值|≥/);
    expect(skill).toContain(ruleLanguage === 'en' ? 'No separate sections' : '无需分段');
    expect(skill).not.toMatch(/^[1-5]\. \*\*/m);
    expect(skill).toContain('--mode inspect');
    expect(skill).toContain('--mode review');
    expect(skill).toContain('--mode resume --session <id> --prompt');
    expect(skill).toContain(ruleLanguage === 'en' ? 'read-only for unknown sessions' : '未知会话默认只读');
    expect(skill).toContain('--resume-write');
    const customSkill = renderWorkerSkill(config, { invokePrefix: 'node cli.js run --config active.json' });
    expect(customSkill).toContain('node cli.js run --config active.json --mode exec --workdir "." --prompt "');
    expect(customSkill).toContain('node cli.js run --config active.json --mode exec --workdir "." --prompt-file "brief.md"');

    const other = createDefaultConfig({ ruleLanguage, strategy: 'adaptive', level: 'L4' });
    other.review.minFilesChanged = 99;
    other.review.minNetLinesChanged = 4999;
    expect(compileConfig(other)).toEqual(files);
    other.review.requireOnCriticalPaths = false;
    expect(compileConfig(other)[1].content).not.toContain(phrases[2]);
    other.review.requireOnCriticalPaths = true;
    other.review.enabled = false;
    expect(compileConfig(other)[1].content).not.toContain(phrases[2]);
  });

  it('produces the eight exact paths with host-specific metadata and shared instructions', () => {
    const files = compileConfig(createDefaultConfig());
    expect(files.map(({ relativePath }) => relativePath)).toEqual(expectedPaths);
    expect(files.map(({ host }) => host)).toEqual([
      'antigravity', 'antigravity', 'antigravity', 'codex', 'codex', 'claude-code', 'claude-code', 'cursor',
    ]);
    const [manifest, antigravityRules, antigravitySkill, codexRules, codexSkill, claudeRules, claudeSkill, cursorRules] = files;
    expect(JSON.parse(manifest.content)).toEqual({
      name: 'lorder', displayName: 'Lorder', version: expect.stringMatching(/^\d+\.\d+\.\d+$/),
      description: expect.any(String), suggestedPrompts: expect.arrayContaining([expect.any(String)]),
    });
    expect(claudeRules.content).toBe(`<!-- LORDER:START -->\n${antigravityRules.content}<!-- LORDER:END -->\n`);
    expect(codexRules.content).toBe(claudeRules.content);
    expect(cursorRules.content).toMatch(/^---\ndescription: "[^\n]+"\nglobs: "\*\*\/\*"\nalwaysApply: true\n---\n\n/);
    expect(cursorRules.content.endsWith(antigravityRules.content)).toBe(true);
    expect(claudeSkill.content).toBe(antigravitySkill.content);
    expect(codexSkill.content).toBe(antigravitySkill.content);
    expect(claudeSkill.content).toMatch(/^---\nname: lorder-worker\ndescription: "[^\n]+"\n---\n/);
    expect(claudeSkill.content).toContain('lorder run --mode exec');
    expect(codexSkill.content).toContain('--mode resume --session <id>');
    expect(claudeSkill.content).toContain('--prompt "');
  });

  it('honors the configured host selection and order', () => {
    const config = createDefaultConfig();
    config.export.hosts = ['cursor', 'claude-code'];
    expect(compileConfig(config).map(({ relativePath }) => relativePath)).toEqual([
      expectedPaths[7], expectedPaths[5], expectedPaths[6],
    ]);
  });

  it.each(['en', 'zh-CN'] as const)('generates deterministic LF-only files in %s', (ruleLanguage) => {
    const config = createDefaultConfig({ ruleLanguage, projectName: 'sample\r\napp' });
    const files = compileConfig(config);
    const expectedTitle = ruleLanguage === 'en' ? 'Lorder delegation rules' : 'Lorder 委派规则';
    const expectedBrief = ruleLanguage === 'en' ? 'objective, context' : '目标、背景';
    expect(files[1].content).toContain(expectedTitle);
    expect(files[2].content).toContain(expectedBrief);
    expect(files[0].content).toContain(ruleLanguage === 'en' ? 'delegation' : '任务委派');
    expect(compileConfig(structuredClone(config))).toEqual(files);
    for (const { content } of files) {
      expect(content).not.toContain('\r');
      expect(content).toMatch(/[^\n]\n$/);
    }
  });

  it('escapes displayed input so it cannot create a second managed block marker', () => {
    const config = createDefaultConfig({ projectName: 'sample\n<!-- LORDER:END -->' });
    const { content } = compileConfig(config)[3];
    expect(content.match(/<!-- LORDER:END -->/g)).toHaveLength(1);
    expect(content).toContain('sample\\n&#60;');
  });

  it('renders every level, including custom with values equal to a preset', () => {
    for (const level of PRESET_LEVELS) {
      expect(compileConfig(createDefaultConfig({ level }))[1].content).toContain(`**${level}**`);
    }
    expect(compileConfig(customConfig())[1].content).toContain('**custom**');
  });

  const base = customConfig();
  type PolicyChange = readonly [field: string, change: (config: LorderConfig) => void];
  const changes: PolicyChange[] = [
    ...DOMAIN_KEYS.map((key) => [key, (config: LorderConfig) => { config.delegation.domains[key] = 'auto'; }] as const),
    ['maxDirectEditLines', (config) => { config.delegation.thresholds.maxDirectEditLines = 81; }],
    ['inspectTriggerFiles', (config) => { config.delegation.thresholds.inspectTriggerFiles = 7; }],
    ['inspectMaxSummaryLines', (config) => { config.delegation.thresholds.inspectMaxSummaryLines = 71; }],
    ['maxRetryAttemptsBeforeHandoff', (config) => { config.delegation.thresholds.maxRetryAttemptsBeforeHandoff = 4; }],
    ['review.enabled', (config) => { config.review.enabled = false; }],
    ['review.minFilesChanged', (config) => { config.review.minFilesChanged = 9; }],
    ['review.minNetLinesChanged', (config) => { config.review.minNetLinesChanged = 150; }],
    ['review.requireOnCriticalPaths', (config) => { config.review.requireOnCriticalPaths = false; }],
    ['review.maxRounds', (config) => { config.review.maxRounds = 3; }],
    ...(Object.keys(base.contracts) as (keyof LorderConfig['contracts'])[]).map((key) =>
      [key, (config: LorderConfig) => { config.contracts[key] = false; }] as const),
    ['serviceTier', (config) => { config.guardrails.serviceTier = 'flex'; }],
    ['disableHeavyDesktopPlugins', (config) => { config.guardrails.disableHeavyDesktopPlugins = false; }],
    ['worktreeIsolation', (config) => { config.guardrails.worktreeIsolation = false; }],
    ['forbidEscalationXhigh', (config) => { config.guardrails.forbidEscalationXhigh = false; }],
    ['defaultWorker', (config) => { config.defaultWorker = 'claude-code'; }],
    ...WORKER_ADAPTER_IDS.flatMap<PolicyChange>((id) => [
      [`${id}.defaultModel`, (config) => { config.workers[id].defaultModel = 'sample-default'; }],
      [`${id}.defaultEffort`, (config) => { config.workers[id].defaultEffort = 'low'; }],
      [`${id}.escalationModel`, (config) => { config.workers[id].escalationModel = 'sample-escalation'; }],
      [`${id}.escalationEffort`, (config) => { config.workers[id].escalationEffort = 'low'; }],
    ]),
  ];

  it.each(changes)('changes every host rule when %s changes', (_label, change) => {
    for (const ruleLanguage of ['en', 'zh-CN'] as const) {
      const config = { ...customConfig(), ruleLanguage };
      const before = compileConfig(config);
      change(config);
      const after = compileConfig(parseConfig(config));
      for (const index of [1, 3, 5]) {
        expect(after[index].content).not.toBe(before[index].content);
      }
    }
  });
});

describe('config files, export files, and CLI', () => {
  let scratch: string;
  let cli: string;

  beforeAll(async () => {
    const testRoot = join(projectRoot, 'dist');
    await mkdir(testRoot, { recursive: true });
    scratch = await mkdtemp(join(testRoot, 'config-compiler-test-'));
    const buildDir = join(scratch, 'cli-build');
    const build = spawnSync(process.execPath, [
      join(projectRoot, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.json', '--outDir', buildDir,
    ], { cwd: projectRoot, encoding: 'utf8' });
    expect(build.status, build.stderr || build.stdout).toBe(0);
    cli = join(buildDir, 'cli.js');
  });

  afterAll(async () => {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  });

  function runCli(...args: string[]) {
    return spawnSync(process.execPath, [cli, ...args], { cwd: scratch, encoding: 'utf8' });
  }

  it('resolves default, relative, and absolute paths and saves validated LF-only JSON', async () => {
    const configPath = resolveConfigPath('nested/settings.json', scratch);
    expect(resolveConfigPath(undefined, scratch)).toBe(join(scratch, DEFAULT_CONFIG_FILENAME));
    expect(configPath).toBe(join(scratch, 'nested', 'settings.json'));
    expect(resolveConfigPath(configPath, projectRoot)).toBe(configPath);

    const stored = await saveConfigFile(configPath, createDefaultConfig({ projectName: '  sample app  ' }));
    expect(stored.projectName).toBe('sample app');
    expect(await readFile(configPath, 'utf8')).toBe(`${JSON.stringify(stored, null, 2)}\n`);
    const updated = applyDelegationPreset(stored, 'L3');
    await saveConfigFile(configPath, updated);
    await expect(loadConfigFile(configPath)).resolves.toEqual(updated);
    await expect(saveConfigFile(configPath, { ...stored, projectName: '' })).rejects.toBeInstanceOf(ConfigValidationError);
    await expect(loadConfigFile(configPath)).resolves.toEqual(updated);
    expect(await readdir(join(scratch, 'nested'))).toEqual(['settings.json']);
  });

  it('distinguishes missing, malformed, and schema-invalid config files and accepts a UTF-8 BOM', async () => {
    const configPath = join(scratch, 'file-errors.json');
    await expect(loadConfigFile(configPath)).rejects.toThrow('Config file not found');
    await writeFile(configPath, '{broken', 'utf8');
    await expect(loadConfigFile(configPath)).rejects.toThrow('Invalid JSON');
    await writeFile(configPath, '{}', 'utf8');
    await expect(loadConfigFile(configPath)).rejects.toBeInstanceOf(ConfigValidationError);
    const config = createDefaultConfig();
    await writeFile(configPath, `\uFEFF${JSON.stringify(config)}`, 'utf8');
    await expect(loadConfigFile(configPath)).resolves.toEqual(config);
  });

  it('writes UTF-8 bytes to the configured or overridden directory and returns accurate metadata', async () => {
    const config = createDefaultConfig({ ruleLanguage: 'zh-CN' });
    config.export.outDir = './configured-output';
    const first = await writeCompiledOutputs(config, undefined, scratch);
    const second = await writeCompiledOutputs(config, 'custom-output', scratch);
    const files = compileConfig(config);

    for (const [index, file] of files.entries()) {
      const utf8 = Buffer.from(file.content, 'utf8');
      expect(first[index]).toEqual({
        host: file.host, relativePath: file.relativePath,
        absolutePath: resolve(scratch, 'configured-output', file.relativePath), bytes: utf8.length,
      });
      expect(second[index].absolutePath).toBe(resolve(scratch, 'custom-output', file.relativePath));
      expect(await readFile(first[index].absolutePath)).toEqual(utf8);
      expect(await readFile(second[index].absolutePath)).toEqual(utf8);
    }
  });

  it('initializes default and custom paths, requires force to replace, and compiles with an output override', async () => {
    expect(await readFile(cli, 'utf8')).toMatch(/^#!\/usr\/bin\/env node\n/);
    expect(runCli('init').status).toBe(0);
    await expect(loadConfigFile(join(scratch, DEFAULT_CONFIG_FILENAME))).resolves.toEqual(createDefaultConfig());
    const args = ['--config', 'cli-settings/project.json'];
    expect(runCli('init', ...args, '--level', 'L1', '--lang', 'zh-CN').status).toBe(0);
    const path = join(scratch, 'cli-settings', 'project.json');
    const original = await loadConfigFile(path);
    expect(original).toMatchObject({ delegation: { level: 'L1' }, ruleLanguage: 'zh-CN' });
    const refused = runCli('init', ...args, '--level', 'L4');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('--force');
    expect(await loadConfigFile(path)).toEqual(original);

    expect(runCli('init', ...args, '--level=L4', '--force').status).toBe(0);
    const result = runCli('compile', ...args, '--out', 'cli-output');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('8 export files');
    expect(await readFile(join(scratch, 'cli-output', expectedPaths[1]), 'utf8')).toContain('**L4**');
  });

  it('allows only one concurrent init to publish the same config without force', async () => {
    const args = ['init', '--config', 'race.json', '--level'];
    const starts = ['L1', 'L4'].map((level) => new Promise<number | null>((resolveExit, reject) => {
      const child = spawn(process.execPath, [cli, ...args, level], { cwd: scratch, stdio: 'ignore' });
      child.once('error', reject);
      child.once('exit', resolveExit);
    }));
    const statuses = await Promise.all(starts);
    expect([...statuses].sort()).toEqual([0, 1]);
    expect((await loadConfigFile(join(scratch, 'race.json'))).delegation.level).toBe(statuses[0] === 0 ? 'L1' : 'L4');
  });

  it('gives help on stdout and clear errors on stderr with exit code 1', async () => {
    for (const args of [['--help'], ['init', '--help'], ['compile', '-h']]) {
      const result = runCli(...args);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('lorder init');
      expect(result.stdout).toContain('lorder compile');
      expect(result.stderr).toBe('');
    }

    await writeFile(join(scratch, 'malformed.json'), '{broken');
    await writeFile(join(scratch, 'invalid.json'), '{}');
    for (const [args, message] of [
      [['compile', '--config', 'missing.json'], 'Config file not found'],
      [['compile', '--config', 'malformed.json'], 'Invalid JSON'],
      [['compile', '--config', 'invalid.json'], 'Invalid Lorder config'],
      [['init', '--level', 'custom'], 'Invalid --level'],
      [['init', '--lang', 'fr'], 'Invalid --lang'],
      [['init', '--config', ''], '--config requires a non-empty path'],
      [['compile', '--out', ''], '--out requires a non-empty path'],
      [['compile', '--out'], '--out'],
      [['compile', '--force'], '--force'],
      [['init', 'unexpected'], 'unexpected'],
      [['unknown'], 'Unknown command'],
    ] as const) {
      const result = runCli(...args);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(message);
      expect(result.stdout).toBe('');
    }
  });
});
