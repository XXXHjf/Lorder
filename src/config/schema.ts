import { z } from 'zod';
import { CLI_DEFAULT_MODEL, detectDelegationLevel } from './presets.js';

export const DELEGATION_LEVELS = ['L1', 'L2', 'L3', 'L4', 'custom'] as const;
export const DELEGATION_STRATEGIES = ['adaptive', 'strict'] as const;
export const PRESET_LEVELS = ['L1', 'L2', 'L3', 'L4'] as const;
export const DOMAIN_KEYS = [
  'backendAndAlgorithms',
  'frontendLogicAndState',
  'frontendVisualAndMotion',
  'docsAndDataScripts',
  'testsAndRefactoring',
  'remoteAndLongBatch',
] as const;
export const ROUTE_TARGETS = ['commander', 'worker', 'auto'] as const;
export const WORKER_ADAPTER_IDS = ['codex', 'claude-code', 'antigravity', 'custom'] as const;
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh'] as const;
export const SERVICE_TIERS = ['default', 'flex', 'priority'] as const;
export const RULE_LANGUAGES = ['en', 'zh-CN'] as const;
export const HOST_TARGETS = ['antigravity', 'codex', 'claude-code', 'cursor'] as const;

const routeTarget = z.enum(ROUTE_TARGETS);
const workerModelSettings = {
  defaultModel: z.string().trim().min(1),
  defaultEffort: z.enum(EFFORT_LEVELS),
  escalationModel: z.string().trim().min(1),
  escalationEffort: z.enum(EFFORT_LEVELS),
};
const defaultAntigravityWorker = {
  enabled: true,
  binaryPath: '',
  defaultModel: CLI_DEFAULT_MODEL,
  defaultEffort: 'medium',
  escalationModel: CLI_DEFAULT_MODEL,
  escalationEffort: 'high',
} as const;

export const LorderConfigSchema = z.strictObject({
  schemaVersion: z.literal(1),
  projectName: z.string().trim().min(1).max(80),
  ruleLanguage: z.enum(RULE_LANGUAGES),
  defaultWorker: z.enum(WORKER_ADAPTER_IDS),
  delegation: z.strictObject({
    strategy: z.enum(DELEGATION_STRATEGIES).optional(),
    level: z.enum(DELEGATION_LEVELS),
    domains: z.strictObject({
      backendAndAlgorithms: routeTarget,
      frontendLogicAndState: routeTarget,
      frontendVisualAndMotion: routeTarget,
      docsAndDataScripts: routeTarget,
      testsAndRefactoring: routeTarget,
      remoteAndLongBatch: routeTarget,
    }),
    thresholds: z.strictObject({
      maxDirectEditLines: z.number().int().min(0).max(500),
      inspectTriggerFiles: z.number().int().min(1).max(50),
      inspectMaxSummaryLines: z.number().int().min(5).max(200),
      maxRetryAttemptsBeforeHandoff: z.number().int().min(0).max(10),
    }),
  }),
  review: z.strictObject({
    enabled: z.boolean(),
    minFilesChanged: z.number().int().min(1).max(100),
    minNetLinesChanged: z.number().int().min(1).max(5000),
    requireOnCriticalPaths: z.boolean(),
    maxRounds: z.number().int().min(1).max(5),
  }),
  contracts: z.strictObject({
    requireFivePartBrief: z.boolean(),
    forbidRedundantNullChecks: z.boolean(),
    forbidSilentTryCatch: z.boolean(),
    forbidDualWriteCompatSwitches: z.boolean(),
    forbidUnrequestedDepsOrCommits: z.boolean(),
    enforceCrossFileImpactScan: z.boolean(),
  }),
  guardrails: z.strictObject({
    serviceTier: z.enum(SERVICE_TIERS),
    disableHeavyDesktopPlugins: z.boolean(),
    worktreeIsolation: z.boolean(),
    forbidEscalationXhigh: z.boolean(),
  }),
  workers: z.strictObject({
    codex: z.strictObject({
      enabled: z.boolean(),
      binaryPath: z.string(),
      ...workerModelSettings,
      disabledPlugins: z.array(z.string().trim().min(1)),
    }),
    'claude-code': z.strictObject({
      enabled: z.boolean(),
      binaryPath: z.string(),
      ...workerModelSettings,
    }),
    antigravity: z.strictObject({
      enabled: z.boolean(),
      binaryPath: z.string(),
      ...workerModelSettings,
    }).default(() => ({ ...defaultAntigravityWorker })),
    custom: z.strictObject({
      enabled: z.boolean(),
      command: z.string(),
      argsTemplate: z.array(z.string()),
      ...workerModelSettings,
      env: z.record(z.string(), z.string()),
    }),
  }),
  export: z.strictObject({
    outDir: z.string().trim().min(1),
    hosts: z.array(z.enum(HOST_TARGETS)).min(1),
  }),
}).superRefine(({ workers, defaultWorker, export: exportConfig, delegation }, ctx) => {
  if (workers.custom.enabled && workers.custom.command.trim() === '') {
    ctx.addIssue({
      code: 'custom',
      path: ['workers', 'custom', 'command'],
      message: 'Specify a command when the custom worker is enabled.',
    });
  }
  if (!workers[defaultWorker].enabled) {
    ctx.addIssue({
      code: 'custom',
      path: ['defaultWorker'],
      message: 'The default worker must be enabled.',
    });
  }
  if (new Set(exportConfig.hosts).size !== exportConfig.hosts.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['export', 'hosts'],
      message: 'Export hosts must be unique.',
    });
  }
  if (delegation.level !== 'custom'
      && detectDelegationLevel(delegation.domains, delegation.thresholds) !== delegation.level) {
    ctx.addIssue({
      code: 'custom',
      path: ['delegation', 'level'],
      message: `Delegation level ${delegation.level} must match its preset values. Use 'custom' for overrides.`,
    });
  }
});

export type LorderConfig = z.infer<typeof LorderConfigSchema>;
export type DelegationLevel = typeof DELEGATION_LEVELS[number];
export type DelegationStrategy = typeof DELEGATION_STRATEGIES[number];
export type PresetLevel = typeof PRESET_LEVELS[number];
export type DomainKey = typeof DOMAIN_KEYS[number];
export type RouteTarget = typeof ROUTE_TARGETS[number];
export type WorkerAdapterId = typeof WORKER_ADAPTER_IDS[number];
export type EffortLevel = typeof EFFORT_LEVELS[number];
export type ServiceTier = typeof SERVICE_TIERS[number];
export type RuleLanguage = typeof RULE_LANGUAGES[number];
export type HostTarget = typeof HOST_TARGETS[number];

export type ValidationIssue = { path: PropertyKey[]; message: string };
export type ValidationResult =
  | { ok: true; config: LorderConfig }
  | { ok: false; issues: ValidationIssue[] };

export class ConfigValidationError extends Error {
  constructor(public readonly issues: ValidationIssue[]) {
    const details = issues.map(({ path, message }) =>
      `- ${path.map(String).join('.') || 'config'} (${message})`);
    super(['Invalid Lorder config.', ...details].join('\n'));
    this.name = 'ConfigValidationError';
  }
}

export function validateConfig(input: unknown): ValidationResult {
  const result = LorderConfigSchema.safeParse(input);
  if (result.success) return { ok: true, config: result.data };

  return {
    ok: false,
    issues: result.error.issues.map(({ path, message }) => ({ path, message })),
  };
}

export function parseConfig(input: unknown): LorderConfig {
  const result = validateConfig(input);
  if (!result.ok) throw new ConfigValidationError(result.issues);

  return result.config;
}
