# Lorder

[English](./README.md) | [简体中文](./README.zh-CN.md)

**Lorder** is a single-config delegation compiler, cross-platform CLI worker runner, and bilingual local web console for Commander + Worker AI coding workflows.

Tune one `lorder.config.json` file or use the web console to compile rules and skills for four commander hosts (`antigravity`, `codex`, `claude-code`, and `cursor`). Run delegated tasks through four worker adapters (`codex`, `claude-code`, `antigravity`, and `custom`).

## Why Lorder (Complementary to T3 Code & Orca)

Desktop multi-agent shells such as **T3 Code** and **Orca** provide full multi-pane chat clients, Git worktree managers, and visual diff approval UIs. **Lorder does not rebuild a desktop IDE or chat shell.** It stays intentionally lightweight and complements them by focusing on three things inside your existing agent environment:

1. **Single-Source Rule Compilation**: One validated `lorder.config.json` produces deterministic exports for Antigravity, Codex, Claude Code, and Cursor.
2. **Delegation strategies**. Choose task-based delegation or set domain routes and hard thresholds.
3. **Cross-Platform CLI Worker Runner**. Run `exec`, `resume`, `inspect`, and `review` through Codex CLI, Claude Code CLI, Antigravity CLI (`agy`), or a custom local command.

## Quick Start

### Requirements

- **Node.js** `>= 22` (tested on Node `v26.13.1`)
- **Git** (recommended for `--worktree` isolation and repository checks)
- At least one local worker CLI if you plan to run `lorder run` (`codex`, `claude`, `agy`, or a custom command)

### Install & Build

```bash
npm install
npm run build
```

### Initialize, Configure & Compile

```bash
# 1. Create lorder.config.json (adaptive delegation, English rules)
node dist/cli.js init

# 2. Launch the bilingual local web console (http://127.0.0.1:3855)
node dist/cli.js ui

# 3. Compile rules & skills into ./dist/exports/
node dist/cli.js compile

# 4. Inspect detected local worker binaries honestly
node dist/cli.js doctor --json
```

You can also inspect [`lorder.config.example.json`](./lorder.config.example.json) as a full reference template.

## Delegation strategies

`lorder init` sets `delegation.strategy` to `adaptive` by default. The commander handles simple, well-defined tasks directly and delegates complex, parallelizable, or long-running work. Domain routes and file or line counts do not trigger delegation or review. Critical changes get an independent read-only review by default. Plans are reviewed only on explicit request.

`lorder init --level L2` (or any explicit level) selects `strict`. Older configurations without `delegation.strategy` also follow the strict domain routes and hard thresholds below.

| Level | Ratio (Commander : Worker) | Direct Edit Cap | Inspect Trigger (Files / Summary Cap) | Retries Before Handoff | Typical Usage |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **L1 (Assist)** | ~80 : 20 | 80 lines | 6 files / 50 lines | 3 | Commander writes core code; workers handle tests, refactors, and batches |
| **L2 (Balanced)** | ~50 : 50 | 20 lines | 3 files / 30 lines | 1 | Commander handles design, UI visuals, small fixes, and review; workers handle backend, frontend logic, scripts, and tests |
| **L3 (Aggressive)** | ~25 : 75 | 10 lines | 2 files / 25 lines | 1 | Commander stays on architecture & small tweaks; workers handle implementation and broad reads |
| **L4 (Commander-Only)** | ~10 : 90 | 0 lines | 2 files / 20 lines | 0 | All 6 engineering domains route to workers; Commander writes specs and verifies diffs |
| **custom** | Custom | Custom | Custom | Custom | Domain routes and thresholds match none of the four presets |

### Six Generic Engineering Domains

- `backendAndAlgorithms` — APIs, services, data models, algorithms, and CLI pipelines
- `frontendLogicAndState` — Component skeletons, hooks, state stores, validation, and typed API clients
- `frontendVisualAndMotion` — Layout, typography, color tokens, CSS polish, and browser verification
- `docsAndDataScripts` — Export scripts, document formatting, charting, and data processing scripts
- `testsAndRefactoring` — Unit/integration suites, bug fixes, and multi-file refactoring
- `remoteAndLongBatch` — Packaged remote scripts, migrations, and long-running batch jobs

## CLI Reference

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

- `lorder ui` binds to `127.0.0.1:3855` by default; pass `--port` or `--host` to override.
- Use `--prompt` for short tasks or `--prompt-file` for long briefs. `lorder run` forwards the prompt to the worker over UTF-8 `stdin`.
- Each worker invocation runs independently of the UI. Failed runs report up to 2,000 characters of diagnostics. Successful deliverables retain their full length. After switching commanders, start a new conversation to load the new role.
- `exec` allows edits. `inspect` and `review` are read-only. `--mode resume --session <id>` inherits the access saved for that working directory, worker and session under `LORDER_HOME/sessions`. Unknown sessions default to read-only. Use `--resume-write` only with explicit permission to enable writes.
- Antigravity auto-approves tools for writable runs. Claude Code receives `--effort` and restricts read-only runs to `--tools Read,Grep,Glob`. Custom commands must honor `LORDER_SANDBOX`.
- On Windows, `codex` resolves `%LOCALAPPDATA%\OpenAI\Codex\bin\*\codex.exe` by newest modification time first before falling back to `PATH`, uses `-c sandbox_mode="..."` across both `exec` and `resume`, and optionally grants `CodexSandboxUsers` read ACLs for `--context-file` paths outside the workspace.

## Presets and Machine Audit

`lorder preset save` stores the current configuration with the commander host, model, reasoning effort, and activation settings. `list` shows saved presets and marks the active one. `use <id>` applies a preset, writes the active configuration, compiles host exports, and updates the local Antigravity plugin and Codex role settings. `status` checks the current machine state. `delete <id>` removes an inactive preset.

Activation keeps the current commander model by default. With `--commander codex`, set `--commander-model` or `--commander-effort` on `preset save` to change those settings on activation. Explicit `--codex-model` and `--codex-effort` values take precedence for Codex. If publishing or the machine audit fails, Lorder attempts to restore the previous state.

Saving or compiling a project draft leaves the global configuration unchanged. **Overwrite preset** applies the editor contents to the named active preset, preserving its name, commander and activation settings. The preset is updated after activation and machine checks pass. Use a new ID to keep both versions. The CLI still prefers a local project configuration when invoked from that project.

For isolated parallel edits in one repository, explicitly pass `--mode exec --worktree` to Codex. Give other workers separate directories or serialize edits. A single invocation does not automatically create a worktree.

## Importing Compiled Outputs into Your Host

Running `node dist/cli.js compile` writes deterministic files to `./dist/exports/` (override with `--out <dir>`):

### 1. Antigravity

Generated files under `dist/exports/antigravity/`:
- `plugin.json`
- `rules/AGENTS.md`
- `skills/lorder-worker/SKILL.md`

Copy or link the `antigravity/` folder as a local Antigravity plugin directory, or merge `rules/AGENTS.md` into your project rules and register `lorder-worker/SKILL.md` with your skill manager.

### 2. Codex

Generated files under `dist/exports/codex/`:
- `AGENTS.md` (rules between `<!-- LORDER:START -->` and `<!-- LORDER:END -->`)
- `.codex/skills/lorder-worker/SKILL.md`

Merge the marked block into your repository’s `AGENTS.md` and copy the skill into its `.codex/skills/` directory.

### 3. Claude Code

Generated files under `dist/exports/claude-code/`:
- `CLAUDE.md` (strictly bounded by `<!-- LORDER:START -->` and `<!-- LORDER:END -->`)
- `.claude/skills/lorder-worker/SKILL.md`

Copy or merge the `<!-- LORDER:START --> ... <!-- LORDER:END -->` block into your repository's `CLAUDE.md`, and copy `.claude/skills/lorder-worker/SKILL.md` into your project's `.claude/skills/` directory.

### 4. Cursor

Generated file under `dist/exports/cursor/`:
- `.cursor/rules/lorder.mdc` (contains YAML frontmatter with `alwaysApply: true`)

Copy `.cursor/rules/lorder.mdc` into your repository's `.cursor/rules/` folder.

## Web Console Features

`node dist/cli.js ui` launches a local React + Vite console with:
- **Delegation & Rules**. Choose a strategy, configure reviews and worker contracts, or select a strict level and adjust domain routes and thresholds.
- **Presets**. Apply saved commander and worker configurations and check for role or delegation conflicts on the local machine.
- **Workers & Guardrails**. Model presets and custom model IDs for all four adapters, plus billing tier, desktop plugin controls, `--worktree`, and an escalation effort cap.
- **4-Host Preview & Compile**. Preview exports for Antigravity, Codex, Claude Code, and Cursor in English or Simplified Chinese (`zh-CN`), then save and compile.
- **Environment Doctor**. Executable detection and version reporting for Node, Git, Codex, Claude Code, Antigravity CLI (`agy`), and custom commands.
- **Bilingual UI**: Switch console language between `EN` and `中文` at any time in the top bar.

## Development & Testing

```bash
npm run typecheck
npm run build
npm test
```

## License

[MIT](./LICENSE)
