# Lorder

[English](./README.md) | [简体中文](./README.zh-CN.md)

**Lorder** 是一个面向「主控 + 工兵」AI 研发工作流的单配置编译器、跨平台多工兵 CLI 运行器与中英双语本地控制台。

维护一份 `lorder.config.json`，或通过 Web 控制台调整配置，即可为 `antigravity`、`codex`、`claude-code` 和 `cursor` 四个主控宿主导出规则和 Skill。工兵运行器支持 `codex`、`claude-code`、`antigravity` 和 `custom` 四个适配器。

## 与 T3 Code / Orca 的互补定位

**T3 Code** 与 **Orca** 等开源桌面壳已经把多窗口聊天前端、Git Worktree 隔离和可视化 Diff 审批做得十分成熟。**Lorder 不重造重型桌面客户端或聊天壳**，而是聚焦于轻量、可组合的三件事，与你的原生 Agent 环境互补：

1. **单一配置源编译**。从一份经过校验的 `lorder.config.json` 为 Antigravity、Codex、Claude Code 和 Cursor 生成规则与 Skill。
2. **委派策略**。可按任务性质派工，也可指定领域分工和硬阈值。
3. **跨平台多工兵运行器**。可通过 Codex CLI、Claude Code CLI、Antigravity CLI（`agy`）或自定义命令运行 `exec`、`resume`、`inspect`、`review` 四种模式。

## 快速开始

### 环境要求

- **Node.js** `>= 22`（已在 Node `v26.13.1` 验证）
- **Git**（用于 `--worktree` 隔离与代码检查）
- 若需执行 `lorder run`，至少安装一个本地工兵 CLI（`codex`、`claude`、`agy` 或自定义命令）

### 安装与构建

```bash
npm install
npm run build
```

### 初始化、调参并编译导出

```bash
# 1. 生成默认配置 lorder.config.json（按任务性质派工、英文规则）
node dist/cli.js init

# 2. 启动中英双语本地 Web 控制台（默认 http://127.0.0.1:3855）
node dist/cli.js ui

# 3. 编译宿主规则到 ./dist/exports/
node dist/cli.js compile

# 4. 真实探测本机可用环境与工兵 CLI
node dist/cli.js doctor --json
```

完整配置字段可参考示例模板 [`lorder.config.example.json`](./lorder.config.example.json)。

## 委派策略

`lorder init` 默认将 `delegation.strategy` 设为 `adaptive`。简单明确的任务由主控直接完成，复杂、可并行或耗时长的任务交给工兵。领域分工、文件数和行数不会强制触发派工或审查。关键路径改动默认由独立工兵只读审查，仅在用户明确要求时复核计划。

用 `lorder init --level L2` 等命令显式指定档位时，启用 `strict`。未设置 `delegation.strategy` 的旧配置也沿用严格模式，按下表的领域分工和硬阈值执行。

| 档位 | 主控 : 工兵比例 | 主控直写上限 | 触发只读摸底 `inspect`（文件数 / 摘要上限） | 连续试错止损次数 | 适用场景 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **L1（辅助档）** | ~80 : 20 | 80 行 | 6 个文件 / 50 行 | 3 次 | 主控写核心实现，工兵承担单测、重构与长耗时批处理 |
| **L2（均衡档）** | ~50 : 50 | 20 行 | 3 个文件 / 30 行 | 1 次 | 主控负责拆单、UI 视觉、20 行内小改与验收，后端、前端逻辑、脚本与测试交工兵 |
| **L3（积极档）** | ~25 : 75 | 10 行 | 2 个文件 / 25 行 | 1 次 | 主控专注架构契约与 10 行内微调，2 个以上文件摸底优先派工兵 |
| **L4（纯指挥档）** | ~10 : 90 | 0 行 | 2 个文件 / 20 行 | 0 次 | 全部 6 个工程域直接委派工兵，主控只定规格、审 Diff 与验收 |
| **custom** | 自定义 | 自定义 | 自定义 | 自定义 | 领域分工和阈值的组合与四个预设档位均不匹配 |

### 6 个通用工程域

- `backendAndAlgorithms` — 服务端接口、数据流、核心算法与命令行管线
- `frontendLogicAndState` — 组件骨架、Hooks、状态管理、表单校验与 API 类型封装
- `frontendVisualAndMotion` — 布局、排版、配色 Token、CSS 细节与浏览器验收
- `docsAndDataScripts` — 文档导出排版、图表生成与数据清洗统计脚本
- `testsAndRefactoring` — 单元测试、集成回归、Bug 修复与跨文件重构
- `remoteAndLongBatch` — 远端执行打包脚本、迁移任务与长时间批跑作业

## CLI 命令参考

```text
lorder init [--config <path>] [--level L1|L2|L3|L4] [--lang en|zh-CN] [--force]
lorder compile [--config <path>] [--out <dir>]
lorder doctor [--config <path>] [--json]
lorder run --mode <exec|resume|inspect|review> [--worker codex|claude-code|antigravity|custom]
    [--workdir <dir>] [--prompt <text> | --prompt-file <path>] [--session <id> [--resume-write]]
    [--model <name>] [--effort low|medium|high|xhigh] [--escalation] [--worktree]
    [--context-file <path>] [--out-file <path>] [--config <path>] [--json]
lorder preset list [--presets-file <path>] [--json]
lorder preset status [--presets-file <path>] [--config <path>] [--json]
lorder preset save --id <id> --name <name> --commander <antigravity|codex|claude-code|cursor>
    [--commander-model <model>] [--commander-effort <effort>] [--description <text>]
    [--antigravity-plugin <mode>] [--codex-role <role>] [--codex-model <model>] [--codex-effort <effort>]
    [--config <path>] [--presets-file <path>] [--json]
lorder preset use <id> [--config <path>] [--out <dir>] [--presets-file <path>] [--json]
lorder preset delete <id> [--presets-file <path>] [--json]
lorder ui [--host <host>] [--port <port>] [--config <path>] [--out <dir>]
```

- `lorder ui` 默认监听 `127.0.0.1:3855`，可通过 `--port` 与 `--host` 按需覆盖。
- 短任务用 `--prompt`，长任务单用 `--prompt-file`，两者选一。`lorder run` 通过 UTF-8 `stdin` 将提示词传给工兵。
- 派工无需控制台常驻。工兵失败时最多返回 2,000 个字符的诊断信息，正常交付正文保留完整。切换主控后请在对应客户端新开会话，加载新角色规则。
- `exec` 允许编辑，`inspect` 和 `review` 只读。`--mode resume --session <id>` 继承同一工作目录、同一工兵、同一会话在 `LORDER_HOME/sessions` 下保存的权限。未知会话默认只读，仅在明确授权写入后才用 `--resume-write` 转为可写。
- Antigravity 在可写模式下自动批准工具调用。Claude Code 接收 `--effort` 参数，只读时用 `--tools Read,Grep,Glob` 限制工具。自定义命令需自行遵守 `LORDER_SANDBOX` 指定的权限。
- 在 Windows 下，`codex` 适配器会优先按修改时间检索 `%LOCALAPPDATA%\OpenAI\Codex\bin\*\codex.exe` 最新版本，再回退到 `PATH`；`exec` 与 `resume` 均使用 `-c sandbox_mode="..."`，并在传入工作区外 `--context-file` 时按需授予 `CodexSandboxUsers` 只读权限。

## 预设切换与本机自检

`lorder preset save` 将当前配置与主控宿主、模型、思考深度及激活设置一起保存。`list` 列出预设并标记当前激活项。`use <id>` 应用预设，写入生效配置、编译宿主产物，并更新本机的 Antigravity 插件和 Codex 角色设置。`status` 检查本机状态，`delete <id>` 删除未激活的预设。

激活预设时默认保留当前主控模型。用 `preset save --commander codex` 保存预设时，可显式指定 `--commander-model` 或 `--commander-effort`，在激活时切换模型或调整思考深度。若同时指定 `--codex-model` 或 `--codex-effort`，Codex 优先采用对应的覆盖值。发布或本机自检失败时，Lorder 会尝试还原此前的状态。

控制台的「保存项目草稿」和「保存并编译草稿」均保留原来的全局生效配置。点击「覆盖预设」会将编辑内容应用到按钮标出的当前预设，保留名称、主控设置及激活选项。应用和自检通过后才更新预设。要保留两个版本，请用新 ID 另存。直接在项目目录运行 CLI 时，项目配置仍优先于全局配置。

同仓库并行编辑需要隔离时，给 Codex 工兵显式传入 `--mode exec --worktree`。其他工兵请使用独立目录或串行编辑。单次任务不会自动创建工作树。

## 导入宿主产物

运行 `node dist/cli.js compile` 后，产物会写入 `./dist/exports/`（可用 `--out <dir>` 覆盖）：

### 1. Antigravity

输出目录 `dist/exports/antigravity/`：
- `plugin.json`
- `rules/AGENTS.md`
- `skills/lorder-worker/SKILL.md`

可将 `antigravity/` 目录作为本地插件接入 Antigravity，或按需同步 `rules/AGENTS.md` 与 `skills/lorder-worker/SKILL.md`。

### 2. Codex

输出目录 `dist/exports/codex/` 包含以下文件。

- `AGENTS.md`（规则位于 `<!-- LORDER:START -->` 与 `<!-- LORDER:END -->` 之间）
- `.codex/skills/lorder-worker/SKILL.md`

将标记中的规则区块合并到项目根目录的 `AGENTS.md`，并将 Skill 复制到项目的 `.codex/skills/` 目录。

### 3. Claude Code

输出目录 `dist/exports/claude-code/`：
- `CLAUDE.md`（规则正文严格包裹在 `<!-- LORDER:START -->` 与 `<!-- LORDER:END -->` 标记内）
- `.claude/skills/lorder-worker/SKILL.md`

将 `CLAUDE.md` 中的标记区块合并到项目根目录 `CLAUDE.md`，并将 `.claude/skills/lorder-worker/SKILL.md` 复制到项目的 `.claude/skills/` 下即可生效。

### 4. Cursor

输出目录 `dist/exports/cursor/`：
- `.cursor/rules/lorder.mdc`（包含 `alwaysApply: true` 前置 YAML 元数据）

将 `.cursor/rules/lorder.mdc` 复制到项目 `.cursor/rules/` 目录即可自动加载。

## Web 控制台能力

执行 `node dist/cli.js ui` 打开本地控制台：
- **委派策略与规则**。可选择策略、配置审查和工兵约定，也可在严格模式下选择档位、调整领域分工和阈值。
- **预设**。切换已保存的主控与工兵配置，检查本机的角色和委派冲突。
- **工兵、模型与护栏**。四个适配器均支持选择模型预设或手动输入模型 ID。可设置计费档位、桌面插件、`--worktree` 隔离和攻坚思考深度上限。
- **多宿主预览与编译**。实时预览 Antigravity、Codex、Claude Code 和 Cursor 的中英文产物，确认后保存配置并编译。
- **本地环境体检（Doctor）**。探测 Node、Git、Codex、Claude Code、Antigravity CLI（`agy`）与自定义命令的可用状态和版本号。
- **中英双语切换**：右上角随时一键切换 `EN` / `中文`。

## 开发与测试

```bash
npm run typecheck
npm run build
npm test
```

## 开源协议

[MIT](./LICENSE)
