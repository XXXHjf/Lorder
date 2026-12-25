import type {
  DelegationLevel,
  DelegationStrategy,
  DomainKey,
  LorderConfig,
  PresetLevel,
  RouteTarget,
  RuleLanguage,
} from './schema.js';

type DelegationSettings = Pick<LorderConfig['delegation'], 'domains' | 'thresholds'>;

export const DELEGATION_PRESETS = {
  L1: {
    domains: {
      backendAndAlgorithms: 'auto',
      frontendLogicAndState: 'commander',
      frontendVisualAndMotion: 'commander',
      docsAndDataScripts: 'auto',
      testsAndRefactoring: 'worker',
      remoteAndLongBatch: 'worker',
    },
    thresholds: {
      maxDirectEditLines: 80,
      inspectTriggerFiles: 6,
      inspectMaxSummaryLines: 50,
      maxRetryAttemptsBeforeHandoff: 3,
    },
  },
  L2: {
    domains: {
      backendAndAlgorithms: 'worker',
      frontendLogicAndState: 'worker',
      frontendVisualAndMotion: 'commander',
      docsAndDataScripts: 'worker',
      testsAndRefactoring: 'worker',
      remoteAndLongBatch: 'worker',
    },
    thresholds: {
      maxDirectEditLines: 20,
      inspectTriggerFiles: 3,
      inspectMaxSummaryLines: 30,
      maxRetryAttemptsBeforeHandoff: 1,
    },
  },
  L3: {
    domains: {
      backendAndAlgorithms: 'worker',
      frontendLogicAndState: 'worker',
      frontendVisualAndMotion: 'auto',
      docsAndDataScripts: 'worker',
      testsAndRefactoring: 'worker',
      remoteAndLongBatch: 'worker',
    },
    thresholds: {
      maxDirectEditLines: 10,
      inspectTriggerFiles: 2,
      inspectMaxSummaryLines: 25,
      maxRetryAttemptsBeforeHandoff: 1,
    },
  },
  L4: {
    domains: {
      backendAndAlgorithms: 'worker',
      frontendLogicAndState: 'worker',
      frontendVisualAndMotion: 'worker',
      docsAndDataScripts: 'worker',
      testsAndRefactoring: 'worker',
      remoteAndLongBatch: 'worker',
    },
    thresholds: {
      maxDirectEditLines: 0,
      inspectTriggerFiles: 2,
      inspectMaxSummaryLines: 20,
      maxRetryAttemptsBeforeHandoff: 0,
    },
  },
} as const satisfies Record<PresetLevel, DelegationSettings>;

export const MODEL_PRESETS = {
  codex: ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-5.3-codex', 'gpt-5.4', 'gpt-5.2-codex', 'gpt-5-codex', 'o3'],
  'claude-code': ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5', 'sonnet', 'opus'],
  antigravity: ['gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-4-neon-medium', 'gemini-4-neon-low',
    'gemini-4-carbon-high', 'gemini-4-hydrogen-high'],
  custom: ['custom-default', 'deepseek-coder', 'qwen3-coder', 'gemini-2.5-pro'],
} as const;

function presetDelegation(level: PresetLevel, strategy: DelegationStrategy): LorderConfig['delegation'] {
  const { domains, thresholds } = DELEGATION_PRESETS[level];
  return { strategy, level, domains: { ...domains }, thresholds: { ...thresholds } };
}

export function createDefaultConfig({
  level,
  strategy = level === undefined ? 'adaptive' : 'strict',
  ruleLanguage = 'en',
  projectName = 'lorder-project',
}: { level?: PresetLevel; strategy?: DelegationStrategy; ruleLanguage?: RuleLanguage; projectName?: string } = {}): LorderConfig {
  return {
    schemaVersion: 1,
    projectName,
    ruleLanguage,
    defaultWorker: 'codex',
    delegation: presetDelegation(level ?? 'L2', strategy),
    review: {
      enabled: true,
      minFilesChanged: 2,
      minNetLinesChanged: 51,
      requireOnCriticalPaths: true,
      maxRounds: 1,
    },
    contracts: {
      requireFivePartBrief: true,
      forbidRedundantNullChecks: true,
      forbidSilentTryCatch: true,
      forbidDualWriteCompatSwitches: true,
      forbidUnrequestedDepsOrCommits: true,
      enforceCrossFileImpactScan: true,
    },
    guardrails: {
      serviceTier: 'default',
      disableHeavyDesktopPlugins: true,
      worktreeIsolation: true,
      forbidEscalationXhigh: true,
    },
    workers: {
      codex: {
        enabled: true,
        binaryPath: '',
        defaultModel: MODEL_PRESETS.codex[0],
        defaultEffort: 'xhigh',
        escalationModel: MODEL_PRESETS.codex[1],
        escalationEffort: 'high',
        disabledPlugins: [
          'computer-use@openai-bundled',
          'unified-computer-use@openai-bundled',
          'browser@openai-bundled',
          'visualize@openai-bundled',
        ],
      },
      'claude-code': {
        enabled: true,
        binaryPath: '',
        defaultModel: MODEL_PRESETS['claude-code'][0],
        defaultEffort: 'high',
        escalationModel: MODEL_PRESETS['claude-code'][1],
        escalationEffort: 'high',
      },
      antigravity: {
        enabled: true,
        binaryPath: '',
        defaultModel: MODEL_PRESETS.antigravity[0],
        defaultEffort: 'high',
        escalationModel: MODEL_PRESETS.antigravity[1],
        escalationEffort: 'xhigh',
      },
      custom: {
        enabled: false,
        command: '',
        argsTemplate: ['--mode', '{{mode}}', '--workdir', '{{workdir}}'],
        defaultModel: MODEL_PRESETS.custom[0],
        defaultEffort: 'high',
        escalationModel: MODEL_PRESETS.custom[0],
        escalationEffort: 'high',
        env: {},
      },
    },
    export: { outDir: './dist/exports', hosts: ['antigravity', 'codex', 'claude-code', 'cursor'] },
  };
}

function matchesPreset<T extends object>(settings: T, preset: T): boolean {
  return (Object.keys(preset) as (keyof T)[]).every((key) => settings[key] === preset[key]);
}

export function detectDelegationLevel(
  domains: DelegationSettings['domains'],
  thresholds: DelegationSettings['thresholds'],
): DelegationLevel {
  for (const level of Object.keys(DELEGATION_PRESETS) as PresetLevel[]) {
    const preset = DELEGATION_PRESETS[level];
    if (matchesPreset(domains, preset.domains) && matchesPreset(thresholds, preset.thresholds)) {
      return level;
    }
  }
  return 'custom';
}

export function applyDelegationPreset(config: LorderConfig, level: PresetLevel): LorderConfig {
  return { ...config, delegation: presetDelegation(level, 'strict') };
}

export function updateDelegationDomain(
  config: LorderConfig,
  domain: DomainKey,
  target: RouteTarget,
): LorderConfig {
  const { thresholds } = config.delegation;
  const domains = { ...config.delegation.domains, [domain]: target };
  return { ...config, delegation: { ...config.delegation, level: detectDelegationLevel(domains, thresholds), domains } };
}

export function updateDelegationThreshold<K extends keyof DelegationSettings['thresholds']>(
  config: LorderConfig,
  key: K,
  value: number,
): LorderConfig {
  const { domains } = config.delegation;
  const thresholds = { ...config.delegation.thresholds, [key]: value };
  return { ...config, delegation: { ...config.delegation, level: detectDelegationLevel(domains, thresholds), thresholds } };
}
