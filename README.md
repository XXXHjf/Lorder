# Lorder

**English** · [简体中文](./README.zh-CN.md) · [Download v0.1.0](https://github.com/XXXHjf/Lorder/releases/tag/v0.1.0)

Write one delegation policy for Codex, Claude Code, Antigravity and Cursor. Choose what your main agent handles, what it hands off and when a change needs independent review. Lorder turns those choices into the files each client reads.

For example, let the main agent fix a typo, hand a multi-file refactor to a separate CLI, then ask another worker to review the diff without editing it. Use the exported rules on their own or run a local worker with `lorder run`. Cursor is an export target only.

![Change a policy, preview the generated files and compile a draft](https://raw.githubusercontent.com/XXXHjf/Lorder/v0.1.0/docs/media/workflow.gif)

## Quick start

Install [Node.js](https://nodejs.org/) 22.19 or newer. Try the console in an empty directory. No model credentials are needed for this walkthrough.

```sh
npx --allow-remote=root https://github.com/XXXHjf/Lorder/releases/download/v0.1.0/lorder-0.1.0.tgz ui
```

Once [lorder 0.1.0](https://www.npmjs.com/package/lorder/v/0.1.0) is available on npm, the shorter command is `npx lorder ui`.

Open the URL printed in the terminal, normally [127.0.0.1:3855](http://127.0.0.1:3855). Press `Ctrl+C` to stop. You can also [download the package](https://github.com/XXXHjf/Lorder/releases/download/v0.1.0/lorder-0.1.0.tgz) and run `npx ./lorder-0.1.0.tgz ui` from the download directory.

1. Pick an output language. The console language is independent of the generated rules.
2. Keep adaptive delegation or choose strict mode and assign each engineering domain.
3. Preview the files for each client. Choose **Save & compile draft** and inspect `lorder.config.json` and `dist/exports/`. This leaves machine presets alone and makes no model calls.

![Delegation strategy, review conditions and worker rules](https://raw.githubusercontent.com/XXXHjf/Lorder/v0.1.0/docs/media/delegation.png)

### From the terminal

To use the generated `lorder run` commands regularly, download the tarball above, run `npm install -g ./lorder-0.1.0.tgz` and ensure your client can find `lorder` on PATH. In a trusted project directory, try these commands.

```sh
lorder init
lorder compile
lorder doctor --json
```

Skip `init` if you already have a config. See the [default configuration](./lorder.config.example.json). The console checks whether project-specified executables exist. Running `lorder doctor` explicitly also probes configured built-in workers with `--version`.

To delegate real work, first install and sign in to your chosen worker CLI. Your provider may charge for the call. This example asks Codex to inspect the current project without editing it.

```sh
lorder run --worker codex --mode inspect --workdir . --prompt "Find the test entry points and list the commands to verify a change."
```

All three built-in workers use `cli-default` to inherit their CLI's model setting. Standard effort is `medium` and escalation uses `high`. To override it, enter a model ID available to your account or pass `--model`.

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

- `lorder ui` binds to `127.0.0.1:3855` by default. Only loopback hosts are supported. Use `--port 0` for a free port or an SSH tunnel for remote access.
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

**Activation changes machine settings.** For a trial, stop after compiling. Use `preset use` only when switching roles. Check any conflict with an existing skill or legacy plugin before proceeding. If AgentEnv Hub already manages your Codex skill, set `AGENT_ENV_HUB_CLI` or `AGENT_ENV_HUB_SCAN_URL` explicitly. Sync invokes Hub's own scan.

Activation can update the project config and exports, `$LORDER_HOME/active.config.json` (under `~/.lorder` by default), the marked block in Codex's `AGENTS.md`, the `lorder-worker` skill and Antigravity's Lorder plugin and toggle. Codex model and effort settings in `config.toml` change only when explicitly selected. Skills activated via npx use a versioned command. npm may ask to download it on first use.

![Preview generated rules and skills for each host](https://raw.githubusercontent.com/XXXHjf/Lorder/v0.1.0/docs/media/preview.png)

## Importing Compiled Outputs into Your Host

Running `lorder compile` writes deterministic files to `./dist/exports/` (override with `--out <dir>`):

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

## Development and testing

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

## License

[MIT](./LICENSE)
