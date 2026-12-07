# Lorder

[English](./README.md) | [简体中文](./README.zh-CN.md)

**Lorder** 是一个面向「主控 + 工兵」AI 研发工作流的单配置编译器、跨平台多工兵 CLI 运行器与中英双语本地控制台。

无需手工在多个编辑器和 Agent 宿主之间来回同步规则：只需维护一份 `lorder.config.json`（或在本地网页控制台拖动 4 档委派滑块），即可一键确定性编译输出 **Antigravity**、**Claude Code**、**Cursor** 三套规则与 Skill，并跨平台调度 **OpenAI Codex CLI**、**Claude Code CLI** 或任意 **自定义本地 CLI 工兵**。

## 与 T3 Code / Orca 的互补定位

**T3 Code** 与 **Orca** 等开源桌面壳已经把多窗口聊天前端、Git Worktree 隔离和可视化 Diff 审批做得十分成熟。**Lorder 不重造重型桌面客户端或聊天壳**，而是聚焦于轻量、可组合的三件事，与你的原生 Agent 环境互补：

1. **单一配置源编译**：一份严格校验的 `lorder.config.json`，跨宿主确定性导出三套对齐的规则与 Skill。
2. **4 档委派滑块（`L1`–`L4` + `custom`）**：精准控制主控的上下文轻重、6 个通用工程域的归属，以及防偏科阈值与交付前审查门禁。
3. **跨平台多工兵运行器**：统一封装 `exec`、`resume`、`inspect`、`review` 四种模式，通过 UTF-8 `stdin` 传参避开 Windows 命令行长度限制，统一适配 `codex`、`claude-code` 与 `custom` 本地命令。

## 快速开始

### 环境要求

- **Node.js** `>= 22`（已在 Node `v26.13.1` 验证）
- **Git**（用于 `--worktree` 隔离与代码检查）
- 若需执行 `lorder run`，至少安装一个本地工兵 CLI（`codex`、`claude` 或自定义命令）

### 安装与构建

```bash
npm install
npm run build
```

### 初始化、调参并编译导出

```bash
# 1. 生成默认配置 lorder.config.json（默认 L2 均衡档、英文规则）
node dist/cli.js init

# 2. 启动中英双语本地 Web 控制台（默认 http://127.0.0.1:3855）
node dist/cli.js ui

# 3. 编译输出三宿主规则到 ./dist/exports/
node dist/cli.js compile

# 4. 真实探测本机可用环境与工兵 CLI
node dist/cli.js doctor --json
```

完整配置字段可参考示例模板 [`lorder.config.example.json`](./lorder.config.example.json)。

## 4 档委派滑块（`L1`–`L4` 与 `custom`）

| 档位 | 主控 : 工兵比例 | 主控直写上限 | 触发只读摸底 `inspect`（文件数 / 摘要上限） | 连续试错止损次数 | 适用场景 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **L1（辅助档）** | ~80 : 20 | 80 行 | 6 个文件 / 50 行 | 3 次 | 主控写核心实现，工兵承担单测、重构与长耗时批处理 |
| **L2（均衡档）** *(默认)* | ~50 : 50 | 20 行 | 3 个文件 / 30 行 | 1 次 | 主控负责拆单、UI 视觉、20 行内小改与验收；后端、前端逻辑、脚本与测试交工兵 |
| **L3（积极档）** | ~25 : 75 | 10 行 | 2 个文件 / 25 行 | 1 次 | 主控专注架构契约与 10 行内微调，2 个以上文件摸底优先派工兵 |
| **L4（纯指挥档）** | ~10 : 90 | 0 行 | 2 个文件 / 20 行 | 0 次 | 全部 6 个工程域直接委派工兵，主控只定规格、审 Diff 与验收 |
| **custom** | 自定义 | 自定义 | 自定义 | 自定义 | 修改任意工程域路由或阈值时自动切换为 `custom` |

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
lorder run --mode <exec|resume|inspect|review> [--worker codex|claude-code|custom]
    [--workdir <dir>] [--prompt <text> | --prompt-file <path>] [--session <id>]
    [--model <name>] [--effort low|medium|high|xhigh] [--escalation] [--worktree]
    [--context-file <path>] [--out-file <path>] [--config <path>] [--json]
lorder ui [--host <host>] [--port <port>] [--config <path>] [--out <dir>]
```

- `lorder ui` 默认监听 `127.0.0.1:3855`，可通过 `--port` 与 `--host` 按需覆盖。
- `lorder run` 全程通过 UTF-8 `stdin` 传递提示词，在 `inspect` 和 `review` 模式下强制启用只读沙箱权限。
- 在 Windows 下，`codex` 适配器会优先按修改时间检索 `%LOCALAPPDATA%\OpenAI\Codex\bin\*\codex.exe` 最新版本，再回退到 `PATH`；`exec` 与 `resume` 均使用 `-c sandbox_mode="..."`，并在传入工作区外 `--context-file` 时按需授予 `CodexSandboxUsers` 只读权限。

## 导入三套宿主产物

运行 `node dist/cli.js compile` 后，产物会写入 `./dist/exports/`（可用 `--out <dir>` 覆盖）：

### 1. Antigravity

输出目录 `dist/exports/antigravity/`：
- `plugin.json`
- `rules/AGENTS.md`
- `skills/lorder-worker/SKILL.md`

可将 `antigravity/` 目录作为本地插件接入 Antigravity，或按需同步 `rules/AGENTS.md` 与 `skills/lorder-worker/SKILL.md`。

### 2. Claude Code

输出目录 `dist/exports/claude-code/`：
- `CLAUDE.md`（规则正文严格包裹在 `<!-- LORDER:START -->` 与 `<!-- LORDER:END -->` 标记内）
- `.claude/skills/lorder-worker/SKILL.md`

将 `CLAUDE.md` 中的标记区块合并到项目根目录 `CLAUDE.md`，并将 `.claude/skills/lorder-worker/SKILL.md` 复制到项目的 `.claude/skills/` 下即可生效。

### 3. Cursor

输出目录 `dist/exports/cursor/`：
- `.cursor/rules/lorder.mdc`（包含 `alwaysApply: true` 前置 YAML 元数据）

将 `.cursor/rules/lorder.mdc` 复制到项目 `.cursor/rules/` 目录即可自动加载。

## Web 控制台能力

执行 `node dist/cli.js ui` 打开本地控制台：
- **委派滑块与规约**：4 档联动滑块、工程域分布条、6 域路由切换、阈值设置、交付前审查门禁与反过度防御契约开关。
- **工兵、模型与护栏**：`codex`、`claude-code`、`custom` 均提供主流模型预设下拉 + 任意自定义模型名输入框，并支持计费档位、重型桌面插件禁用、`--worktree` 隔离与攻坚思考强度上限控制。
- **三宿主预览与编译**：实时预览 Antigravity / Claude Code / Cursor 中英文编译产物，一键保存配置并编译落盘。
- **本地环境体检（Doctor）**：真实探测 Node、Git、Codex、Claude Code 与自定义命令的可用状态与版本号，未安装工具如实汇报。
- **中英双语切换**：右上角随时一键切换 `EN` / `中文`。

## 开发与测试

```bash
npm run typecheck
npm run build
npm test
```

## 开源协议

[MIT](./LICENSE)
