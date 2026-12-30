import {
  DOMAIN_KEYS,
  WORKER_ADAPTER_IDS,
  type DomainKey,
  type HostTarget,
  type LorderConfig,
  type RouteTarget,
  type RuleLanguage,
} from '../config/schema.js';

export type CompiledFile = { host: HostTarget; relativePath: string; content: string };
export type WrittenExportFile = { host: HostTarget; relativePath: string; absolutePath: string; bytes: number };

type Translation = [en: string, zhCN: string];
const parallelEdits: Translation = [
  '- For parallel edits in the same repo, use separate directories (Codex: --mode exec --worktree). Otherwise serialize edits.',
  '- 同仓库并行编辑须隔离工作目录，Codex 用 --mode exec --worktree。无法隔离时串行编辑。',
];

const domainLabels: Record<DomainKey, Translation> = {
  backendAndAlgorithms: ['Backend and algorithms', '后端与算法'],
  frontendLogicAndState: ['Frontend logic and state', '前端逻辑与状态'],
  frontendVisualAndMotion: ['Frontend visuals and motion', '前端视觉与动效'],
  docsAndDataScripts: ['Documentation and data scripts', '文档与数据脚本'],
  testsAndRefactoring: ['Tests and refactoring', '测试与重构'],
  remoteAndLongBatch: ['Remote work and long-running batches', '远程任务与长时间批处理'],
};

const routeLabels: Record<RouteTarget, Translation> = {
  commander: ['Commander', '主控'],
  worker: ['Worker', '工兵'],
  auto: ['Automatic', '自动'],
};

const contractRules = {
  requireFivePartBrief: ['Require a five-part worker brief', '派工时使用五要素任务单'],
  forbidRedundantNullChecks: ['Forbid redundant null checks on validated values', '禁止对已验证的值重复做空值检查'],
  forbidSilentTryCatch: ['Forbid catch blocks that silently swallow errors', '禁止静默吞掉异常'],
  forbidDualWriteCompatSwitches: ['Forbid dual writes and compatibility switches', '禁止双写与兼容开关'],
  forbidUnrequestedDepsOrCommits: ['Forbid unrequested dependencies or commits', '未经授权不得新增依赖或提交代码'],
  enforceCrossFileImpactScan: ['Require a cross-file impact scan', '检查跨文件影响'],
} satisfies Record<keyof LorderConfig['contracts'], Translation>;

function translator(language: RuleLanguage) {
  return (en: string, zhCN: string): string => language === 'en' ? en : zhCN;
}

function ruleValue(value: string): string {
  return JSON.stringify(value).replace(/[&<>`*_\[\]|]/g, (character) => `&#${character.charCodeAt(0)};`);
}

export function compiledFile(host: HostTarget, path: string, content: string): CompiledFile {
  return {
    host,
    relativePath: `${host}/${path}`,
    content: `${content.replace(/\r\n?/g, '\n').trimEnd()}\n`,
  };
}

function adaptiveBrief(config: LorderConfig): string {
  const t = translator(config.ruleLanguage);
  return config.contracts.requireFivePartBrief
    ? t('Cover the objective, context, scope and constraints, deliverable, and verification in plain language. No separate sections are required.',
      '用自然语言交代目标、背景、范围与约束、交付物和验证方式，五要素无需分段。')
    : t('Keep the brief concise and specify the scope and expected result.', '简要说明任务范围和预期结果。');
}

function renderAdaptiveRules(config: LorderConfig): string {
  const t = translator(config.ruleLanguage);
  const { defaultWorker, workers, contracts, guardrails, review } = config;
  const worker = workers[defaultWorker];
  const defaults = `\`${defaultWorker}\` · ${ruleValue(worker.defaultModel)} / \`${worker.defaultEffort}\` · \`${guardrails.serviceTier}\``;
  const enabledContracts = (Object.keys(contractRules) as (keyof typeof contractRules)[])
    .filter((key) => key !== 'requireFivePartBrief' && contracts[key])
    .map((key) => t(...contractRules[key]));

  return [
    t('# Lorder delegation rules', '# Lorder 委派规则'),
    '',
    t(`Project ${ruleValue(config.projectName)} · Adaptive delegation`, `项目 ${ruleValue(config.projectName)} · 按任务性质派工`),
    '',
    t('- Handle simple, well-defined tasks directly. Delegate complex, parallelizable or long-running work. The commander verifies the result. Line and file counts never force delegation or review.',
      '- 简单明确的任务由主控直接完成。复杂、可并行或长耗时任务交给工兵，主控验收。行数和文件数不强制触发委派或审查。'),
    review.enabled && review.requireOnCriticalPaths
      ? t(`- Before delivery, get an independent read-only review of critical changes (concurrency, I/O, subprocesses, permissions) from a worker who did not implement them. Maximum rounds: ${review.maxRounds}.`,
        `- 涉及并发、文件 I/O、子进程、权限等关键路径时，交付前由未参与实现的工兵独立只读审查，最多 ${review.maxRounds} 轮。`)
      : t('- Automatic critical-path review is disabled.', '- 已停用关键路径自动审查。'),
    t('- Review plans only when explicitly requested by the user. Workers must not delegate further.',
      '- 仅在用户明确要求时复核计划。工兵不得再次派工。'),
    t(`- Defaults (worker, model, effort, tier) · ${defaults}. Honor the requested worker, model, effort and permissions. Report conflicts without switching models or expanding access.`,
      `- 默认工兵、模型、思考强度和服务档位为 ${defaults}。遵守用户指定的工兵、模型、思考强度和权限。遇到冲突先说明，不擅自换模型或扩大权限。`),
    t(`- ${adaptiveBrief(config)} With \`lorder run\`, use \`--prompt\` for short tasks and \`--prompt-file\` only for long briefs. Use \`--mode inspect\` or \`--mode review\` for read-only work.`,
      `- ${adaptiveBrief(config)}调用 \`lorder run\` 时，短任务用 \`--prompt\`，长任务单才用 \`--prompt-file\`。只读排查用 \`--mode inspect\`，只读审查用 \`--mode review\`。`),
    guardrails.worktreeIsolation && t(...parallelEdits),
    guardrails.disableHeavyDesktopPlugins && t('- Disable heavy desktop plugins for workers.', '- 工兵禁用重型桌面插件。'),
    guardrails.forbidEscalationXhigh && t('- Cap escalation effort at \`high\`.', '- 升级时思考强度最高为 \`high\`。'),
    ...enabledContracts.map((rule) => t(`- ${rule}.`, `- ${rule}。`)),
  ].filter((line) => line !== false).join('\n');
}

export function renderRules(config: LorderConfig): string {
  if (config.delegation.strategy === 'adaptive') return renderAdaptiveRules(config);

  const t = translator(config.ruleLanguage);
  const { delegation: { level, domains, thresholds }, review, contracts, guardrails, workers } = config;
  const status = (enabled: boolean) => enabled ? t('enabled', '启用') : t('disabled', '停用');
  const projectName = ruleValue(config.projectName);
  const contractKeys = Object.keys(contractRules) as (keyof typeof contractRules)[];
  const pluginList = workers.codex.disabledPlugins.map(ruleValue).join(', ');

  return [
    t('# Lorder delegation rules', '# Lorder 委派规则'),
    '',
    t(`Project ${projectName} · Delegation level **${level}**`, `项目 ${projectName} · 委派档位 **${level}**`),
    '',
    t('## Task routing', '## 任务分工'),
    '',
    t('The commander defines the scope and accepts the result. Route implementation by task domain.',
      '主控负责明确任务范围并验收结果。按任务领域决定由谁实施。'),
    ...DOMAIN_KEYS.map((key) => `- ${t(...domainLabels[key])} · ${t(...routeLabels[domains[key]])}`),
    '',
    t('Commander routes allow direct changes within the line limit. Worker routes delegate implementation. For automatic routes, make small, clearly scoped edits directly and delegate larger or uncertain changes.',
      '分配给主控的任务可在行数上限内直接修改。分配给工兵的任务由工兵实施。自动分配时，范围明确的小改动可直接完成，较大或范围不清楚的改动交给工兵。'),
    '',
    t('## Delegation thresholds', '## 委派阈值'),
    '',
    t(`- Direct edits may change up to ${thresholds.maxDirectEditLines} lines. A limit of 0 disables direct edits.`,
      `- 主控最多直接修改 ${thresholds.maxDirectEditLines} 行。上限为 0 时，全部编辑交给工兵。`),
    t(`- Delegate a read-only inspection when investigation spans ${thresholds.inspectTriggerFiles} files or more.`,
      `- 排查涉及 ${thresholds.inspectTriggerFiles} 个及以上文件时，先交给工兵做只读排查。`),
    t(`- Limit inspection summaries to ${thresholds.inspectMaxSummaryLines} lines.`,
      `- 排查摘要最多 ${thresholds.inspectMaxSummaryLines} 行。`),
    t(`- Hand off a failed direct edit after at most ${thresholds.maxRetryAttemptsBeforeHandoff} retries.`,
      `- 直接修改失败后最多重试 ${thresholds.maxRetryAttemptsBeforeHandoff} 次，然后交给工兵。`),
    t('- Batch related small changes into one worker brief whenever possible to avoid repeated cold starts.',
      '- 多个相关小改动尽量合并为一张任务单一次派发，避免反复冷启动。'),
    t('- Reuse the same worker session for follow-ups on the same task (`--mode resume --session <id>`, adding `--resume-write` when moving from `inspect` to edits). Start a fresh session for independent `review`, unrelated modules, parallel work, or a stalled session.',
      '- 同一任务线的后续操作默认复用原会话（`--mode resume --session <id>`；`inspect` 转为写入时加 `--resume-write`）。独立 `review`、跨无关模块、并行任务或跑偏重来时必须新开会话。'),
    '',
    t('## Pre-delivery review', '## 交付前审查'),
    '',
    review.enabled
      ? t('- Require a read-only review before delivery whenever any of the following triggers applies.',
        '- 满足下列任一条件时，交付前须做只读审查。')
      : t('- Automatic review is disabled. The configured criteria are listed below.',
        '- 自动审查已停用。当前配置的审查条件如下。'),
    t(`- Changed files ≥ ${review.minFilesChanged}.`, `- 改动文件数 ≥ ${review.minFilesChanged}。`),
    t(`- Net changed lines ≥ ${review.minNetLinesChanged}.`, `- 净改动行数 ≥ ${review.minNetLinesChanged}。`),
    t(`- Critical paths trigger review (${status(review.requireOnCriticalPaths)}).`,
      `- 关键路径触发审查（${status(review.requireOnCriticalPaths)}）。`),
    t(`- Review rounds are capped at ${review.maxRounds}.`, `- 审查最多 ${review.maxRounds} 轮。`),
    '',
    t('## Worker contract', '## 工兵任务约定'),
    '',
    ...contractKeys.map((key) => t(
      `- ${contractRules[key][0]} (${status(contracts[key])}).`,
      `- ${contractRules[key][1]}（${status(contracts[key])}）。`,
    )),
    '',
    t('## Guardrails', '## 运行约束'),
    '',
    t(`- Use the \`${guardrails.serviceTier}\` service tier.`, `- 使用 \`${guardrails.serviceTier}\` 服务档位。`),
    guardrails.disableHeavyDesktopPlugins
      ? t('- Disable heavy desktop plugins for workers.', '- 工兵运行时禁用重型桌面插件。')
      : t('- Heavy desktop plugins are allowed.', '- 工兵可以使用重型桌面插件。'),
    t(`- Codex plugins covered by this restriction (${pluginList || 'none'}).`,
      `- 此约束涵盖的 Codex 插件（${pluginList || '无'}）。`),
    guardrails.worktreeIsolation
      ? t(...parallelEdits)
      : t('- Workers may edit in the current worktree.', '- 工兵可以在当前工作树中编辑。'),
    guardrails.forbidEscalationXhigh
      ? t('- Cap escalation effort at `high`.', '- 升级时思考强度最高为 `high`。')
      : t('- Escalation may use `xhigh` when configured.', '- 升级时可以使用配置中的 `xhigh`。'),
    '',
    t('## Worker selection', '## 工兵选择'),
    '',
    t(`Use \`${config.defaultWorker}\` as the default worker.`, `默认工兵为 \`${config.defaultWorker}\`。`),
    ...WORKER_ADAPTER_IDS.map((id) => {
      const worker = workers[id];
      const standard = `${ruleValue(worker.defaultModel)} / \`${worker.defaultEffort}\``;
      const escalation = `${ruleValue(worker.escalationModel)} / \`${worker.escalationEffort}\``;
      return t(`- \`${id}\` (${status(worker.enabled)}). Default ${standard}. Escalation ${escalation}.`,
        `- \`${id}\`（${status(worker.enabled)}）。默认 ${standard}，升级 ${escalation}。`);
    }),
  ].join('\n');
}

export function ruleDescription(language: RuleLanguage): string {
  return translator(language)('Lorder rules for delegation, worker tasks, and review.', 'Lorder 的任务委派、工兵执行和审查规则。');
}

function workerSkillHeader(language: RuleLanguage): string[] {
  const t = translator(language);
  const description = t('Prepare a worker brief and invoke Lorder for implementation, inspection, or review.',
    '编写工兵任务单，并通过 Lorder 执行修改、排查或审查。');

  return [
    '---',
    'name: lorder-worker',
    `description: ${JSON.stringify(description)}`,
    '---',
    '',
    t('# Lorder worker', '# Lorder 工兵'),
    '',
  ];
}

export function isLorderWorkerSkill(content: string): boolean {
  const normalized = content.replace(/\r\n/g, '\n');
  return (['en', 'zh-CN'] as const).some(language => normalized.startsWith(workerSkillHeader(language).join('\n') + '\n'));
}

export function renderWorkerSkill(config: LorderConfig, { invokePrefix = 'lorder run' }: { invokePrefix?: string } = {}): string {
  const t = translator(config.ruleLanguage);
  const header = [
    ...workerSkillHeader(config.ruleLanguage),
    ...(config.guardrails.worktreeIsolation ? [t(...parallelEdits), ''] : []),
  ];

  if (config.delegation.strategy === 'adaptive') {
    return [
      ...header,
      t('Only the commander invokes workers. Workers must not delegate further. Respect the requested worker, model and permissions.',
        '仅主控调用工兵，工兵不得再次派工。遵守指定的工兵、模型和权限。'),
      '',
      adaptiveBrief(config),
      t('Use `--prompt` for short tasks. Only long briefs need `--prompt-file`. Choose one.',
        '短任务直接用 `--prompt`，长任务单才用 `--prompt-file`，两者选一。'),
      '',
      '```sh',
      `${invokePrefix} --mode exec --workdir "." --prompt "${t('Task and acceptance criteria', '任务和验收要求')}"`,
      `${invokePrefix} --mode exec --workdir "." --prompt-file "brief.md"`,
      '```',
      '',
      t('- Use `--mode inspect --prompt "..."` for read-only investigation and `--mode review` for independent read-only review of changes. Review plans only on explicit request.',
        '- 只读排查用 `--mode inspect --prompt "..."`，独立只读审查改动用 `--mode review`。仅在用户明确要求时复核计划。'),
      t('- Continue with the same worker using `--mode resume --session <id> --prompt "..."`. Access is inherited and defaults to read-only for unknown sessions. Add `--resume-write` only with explicit authorization to enable writes.',
        '- 同一工兵用 `--mode resume --session <id> --prompt "..."` 续跑，继承原权限。未知会话默认只读，仅在明确授权转为可写时添加 `--resume-write`。'),
    ].join('\n');
  }

  return [
    ...header,
    t('## Five-part brief', '## 五要素任务单'),
    '',
    config.contracts.requireFivePartBrief
      ? t('Include all five parts in every worker brief.', '每份工兵任务单都须包含以下五项。')
      : t('Use this template when the task benefits from a structured brief.', '需要结构化说明时，可以使用以下模板。'),
    '',
    t('1. **Objective.** State the task and what success looks like.', '1. **目标。** 说明要完成的任务和成功标准。'),
    t('2. **Context.** Identify the relevant behavior, evidence, and entry points.', '2. **背景。** 指明相关行为、证据和入口。'),
    t('3. **Scope and constraints.** List the files the worker may read or edit and the constraints that apply.',
      '3. **范围与约束。** 列出允许读写的文件，以及需要遵守的限制。'),
    t('4. **Deliverables.** Specify the required changes or findings and the expected format.',
      '4. **交付物。** 说明需要提交哪些修改或发现，以及交付格式。'),
    t('5. **Verification and handoff.** State what to verify and how to report results and blockers.',
      '5. **验证与交接。** 写清验证要求，以及如何报告结果和阻塞。'),
    '',
    t('## Invoke the worker', '## 调用工兵'),
    '',
    t('Batch related small changes into one brief when possible. Use `--prompt` for short tasks, or save longer briefs to `brief.md` and pass `--prompt-file "brief.md"`.',
      '多个相关小改动尽量打包为一张任务单一次派发。短任务直接用 `--prompt`，长任务单保存为 `brief.md` 后传 `--prompt-file "brief.md"`。'),
    '',
    '```sh',
    `${invokePrefix} --mode exec --workdir "." --prompt "${t('Task and acceptance criteria', '任务和验收要求')}"`,
    `${invokePrefix} --mode exec --workdir "." --prompt-file "brief.md"`,
    '```',
    '',
    t('- Use `--mode inspect` for read-only investigation and `--mode review` for an independent read-only check of changes (always a fresh session, never resuming the implementer).',
      '- 只读排查用 `--mode inspect`，独立只读改动审查用 `--mode review`（审查必须新开会话，不要复用刚写代码的会话）。'),
    t('- Reuse the previous session for same-task follow-ups with `--mode resume --session <id> --prompt "..."`. Access is inherited; add `--resume-write` when escalating an `inspect` session to edits. Start a fresh session for unrelated modules, parallel work, or a stalled session (at least 2 failed retries).',
      '- 同一任务线的返工、追改或 `inspect` 转写入，复用原会话 `--mode resume --session <id> --prompt "..."`（自动继承原权限；`inspect` 转为写入时加 `--resume-write`）。跨无关模块、并行任务或返工 ≥2 轮跑偏时必须新开会话。'),
  ].join('\n');
}
