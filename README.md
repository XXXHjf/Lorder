# Lorder

[English](./README.md) | [简体中文](./README.zh-CN.md)

**Lorder** is a single-config delegation compiler, cross-platform CLI worker runner, and bilingual local web console for Commander + Worker AI coding workflows.

Instead of maintaining separate rules across editors and agent harnesses by hand, you tune one `lorder.config.json` file (or adjust the 4-level delegation slider in the web console) and deterministically compile ready-to-use rules and skills for **Antigravity**, **Claude Code**, and **Cursor**, while dispatching tasks to **OpenAI Codex CLI**, **Claude Code CLI**, or any **custom local CLI worker**.

## Why Lorder (Complementary to T3 Code & Orca)

Desktop multi-agent shells such as **T3 Code** and **Orca** provide full multi-pane chat clients, Git worktree managers, and visual diff approval UIs. **Lorder does not rebuild a desktop IDE or chat shell.** It stays intentionally lightweight and complements them by focusing on three things inside your existing agent environment:

1. **Single-Source Rule Compilation**: One validated `lorder.config.json` compiles byte-identical rules and skills for Antigravity, Claude Code, and Cursor.
2. **Configurable Delegation Balance (`L1`–`L4` + `custom`)**: Control how aggressively the Commander agent keeps context lean and delegates implementation, multi-file read-only inspection (`inspect`), and pre-delivery `review` to workers.
3. **Cross-Platform CLI Worker Runner**: Unified `exec`, `resume`, `inspect`, and `review` execution over UTF-8 `stdin` (avoiding Windows command-line length limits) with adapter support for `codex`, `claude-code`, and `custom` local commands.

## Quick Start

### Requirements

- **Node.js** `>= 22` (tested on Node `v26.13.1`)
- **Git** (recommended for `--worktree` isolation and repository checks)
- At least one local worker CLI if you plan to run `lorder run` (`codex`, `claude`, or a custom command)

### Install & Build

```bash
npm install
npm run build
```

### Initialize, Configure & Compile

```bash
# 1. Create lorder.config.json (defaults to L2 Balanced, English rules)
node dist/cli.js init

# 2. Launch the bilingual local web console (http://127.0.0.1:3855)
node dist/cli.js ui

# 3. Compile rules & skills into ./dist/exports/
node dist/cli.js compile

# 4. Inspect detected local worker binaries honestly
node dist/cli.js doctor --json
```

You can also inspect [`lorder.config.example.json`](./lorder.config.example.json) as a full reference template.

## Delegation Slider (`L1`–`L4` & `custom`)

| Level | Ratio (Commander : Worker) | Direct Edit Cap | Inspect Trigger (Files / Summary Cap) | Retries Before Handoff | Typical Usage |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **L1 (Assist)** | ~80 : 20 | 80 lines | 6 files / 50 lines | 3 | Commander writes core code; workers handle tests, refactors, and batches |
| **L2 (Balanced)** *(default)* | ~50 : 50 | 20 lines | 3 files / 30 lines | 1 | Commander handles design, UI visuals, small fixes, and review; workers handle backend, frontend logic, scripts, and tests |
| **L3 (Aggressive)** | ~25 : 75 | 10 lines | 2 files / 25 lines | 1 | Commander stays on architecture & small tweaks; workers handle implementation and broad reads |
| **L4 (Commander-Only)** | ~10 : 90 | 0 lines | 2 files / 20 lines | 0 | All 6 engineering domains route to workers; Commander writes specs and verifies diffs |
| **custom** | Custom | Custom | Custom | Custom | Automatically activated whenever any individual domain route or threshold is customized |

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
lorder run --mode <exec|resume|inspect|review> [--worker codex|claude-code|custom]
    [--workdir <dir>] [--prompt <text> | --prompt-file <path>] [--session <id>]
    [--model <name>] [--effort low|medium|high|xhigh] [--escalation] [--worktree]
    [--context-file <path>] [--out-file <path>] [--config <path>] [--json]
lorder ui [--host <host>] [--port <port>] [--config <path>] [--out <dir>]
```

- `lorder ui` binds to `127.0.0.1:3855` by default; pass `--port` or `--host` to override.
- `lorder run` streams all prompts over UTF-8 `stdin`, parses JSONL/stream-json receipts when supported, and enforces read-only sandboxing in `inspect` and `review` modes.
- On Windows, `codex` resolves `%LOCALAPPDATA%\OpenAI\Codex\bin\*\codex.exe` by newest modification time first before falling back to `PATH`, uses `-c sandbox_mode="..."` across both `exec` and `resume`, and optionally grants `CodexSandboxUsers` read ACLs for `--context-file` paths outside the workspace.

## Importing Compiled Outputs into Your Host

Running `node dist/cli.js compile` writes deterministic files to `./dist/exports/` (override with `--out <dir>`):

### 1. Antigravity

Generated files under `dist/exports/antigravity/`:
- `plugin.json`
- `rules/AGENTS.md`
- `skills/lorder-worker/SKILL.md`

Copy or link the `antigravity/` folder as a local Antigravity plugin directory, or merge `rules/AGENTS.md` into your project rules and register `lorder-worker/SKILL.md` with your skill manager.

### 2. Claude Code

Generated files under `dist/exports/claude-code/`:
- `CLAUDE.md` (strictly bounded by `<!-- LORDER:START -->` and `<!-- LORDER:END -->`)
- `.claude/skills/lorder-worker/SKILL.md`

Copy or merge the `<!-- LORDER:START --> ... <!-- LORDER:END -->` block into your repository's `CLAUDE.md`, and copy `.claude/skills/lorder-worker/SKILL.md` into your project's `.claude/skills/` directory.

### 3. Cursor

Generated file under `dist/exports/cursor/`:
- `.cursor/rules/lorder.mdc` (contains YAML frontmatter with `alwaysApply: true`)

Copy `.cursor/rules/lorder.mdc` into your repository's `.cursor/rules/` folder.

## Web Console Features

`node dist/cli.js ui` launches a local React + Vite console with:
- **Delegation & Rules**: 4-level range slider, split meter, 6-domain routing controls, anti-skew thresholds, review gate settings, and contract toggles.
- **Workers & Guardrails**: Preset dropdowns plus free-text custom model fields for `codex`, `claude-code`, and `custom`, plus billing tier, heavy-plugin disablement, `--worktree`, and escalation cap guardrails.
- **3-Host Preview & Compile**: Live preview across Antigravity, Claude Code, and Cursor in English or Simplified Chinese (`zh-CN`), with one-click Save & Compile.
- **Environment Doctor**: Real executable detection and version reporting for Node, Git, Codex, Claude Code, and Custom CLI.
- **Bilingual UI**: Switch console language between `EN` and `中文` at any time in the top bar.

## Development & Testing

```bash
npm run typecheck
npm run build
npm test
```

## License

[MIT](./LICENSE)
