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

export function renderRules(config: LorderConfig): string {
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
      ? t('- Use an isolated Git worktree for worker edits.', '- 工兵在独立的 Git 工作树中编辑。')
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

export function renderWorkerSkill(config: LorderConfig): string {
  const t = translator(config.ruleLanguage);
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
    t('From the project directory, save the brief to `brief.md` and run the command using the default worker.',
      '在项目目录下将任务单保存为 `brief.md`，然后运行命令调用默认工兵。'),
    '',
    '```sh',
    'lorder run --mode exec --workdir "." --prompt-file "brief.md"',
    '```',
    '',
    t('Use `inspect` for read-only investigation and `review` for a read-only check of changes. To continue a session, use `--mode resume --session-id <id>` with the session ID from the previous run.',
      '只读排查使用 `inspect`，只读检查改动使用 `review`。继续已有会话时，使用 `--mode resume --session-id <id>` 并填入上一次运行返回的会话 ID。'),
  ].join('\n');
}
