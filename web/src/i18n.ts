import type {
  DelegationLevel,
  DelegationStrategy,
  DomainKey,
  EffortLevel,
  HostTarget,
  PresetLevel,
  RouteTarget,
  RuleLanguage,
  ServiceTier,
  WorkerAdapterId,
} from '../../src/config/schema.js';
import type { PresetRecord } from '../../src/presets/index.js';
import type { DoctorReport, ToolCheck } from '../../src/runner/types.js';

export type UiLocale = 'en' | 'zh-CN';

export interface UiDictionary {
  appTitle: string;
  appSubtitle: string;
  projectNameLabel: string;
  uiLangLabel: string;
  saveOnly: string;
  saveAndCompile: string;
  saving: string;
  compiling: string;
  unsavedChanges: string;
  syncedOnDisk: string;
  notInitializedYet: string;
  configPathLabel: string;
  loadingText: string;
  navAriaLabel: string;
  sections: {
    delegation: string;
    presets: string;
    workers: string;
    preview: string;
    doctor: string;
  };
  presets: {
    heading: string;
    empty: string;
    unavailable: string;
    active: string;
    activeStatus: (id: string) => string;
    noActive: string;
    apply: string;
    delete: string;
    replaceDraft: string;
    auditHeading: string;
    auditRefresh: string;
    auditChecking: string;
    auditUnavailable: string;
    auditPassed: string;
    auditFailed: string;
    auditExpected: string;
    auditObserved: string;
    auditChecks: Partial<Record<string, string>>;
    formHeading: string;
    id: string;
    idHint: string;
    duplicateId: string;
    overwrite: string;
    overwritten: (name: string) => string;
    name: string;
    description: string;
    commanderHost: string;
    commanderModel: string;
    commanderModelHint: string;
    commanderEffort: string;
    antigravityPlugin: string;
    antigravityPlugins: Record<PresetRecord['activation']['antigravityPlugin'], string>;
    codexRole: string;
    codexRoles: Record<PresetRecord['activation']['codexRole'], string>;
    codexConfigModel: string;
    codexConfigEffort: string;
    noOverride: string;
    workerConflict: string;
    save: string;
    saved: (id: string) => string;
    applied: (id: string) => string;
    deleted: (id: string) => string;
  };
  delegation: {
    strategyHeading: string;
    strategies: Record<DelegationStrategy, string>;
    adaptiveLead: string;
    strictShortcut: string;
    adaptiveBrief: string;
    heading: string;
    lead: string;
    sliderLabel: string;
    customBadge: string;
    presetActiveBadge: string;
    splitTitle: string;
    commanderShare: string;
    workerShare: string;
    autoShare: string;
    summaryTitle: string;
    formatCustomSummary: (
      counts: { commander: number; worker: number; auto: number },
      thresholds: { maxDirectEditLines: number; inspectTriggerFiles: number; inspectMaxSummaryLines: number; maxRetryAttemptsBeforeHandoff: number },
    ) => string;
    domainsHeading: string;
    thresholdsHeading: string;
    reviewHeading: string;
    contractsHeading: string;
    presets: Record<PresetLevel, { name: string; ratio: string; summary: string }>;
    levelLabels: Record<DelegationLevel, string>;
    routes: Record<RouteTarget, string>;
    domains: Record<DomainKey, { label: string; hint: string }>;
    thresholds: {
      maxDirectEditLines: { label: string; hint: string };
      inspectTriggerFiles: { label: string; hint: string };
      inspectMaxSummaryLines: { label: string; hint: string };
      maxRetryAttemptsBeforeHandoff: { label: string; hint: string };
    };
    review: {
      enabled: string;
      minFilesChanged: string;
      minNetLinesChanged: string;
      requireOnCriticalPaths: string;
      maxRounds: string;
    };
    contracts: {
      requireFivePartBrief: string;
      forbidRedundantNullChecks: string;
      forbidSilentTryCatch: string;
      forbidDualWriteCompatSwitches: string;
      forbidUnrequestedDepsOrCommits: string;
      enforceCrossFileImpactScan: string;
    };
  };
  workers: {
    heading: string;
    lead: string;
    defaultWorkerLabel: string;
    enabledLabel: string;
    defaultModelLabel: string;
    escalationModelLabel: string;
    modelPresetLabel: string;
    modelCustomOption: string;
    customModelInputPlaceholder: string;
    defaultEffortLabel: string;
    escalationEffortLabel: string;
    binaryPathLabel: string;
    binaryPathPlaceholder: string;
    customCommandLabel: string;
    customCommandPlaceholder: string;
    customArgsLabel: string;
    customArgsHint: string;
    customMissingCommandWarning: string;
    guardrailsHeading: string;
    serviceTierLabel: string;
    disableHeavyDesktopPlugins: string;
    worktreeIsolation: string;
    forbidEscalationXhigh: string;
    workerNames: Record<WorkerAdapterId, string>;
    efforts: Record<EffortLevel, string>;
    serviceTiers: Record<ServiceTier, string>;
  };
  preview: {
    heading: string;
    lead: string;
    ruleLanguageLabel: string;
    ruleLanguages: Record<RuleLanguage, string>;
    exportHostsLabel: string;
    hostTablistLabel: string;
    hosts: Record<HostTarget, string>;
    compileNow: string;
    lastWrittenTitle: string;
    emptyPreview: string;
    bytesUnit: string;
  };
  doctor: {
    heading: string;
    lead: string;
    rerunButton: string;
    checking: string;
    platformLabel: string;
    checkedAtLabel: string;
    ready: string;
    unavailable: string;
    sourceLabel: string;
    executableLabel: string;
    versionLabel: string;
    detailsLabel: string;
    sources: Record<ToolCheck['source'], string>;
    toolNames: Record<'node' | 'git' | keyof DoctorReport['workers'], string>;
  };
  messages: {
    savedOk: string;
    compiledOk: string;
    doctorFailed: string;
  };
}

export const dictionaries: Record<UiLocale, UiDictionary> = {
  en: {
    appTitle: 'Lorder',
    appSubtitle: 'Commander & Worker Delegation Console',
    projectNameLabel: 'Project name',
    uiLangLabel: 'Console language',
    saveOnly: 'Save project draft',
    saveAndCompile: 'Save & compile draft',
    saving: 'Saving...',
    compiling: 'Compiling...',
    unsavedChanges: 'Unsaved changes',
    syncedOnDisk: 'Synced on disk',
    notInitializedYet: 'Draft (not written to disk yet)',
    configPathLabel: 'Config path',
    loadingText: 'Loading Lorder workspace configuration...',
    navAriaLabel: 'Console sections',
    sections: {
      delegation: 'Delegation & Rules',
      presets: 'Presets',
      workers: 'Workers & Guardrails',
      preview: '4-Host Preview & Compile',
      doctor: 'Environment Doctor',
    },
    presets: {
      heading: 'Saved presets',
      empty: 'Save the current configuration to create your first preset.',
      unavailable: 'Preset list unavailable.',
      active: 'Active',
      activeStatus: (id) => `Active preset: ${id}`,
      noActive: 'No active preset',
      apply: 'Apply preset',
      delete: 'Delete',
      replaceDraft: 'Applying a preset replaces your unsaved configuration changes.',
      auditHeading: 'Machine audit',
      auditRefresh: 'Re-run machine audit',
      auditChecking: 'Checking...',
      auditUnavailable: 'Machine audit unavailable.',
      auditPassed: 'Passed',
      auditFailed: 'Needs attention',
      auditExpected: 'Expected',
      auditObserved: 'Observed',
      auditChecks: {
        antigravityPlugins: 'Antigravity plugins',
        codexConfig: 'Codex model settings',
        codexAgentsMd: 'Codex AGENTS.md role',
        lorderWorkerSkill: 'Lorder worker skill',
        activeConfigSync: 'Active configuration sync',
        antiRecursion: 'Delegation recursion',
      },
      formHeading: 'Save current configuration as a preset',
      id: 'Preset ID',
      idHint: 'Choose a new ID starting with a letter or number. Dots, underscores and hyphens are also allowed.',
      duplicateId: 'ID already exists. Choose a new ID or use Overwrite preset to update and apply the active preset.',
      overwrite: 'Overwrite preset',
      overwritten: (name) => `Overwrote and applied preset “${name}”.`,
      name: 'Preset name',
      description: 'Description (optional)',
      commanderHost: 'Commander host',
      commanderModel: 'Commander model',
      commanderModelHint: 'Leave model and effort blank to keep current settings. Explicit choices apply to Codex and are recorded for reference on other hosts.',
      commanderEffort: 'Commander reasoning effort',
      antigravityPlugin: 'Antigravity plugin',
      antigravityPlugins: { lorder: 'Lorder', 'legacy-codex-commander': 'Legacy Codex Commander', disabled: 'Disabled' },
      codexRole: 'Codex role',
      codexRoles: { commander: 'Commander', worker: 'Worker', none: 'None' },
      codexConfigModel: 'Codex model override (optional)',
      codexConfigEffort: 'Codex reasoning effort override (optional)',
      noOverride: 'Keep current setting',
      workerConflict: 'Select a commander host that differs from the default worker.',
      save: 'Save preset',
      saved: (id) => `Saved preset ${id}.`,
      applied: (id) => `Applied preset ${id}.`,
      deleted: (id) => `Deleted preset ${id}.`,
    },
    delegation: {
      strategyHeading: 'Delegation strategy',
      strategies: { adaptive: 'Adaptive', strict: 'Strict' },
      adaptiveLead: 'Handle simple tasks directly. Delegate complex, parallelizable or long-running work. Domains and file or line counts do not trigger delegation or review. Critical changes can trigger an independent read-only review.',
      strictShortcut: 'Choose a preset below to switch to strict mode. The saved level is inactive.',
      adaptiveBrief: 'Cover all five points in the brief without requiring separate sections',
      heading: 'Delegation Balance & Guardrails',
      lead: 'Move the 4-level slider to balance Commander focus against Worker execution, or adjust any domain or threshold directly.',
      sliderLabel: 'Delegation preset level',
      customBadge: 'Custom',
      presetActiveBadge: 'Strict presets',
      splitTitle: 'Estimated domain split',
      commanderShare: 'Commander',
      workerShare: 'Worker',
      autoShare: 'Auto',
      summaryTitle: 'Active policy summary',
      formatCustomSummary: (counts, thresholds) =>
        `Custom: ${counts.commander} Commander / ${counts.worker} Worker / ${counts.auto} Auto · <=${thresholds.maxDirectEditLines} lines direct, inspect @ ${thresholds.inspectTriggerFiles} files (${thresholds.inspectMaxSummaryLines}L cap), handoff @ ${thresholds.maxRetryAttemptsBeforeHandoff}.`,
      domainsHeading: 'Engineering Domain Routing (6 Domains)',
      thresholdsHeading: 'Anti-Skew Thresholds',
      reviewHeading: 'Pre-Delivery Review Gate',
      contractsHeading: 'Brief & Anti-Over-Engineering Contracts',
      presets: {
        L1: {
          name: 'L1 · Assist',
          ratio: '~80:20',
          summary: 'Commander writes core code and frontend state; workers handle tests, refactors, and long-running batches.',
        },
        L2: {
          name: 'L2 · Balanced',
          ratio: '~50:50',
          summary: 'Commander owns brief design, UI/UX visuals, small edits (<=20 lines), and review; workers own backend, frontend logic, scripts, and tests.',
        },
        L3: {
          name: 'L3 · Aggressive',
          ratio: '~25:75',
          summary: 'Commander stays light on architecture, brief writing, and <=10-line edits; workers drive implementation and 2+ file inspect reads.',
        },
        L4: {
          name: 'L4 · Commander-Only',
          ratio: '~10:90',
          summary: 'Commander writes specs, verifies diffs, and accepts output; all 6 engineering domains route directly to workers.',
        },
      },
      levelLabels: {
        L1: 'L1 · Assist (~80:20)',
        L2: 'L2 · Balanced (~50:50)',
        L3: 'L3 · Aggressive (~25:75)',
        L4: 'L4 · Commander-Only (~10:90)',
        custom: 'Custom',
      },
      routes: {
        commander: 'Commander',
        worker: 'Worker',
        auto: 'Auto',
      },
      domains: {
        backendAndAlgorithms: {
          label: 'Backend & Algorithms',
          hint: 'APIs, services, data models, core algorithms, and CLI pipelines.',
        },
        frontendLogicAndState: {
          label: 'Frontend Logic & State',
          hint: 'Component skeletons, stores, hooks, validation, and typed API clients.',
        },
        frontendVisualAndMotion: {
          label: 'Frontend Visual & Motion',
          hint: 'Layout structure, typography, color tokens, CSS polish, and browser checks.',
        },
        docsAndDataScripts: {
          label: 'Docs & Data Scripts',
          hint: 'Export pipelines, document formatters, charts, and batch data scripts.',
        },
        testsAndRefactoring: {
          label: 'Tests & Refactoring',
          hint: 'Unit/integration suites, regression fixes, and multi-file refactoring.',
        },
        remoteAndLongBatch: {
          label: 'Remote & Long Batches',
          hint: 'Packaged remote execution scripts, migrations, and long-running jobs.',
        },
      },
      thresholds: {
        maxDirectEditLines: {
          label: 'Max direct Commander edit (lines)',
          hint: 'Edits larger than this go straight to a worker.',
        },
        inspectTriggerFiles: {
          label: 'Read-only inspect trigger (files)',
          hint: 'Reading this many files triggers worker inspect instead of serial reads.',
        },
        inspectMaxSummaryLines: {
          label: 'Inspect summary cap (lines)',
          hint: 'Maximum structured summary lines returned to Commander context.',
        },
        maxRetryAttemptsBeforeHandoff: {
          label: 'Retries before handoff',
          hint: 'Failed Commander edits beyond this count hand off immediately.',
        },
      },
      review: {
        enabled: 'Enable automatic read-only review before delivery',
        minFilesChanged: 'Trigger at files changed',
        minNetLinesChanged: 'Trigger at net lines changed',
        requireOnCriticalPaths: 'Always review concurrency, I/O, process, and auth/security paths',
        maxRounds: 'Max review rounds',
      },
      contracts: {
        requireFivePartBrief: 'Require 5-part structured worker brief',
        forbidRedundantNullChecks: 'Forbid redundant null/type checks on validated inputs',
        forbidSilentTryCatch: 'Forbid silent try/catch blocks swallowing errors',
        forbidDualWriteCompatSwitches: 'Forbid dual-write compatibility toggles during refactors',
        forbidUnrequestedDepsOrCommits: 'Forbid unrequested dependency installs or git commits/pushes',
        enforceCrossFileImpactScan: 'Require cross-file impact scan before broad edits',
      },
    },
    workers: {
      heading: 'Workers, Models & Guardrails',
      lead: 'Choose a model preset or enter a model ID for Codex, Claude Code, Antigravity, or a custom CLI.',
      defaultWorkerLabel: 'Default active worker',
      enabledLabel: 'Adapter enabled',
      defaultModelLabel: 'Default model',
      escalationModelLabel: 'Escalation model',
      modelPresetLabel: 'Preset',
      modelCustomOption: 'Custom input...',
      customModelInputPlaceholder: 'Type any model ID (e.g. gpt-5.4, deepseek-r1)',
      defaultEffortLabel: 'Default reasoning effort',
      escalationEffortLabel: 'Escalation effort',
      binaryPathLabel: 'Binary path override (optional)',
      binaryPathPlaceholder: 'Leave blank for auto-detection',
      customCommandLabel: 'Custom executable or command',
      customCommandPlaceholder: 'e.g. node or ./scripts/my-worker.mjs',
      customArgsLabel: 'Args template (one token per line)',
      customArgsHint: 'Supported placeholders: {{mode}}, {{workdir}}, {{model}}, {{effort}}, {{sessionId}}, {{sandbox}}',
      customMissingCommandWarning: 'Specify a command before saving while the custom worker is enabled.',
      guardrailsHeading: 'Cost & Sandbox Guardrails',
      serviceTierLabel: 'Codex service tier',
      disableHeavyDesktopPlugins: 'Disable heavy desktop plugins during worker runs',
      worktreeIsolation: 'Enable --worktree isolation on concurrent edits',
      forbidEscalationXhigh: 'Cap escalation reasoning below xhigh',
      workerNames: {
        codex: 'OpenAI Codex CLI',
        'claude-code': 'Claude Code CLI',
        antigravity: 'Antigravity CLI (agy)',
        custom: 'Custom Local CLI',
      },
      efforts: {
        low: 'low',
        medium: 'medium',
        high: 'high',
        xhigh: 'xhigh',
      },
      serviceTiers: {
        default: 'default (standard billing)',
        flex: 'flex',
        priority: 'priority',
      },
    },
    preview: {
      heading: '4-Host Export Preview & Compiler',
      lead: 'Preview rules for Antigravity, Codex, Claude Code, and Cursor before writing them to disk.',
      ruleLanguageLabel: 'Exported rule language',
      ruleLanguages: {
        en: 'English (en)',
        'zh-CN': 'Simplified Chinese (zh-CN)',
      },
      exportHostsLabel: 'Target hosts',
      hostTablistLabel: 'Compiled host targets',
      hosts: {
        antigravity: 'Antigravity',
        codex: 'Codex',
        'claude-code': 'Claude Code',
        cursor: 'Cursor',
      },
      compileNow: 'Save & compile project draft',
      lastWrittenTitle: 'Latest compiled files',
      emptyPreview: 'Enable at least one export host to preview generated rules.',
      bytesUnit: 'bytes',
    },
    doctor: {
      heading: 'Local Environment Doctor',
      lead: 'Live executable and version checks on this machine. Uninstalled tools are reported honestly.',
      rerunButton: 'Re-run check',
      checking: 'Checking...',
      platformLabel: 'Platform',
      checkedAtLabel: 'Checked at',
      ready: 'Ready',
      unavailable: 'Not ready',
      sourceLabel: 'Source',
      executableLabel: 'Executable',
      versionLabel: 'Version',
      detailsLabel: 'Details',
      sources: {
        localappdata: 'LocalAppData',
        home: 'Home directory',
        path: 'PATH',
        configured: 'Configured',
        missing: 'Missing',
      },
      toolNames: {
        node: 'Node.js',
        git: 'Git',
        codex: 'Codex CLI',
        'claude-code': 'Claude Code CLI',
        antigravity: 'Antigravity CLI (agy)',
        custom: 'Custom Worker CLI',
      },
    },
    messages: {
      savedOk: 'Project draft saved. Changes have not been applied to the preset.',
      compiledOk: 'Project draft saved and compiled. Changes have not been applied to the preset. Files exported',
      doctorFailed: 'Failed to load environment diagnostics.',
    },
  },
  'zh-CN': {
    appTitle: 'Lorder',
    appSubtitle: '主控与工兵协同控制台',
    projectNameLabel: '项目名称',
    uiLangLabel: '界面语言',
    saveOnly: '保存项目草稿',
    saveAndCompile: '保存并编译草稿',
    saving: '保存中...',
    compiling: '编译中...',
    unsavedChanges: '有未保存改动',
    syncedOnDisk: '已与磁盘同步',
    notInitializedYet: '草稿状态（尚未落盘）',
    configPathLabel: '配置文件路径',
    loadingText: '正在加载 Lorder 工作区配置...',
    navAriaLabel: '控制台模块导航',
    sections: {
      delegation: '委派与规则',
      presets: '预设',
      workers: '工兵、模型与护栏',
      preview: '多宿主预览与编译',
      doctor: '本地环境体检',
    },
    presets: {
      heading: '已保存的预设',
      empty: '将当前配置保存为第一个预设。',
      unavailable: '暂时无法读取预设列表。',
      active: '已激活',
      activeStatus: (id) => `当前预设：${id}`,
      noActive: '未选择预设',
      apply: '切换并应用',
      delete: '删除',
      replaceDraft: '应用预设会覆盖尚未保存的配置改动。',
      auditHeading: '本机自检',
      auditRefresh: '重新检查本机配置',
      auditChecking: '检查中…',
      auditUnavailable: '暂时无法读取本机自检结果。',
      auditPassed: '通过',
      auditFailed: '需处理',
      auditExpected: '预期',
      auditObserved: '实测',
      auditChecks: {
        antigravityPlugins: 'Antigravity 插件',
        codexConfig: 'Codex 模型配置',
        codexAgentsMd: 'Codex AGENTS.md 角色',
        lorderWorkerSkill: 'Lorder 工兵 Skill',
        activeConfigSync: '生效配置同步',
        antiRecursion: '委派递归检查',
      },
      formHeading: '将当前配置保存为预设',
      id: '预设 ID',
      idHint: '请填写新 ID，以字母或数字开头，可包含点、下划线和连字符。',
      duplicateId: 'ID 已存在。请换用新 ID，或点击「覆盖预设」更新并应用当前激活的预设。',
      overwrite: '覆盖预设',
      overwritten: (name) => `已覆盖并应用预设「${name}」。`,
      name: '预设名称',
      description: '说明（可选）',
      commanderHost: '主控宿主',
      commanderModel: '主控模型',
      commanderModelHint: '模型和思考深度留空时沿用本机设置。主控为 Codex 时，填写的值会随预设切换。其他主控仅记录所选值。',
      commanderEffort: '主控思考深度',
      antigravityPlugin: 'Antigravity 插件',
      antigravityPlugins: { lorder: 'Lorder', 'legacy-codex-commander': '旧版 Codex Commander', disabled: '禁用' },
      codexRole: 'Codex 角色',
      codexRoles: { commander: '主控', worker: '工兵', none: '无' },
      codexConfigModel: 'Codex 模型覆盖（可选）',
      codexConfigEffort: 'Codex 思考深度覆盖（可选）',
      noOverride: '沿用本机设置',
      workerConflict: '请选择与默认工兵不同的主控宿主。',
      save: '保存预设',
      saved: (id) => `已保存预设 ${id}。`,
      applied: (id) => `已应用预设 ${id}。`,
      deleted: (id) => `已删除预设 ${id}。`,
    },
    delegation: {
      strategyHeading: '委派策略',
      strategies: { adaptive: '按任务性质', strict: '严格模式' },
      adaptiveLead: '简单任务直接完成，复杂、可并行或长耗时任务交给工兵。任务领域、行数和文件数不触发委派或审查。关键路径可触发独立只读审查。',
      strictShortcut: '已保存的档位当前不生效。选择下方档位会切换到严格模式。',
      adaptiveBrief: '任务说明涵盖目标、背景、范围与约束、交付物和验证方式，无需分段',
      heading: '委派比例滑块与防偏科阈值',
      lead: '拖动 4 档滑块一键调整主控与工兵分工比例，或微调任意任务域和阈值自动进入 Custom 自定义模式。',
      sliderLabel: '工兵委派档位',
      customBadge: 'Custom（自定义）',
      presetActiveBadge: '严格模式预设',
      splitTitle: '任务域委派分布',
      commanderShare: '主控负责',
      workerShare: '工兵执行',
      autoShare: '按需自动',
      summaryTitle: '当前规则摘要',
      formatCustomSummary: (counts, thresholds) =>
        `自定义组合：${counts.commander} 主控 / ${counts.worker} 工兵 / ${counts.auto} 自动 · 单次直写 <=${thresholds.maxDirectEditLines} 行，读取 ${thresholds.inspectTriggerFiles} 个文件触发 inspect（摘要上限 ${thresholds.inspectMaxSummaryLines} 行），连续试错 ${thresholds.maxRetryAttemptsBeforeHandoff} 次转交工兵。`,
      domainsHeading: '6 大通用工程域路由',
      thresholdsHeading: '防偏科阈值',
      reviewHeading: '交付前只读审查门禁',
      contractsHeading: '任务单契约与反过度防御规约',
      presets: {
        L1: {
          name: 'L1 · 辅助档',
          ratio: '~80:20',
          summary: '主控主导核心编码与前端状态，工兵承担单元测试、重构与长时间批跑任务。',
        },
        L2: {
          name: 'L2 · 均衡档',
          ratio: '~50:50',
          summary: '主控聚焦拆单、UI 视觉、20 行内小改与验收；后端、前端逻辑、数据脚本与测试交由工兵。',
        },
        L3: {
          name: 'L3 · 积极档',
          ratio: '~25:75',
          summary: '主控仅处理架构定契约与 10 行内微调，2 个以上文件摸底即先派工兵 inspect。',
        },
        L4: {
          name: 'L4 · 纯指挥档',
          ratio: '~10:90',
          summary: '主控只负责规格定稿、Diff 核验与最终验收，全部 6 个工程域直接委派工兵。',
        },
      },
      levelLabels: {
        L1: 'L1 · 辅助档 (~80:20)',
        L2: 'L2 · 均衡档 (~50:50)',
        L3: 'L3 · 积极档 (~25:75)',
        L4: 'L4 · 纯指挥档 (~10:90)',
        custom: 'Custom（自定义）',
      },
      routes: {
        commander: '主控',
        worker: '工兵',
        auto: '自动',
      },
      domains: {
        backendAndAlgorithms: {
          label: '后端与算法',
          hint: '服务端接口、数据流、核心算法与命令行管线。',
        },
        frontendLogicAndState: {
          label: '前端逻辑与状态',
          hint: '组件骨架、状态管理、Hooks、表单校验与 API 类型封装。',
        },
        frontendVisualAndMotion: {
          label: '前端视觉与动效',
          hint: '页面布局、字体配色、CSS 样式打磨与浏览器交互验收。',
        },
        docsAndDataScripts: {
          label: '文档与数据脚本',
          hint: '文档导出排版、图表绘制、清洗转换与统计脚本。',
        },
        testsAndRefactoring: {
          label: '单测与重构',
          hint: '单元测试、集成回归、问题排查与跨文件批量重构。',
        },
        remoteAndLongBatch: {
          label: '远端与长耗时批跑',
          hint: '打包远端执行脚本、批量迁移与长时间运行任务。',
        },
      },
      thresholds: {
        maxDirectEditLines: {
          label: '主控小改直写上限（行）',
          hint: '超过该行数的代码改动直接委派工兵。',
        },
        inspectTriggerFiles: {
          label: '只读摸底 inspect 触发文件数',
          hint: '需连续读取达到该文件数时，先派工兵只读摸底。',
        },
        inspectMaxSummaryLines: {
          label: 'inspect 返回摘要上限（行）',
          hint: '限制工兵回传给主控的结构化结论行数，防止污染上下文。',
        },
        maxRetryAttemptsBeforeHandoff: {
          label: '连续试错止损次数',
          hint: '主控小改连续失败达到该次数后立即转交工兵接管。',
        },
      },
      review: {
        enabled: '交付前自动触发只读审查',
        minFilesChanged: '改动文件数阈值',
        minNetLinesChanged: '净改动行数阈值',
        requireOnCriticalPaths: '涉及并发、文件 I/O、子进程与安全校验时强制审查',
        maxRounds: '最大审查轮次',
      },
      contracts: {
        requireFivePartBrief: '派单强制包含五要素契约（目标/契约/边界/验收/禁项）',
        forbidRedundantNullChecks: '禁止对已校验入参重复判空或冗余 typeof 检查',
        forbidSilentTryCatch: '禁止无依据 try/catch 静默吞错返回默认值',
        forbidDualWriteCompatSwitches: '重构替换时禁止保留双写或冗余兼容开关',
        forbidUnrequestedDepsOrCommits: '禁止工兵擅自安装依赖或执行 git commit / push',
        enforceCrossFileImpactScan: '跨模块修改前强制扫描同类入口与调用影响面',
      },
    },
    workers: {
      heading: '工兵适配器、模型与防烧钱护栏',
      lead: '为 Codex、Claude Code、Antigravity 或自定义 CLI 选择模型预设，也可以直接输入模型 ID。',
      defaultWorkerLabel: '默认主工兵',
      enabledLabel: '启用此工兵',
      defaultModelLabel: '日常默认模型',
      escalationModelLabel: '疑难攻坚模型',
      modelPresetLabel: '快捷预设',
      modelCustomOption: '自定义手填...',
      customModelInputPlaceholder: '可输入任意模型名（如 gpt-5.4、deepseek-r1）',
      defaultEffortLabel: '日常思考深度',
      escalationEffortLabel: '攻坚思考深度',
      binaryPathLabel: '可执行文件路径覆盖（可选）',
      binaryPathPlaceholder: '留空则按环境自动探测',
      customCommandLabel: '自定义命令或脚本',
      customCommandPlaceholder: '例如 node 或 ./scripts/my-worker.mjs',
      customArgsLabel: '参数模板（每行一个参数）',
      customArgsHint: '可用占位符：{{mode}}、{{workdir}}、{{model}}、{{effort}}、{{sessionId}}、{{sandbox}}',
      customMissingCommandWarning: '启用自定义工兵时，保存前必须填写执行命令。',
      guardrailsHeading: '防烧钱与沙箱护栏',
      serviceTierLabel: 'Codex 计费档位',
      disableHeavyDesktopPlugins: '调度工兵时禁用重型桌面插件（防抢焦点与超时）',
      worktreeIsolation: '并行编辑时启用 --worktree 隔离',
      forbidEscalationXhigh: '禁止攻坚档位开启 xhigh 思考深度',
      workerNames: {
        codex: 'OpenAI Codex CLI',
        'claude-code': 'Claude Code CLI',
        antigravity: 'Antigravity CLI (agy)',
        custom: '自定义本地 CLI',
      },
      efforts: {
        low: 'low',
        medium: 'medium',
        high: 'high',
        xhigh: 'xhigh',
      },
      serviceTiers: {
        default: 'default（常规计费档）',
        flex: 'flex',
        priority: 'priority',
      },
    },
    preview: {
      heading: '多宿主规则预览与编译',
      lead: '预览 Antigravity、Codex、Claude Code 与 Cursor 的规则，确认后写入磁盘。',
      ruleLanguageLabel: '导出规则语言',
      ruleLanguages: {
        en: 'English (en)',
        'zh-CN': '简体中文 (zh-CN)',
      },
      exportHostsLabel: '启用导出宿主',
      hostTablistLabel: '编译目标宿主',
      hosts: {
        antigravity: 'Antigravity',
        codex: 'Codex',
        'claude-code': 'Claude Code',
        cursor: 'Cursor',
      },
      compileNow: '保存并编译项目草稿',
      lastWrittenTitle: '最近一次落盘产物',
      emptyPreview: '请至少选择一个导出宿主以预览编译结果。',
      bytesUnit: '字节',
    },
    doctor: {
      heading: '本地环境真实体检（Doctor）',
      lead: '真实探测本机可用命令与版本号；未安装的工具会如实显示未就绪。',
      rerunButton: '重新体检',
      checking: '体检中...',
      platformLabel: '运行平台',
      checkedAtLabel: '检测时间',
      ready: '已就绪',
      unavailable: '未就绪',
      sourceLabel: '探测来源',
      executableLabel: '路径',
      versionLabel: '版本',
      detailsLabel: '详情',
      sources: {
        localappdata: 'LocalAppData',
        home: '用户主目录',
        path: 'PATH',
        configured: '配置指定',
        missing: '未找到',
      },
      toolNames: {
        node: 'Node.js',
        git: 'Git',
        codex: 'Codex CLI',
        'claude-code': 'Claude Code CLI',
        antigravity: 'Antigravity CLI (agy)',
        custom: '自定义工兵 CLI',
      },
    },
    messages: {
      savedOk: '项目草稿已保存，改动尚未应用到预设。',
      compiledOk: '项目草稿已保存并编译，改动尚未应用到预设。导出文件数',
      doctorFailed: '加载环境体检信息失败。',
    },
  },
};
