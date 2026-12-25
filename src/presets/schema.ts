import { z } from 'zod';
import { EFFORT_LEVELS, HOST_TARGETS, LorderConfigSchema } from '../config/schema.js';

export const ANTIGRAVITY_PLUGIN_MODES = ['legacy-codex-commander', 'lorder', 'disabled'] as const;
export const CODEX_ROLE_MODES = ['commander', 'worker', 'none'] as const;

export const DEFAULT_CODEX_WORKER_BLOCK = `# 后台工兵执行边界（受主控派活时）

1. **严格守住文件边界**。仅修改任务单允许的文件和必要的同名测试。范围外的改动交给主控处理。
2. **禁止越权操作**。禁止执行 \`git commit\`、\`git push\`、切换分支或合并。不得擅自安装依赖或转派任务。
3. **禁止多余兜底与双写**。只在任务单明确要求或接口文档有依据时加入锁、重试、兼容层或默认值。替换实现时直接替换。
4. **回执只说重点**。报告改动文件、验证结果和实际阻塞。只读排查和审查不得修改文件，回执遵循任务单的行数上限，默认控制在 20–30 行。`;

export const PresetRecordSchema = z.strictObject({
  id: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(400),
  commander: z.strictObject({
    host: z.enum(HOST_TARGETS),
    model: z.string().trim().min(1).optional(),
    effort: z.enum(EFFORT_LEVELS).optional(),
  }),
  activation: z.strictObject({
    antigravityPlugin: z.enum(ANTIGRAVITY_PLUGIN_MODES),
    codexRole: z.enum(CODEX_ROLE_MODES),
    codexConfigModel: z.string().trim().min(1).optional(),
    codexConfigEffort: z.enum(EFFORT_LEVELS).optional(),
    codexWorkerBlock: z.string().trim().min(1).optional(),
  }),
  config: LorderConfigSchema,
  updatedAt: z.string().trim().min(1),
}).superRefine(({ commander: { host }, config: { defaultWorker }, activation }, ctx) => {
  const { antigravityPlugin, codexRole } = activation;
  if (host === defaultWorker) {
    ctx.addIssue({ code: 'custom', path: ['config', 'defaultWorker'], message: 'The commander and default worker must be different tools.' });
  }
  const antigravityCommands = host === 'antigravity' && defaultWorker !== 'antigravity';
  if ((antigravityPlugin !== 'disabled') !== antigravityCommands) {
    ctx.addIssue({ code: 'custom', path: ['activation', 'antigravityPlugin'], message: antigravityCommands
      ? 'An Antigravity commander requires an enabled Antigravity plugin.'
      : 'Antigravity commander plugins must be disabled unless Antigravity is the commander.' });
  }
  if ((codexRole === 'commander') !== (host === 'codex')) {
    ctx.addIssue({ code: 'custom', path: ['activation', 'codexRole'], message: 'The Codex commander role must match the commander host.' });
  }
});

export const PresetStoreSchema = z.strictObject({
  schemaVersion: z.literal(1),
  activePresetId: z.string().min(1).nullable(),
  presets: z.array(PresetRecordSchema),
}).superRefine(({ presets, activePresetId }, ctx) => {
  const ids = new Set<string>();
  for (const [index, { id }] of presets.entries()) {
    if (ids.has(id)) ctx.addIssue({ code: 'custom', path: ['presets', index, 'id'], message: `Duplicate preset ID "${id}".` });
    ids.add(id);
  }
  if (activePresetId !== null && !ids.has(activePresetId)) {
    ctx.addIssue({ code: 'custom', path: ['activePresetId'], message: `Active preset "${activePresetId}" does not exist.` });
  }
});

export type PresetRecord = z.infer<typeof PresetRecordSchema>;
export type PresetStore = z.infer<typeof PresetStoreSchema>;
