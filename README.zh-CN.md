# Lorder

[English](./README.md) · **简体中文** · [下载首发版](https://github.com/XXXHjf/Lorder/releases/tag/v0.1.0)

给 Codex、Claude Code、Antigravity 和 Cursor 写一套分工规则。选好哪些事由主控直接做、哪些交给工兵、何时需要独立审查，Lorder 就能生成四套客户端各自认识的文件。

例如，主控可以自己改一处文案，把跨文件重构交给另一条 CLI，再让独立工兵只读审查。你可以只导出规则，也可以用 `lorder run` 启动本机已有的执行器。Cursor 只支持导出规则。

![从调整委派策略到预览并编译规则](https://raw.githubusercontent.com/XXXHjf/Lorder/v0.1.0/docs/media/workflow.gif)

## 快速开始

安装 [Node.js](https://nodejs.org/) 22.19 或更新版本。在空目录中试用，无需申请模型密钥。

```sh
npx --allow-remote=root https://github.com/XXXHjf/Lorder/releases/download/v0.1.0/lorder-0.1.0.tgz ui
```

若 npm 已提供 [lorder 0.1.0](https://www.npmjs.com/package/lorder/v/0.1.0)，也可以直接运行 `npx lorder ui`。

打开终端显示的地址，默认是 [127.0.0.1:3855](http://127.0.0.1:3855)。按 `Ctrl+C` 停止。如果网络不便直连，可[下载安装包](https://github.com/XXXHjf/Lorder/releases/download/v0.1.0/lorder-0.1.0.tgz)，在下载目录执行 `npx ./lorder-0.1.0.tgz ui`。

1. 在右上角切换到中文。界面语言和导出的规则语言可以分别选择。
2. 保持默认的自适应分工，或选择严格模式并调整各领域的分工。
3. 打开预览，切换四个客户端查看文件。点「保存并编译项目草稿」，检查 `lorder.config.json` 和 `dist/exports/`。这一步不激活预设，也不调用模型。

![委派策略、审查条件与工兵规则](https://raw.githubusercontent.com/XXXHjf/Lorder/v0.1.0/docs/media/delegation.png)

### 从终端使用

要长期使用导出的 `lorder run` 命令，请下载上方安装包并执行 `npm install -g ./lorder-0.1.0.tgz`，并确保客户端能在 PATH 中找到 `lorder`。在可信项目目录中尝试以下命令。

```sh
lorder init --lang zh-CN
lorder compile
lorder doctor --json
```

已有配置时跳过 `init`。可先查看[默认配置](./lorder.config.example.json)。`doctor` 会探测本机工具及其版本。控制台只检查项目指定的可执行文件是否存在，手动运行 `lorder doctor` 才会向这些内置执行器发送 `--version`。

实际派工需要先安装所选 CLI 并登录，可能产生模型费用。以下示例让 Codex 只读检查当前项目。

```sh
lorder run --worker codex --mode inspect --workdir . --prompt "找出测试入口，列出能验证改动的命令。"
```

三个内置执行器默认使用 `cli-default`，即沿用各自 CLI 的模型设置。常规任务使用 `medium`，升级任务使用 `high`。需要指定模型时，填写账号可用的模型 ID，或使用 `--model`。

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
lorder --version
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

- `lorder ui` 默认监听 `127.0.0.1:3855`，仅支持本机回环地址。端口冲突时用 `--port 0` 自动选择空闲端口。远程使用请走 SSH 隧道。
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

**预设会改动本机配置。** 普通试用到编译为止即可。仅在确实要切换角色时运行 `preset use`。已有同名技能或冲突的旧版插件时，先核对提示，保留自己的内容。若 Codex 的技能已由 AgentEnv Hub 托管，请显式设置 `AGENT_ENV_HUB_CLI` 或 `AGENT_ENV_HUB_SCAN_URL` 后再同步。同步会触发 Hub 自身的扫描。

激活时可能写入项目配置和导出目录、`$LORDER_HOME/active.config.json`（默认位于 `~/.lorder`）、Codex 的 `AGENTS.md` 标记区块和 `lorder-worker` 技能、Antigravity 的 Lorder 插件及开关。只有显式指定 Codex 模型或思考强度时才调整对应的 `config.toml` 设置。通过 npx 激活的技能使用固定版本命令，首次调用时 npm 可能询问是否下载。

![预览四种客户端的规则和技能文件](https://raw.githubusercontent.com/XXXHjf/Lorder/v0.1.0/docs/media/preview.png)

## 导入宿主产物

运行 `lorder compile` 后，产物会写入 `./dist/exports/`（可用 `--out <dir>` 覆盖）：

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

## 开发与测试

```sh
git clone https://github.com/XXXHjf/Lorder.git
cd Lorder
npm ci
npm run typecheck
npm test
npm run build
npm run test:package -- --skip-build
node dist/cli.js ui
```

## 开源协议

[MIT](./LICENSE)
