#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { writeCompiledOutputs } from './compiler/index.js';
import { createConfigFile, loadConfigFile, resolveConfigPath, saveConfigFile } from './config/io.js';
import { createDefaultConfig } from './config/presets.js';
import { EFFORT_LEVELS, HOST_TARGETS, PRESET_LEVELS, RULE_LANGUAGES, WORKER_ADAPTER_IDS } from './config/schema.js';
import {
  activatePreset, ANTIGRAVITY_PLUGIN_MODES, auditMachineState, CODEX_ROLE_MODES, deletePreset, loadPresetStore,
  PresetRecordSchema, PresetSelectionError, resolveGlobalActiveConfigPath, resolvePresetsPath,
  upsertPreset, type MachineAuditReport,
} from './presets/index.js';
import { formatWorkerReceipt, runDoctor, runWorker, WORKER_MODES, type DoctorReport } from './runner/index.js';
import { isMissingPath } from './runner/process.js';
import { startUiServer } from './server/index.js';

const help = `Usage:
  lorder --version | -v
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
      [--commander-model <model>] [--commander-effort <effort>] [--antigravity-plugin ${ANTIGRAVITY_PLUGIN_MODES.join('|')}]
      [--codex-role ${CODEX_ROLE_MODES.join('|')}] [--codex-model <model>] [--codex-effort <effort>] [--description <text>]
      [--config <path>] [--presets-file <path>] [--json]
  lorder preset use <id> [--config <path>] [--out <dir>] [--presets-file <path>] [--json]
  lorder preset delete <id> [--presets-file <path>] [--json]
  lorder ui [--host <host>] [--port <port>] [--config <path>] [--out <dir>]

Commands:
  init     Create a config file. Defaults to level L2 and language en.
  compile  Write the rules and skills for the configured hosts.
  doctor   Check Node.js, Git, and worker executables.
  run      Run a worker in the current directory or in --workdir.
  preset   Save, activate, and audit commander and worker presets.
  ui       Start the local bilingual web console (default: 127.0.0.1:3855).

Options:
  --config <path>  Config file path (default: lorder.config.json).
  --level <level>  Delegation preset for init.
  --lang <lang>    Rule language for init.
  --force         Replace an existing config file during init.
  --out <dir>     Override the export directory for compile, preset use, or ui.
  --json          Print the doctor, worker, or preset result as JSON.
  --context-file  Add a worker context path. Repeat as needed.
  --resume-write  Grant write access on resume. Otherwise inherit the worker session's access (unknown is read-only).
  -h, --help      Show this help message.
  -v, --version   Print the installed Lorder version.`;

const sharedOptions = {
  config: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

function readChoice<T extends string>(flag: string, value: string | undefined, choices: readonly T[]): T | undefined {
  if (value === undefined) return undefined;

  const choice = choices.find((candidate) => candidate === value);
  if (choice === undefined) throw new Error(`Invalid ${flag} value "${value}". Choose ${choices.join(', ')}.`);
  return choice;
}

function readPath<T extends string | undefined>(flag: string, value: T): T {
  if (value?.trim() === '') throw new Error(`${flag} requires a non-empty path.`);
  return value;
}

function formatDoctorReport(report: DoctorReport): string {
  const tools = [report.node, report.git, ...Object.values(report.workers)];
  return [
    'Lorder doctor | ' + report.platform + ' ' + report.arch,
    ...tools.map(({ id, available, version, executable, details }) =>
      available ? [id, version, executable].filter(Boolean).join(' | ') : id + ' | unavailable | ' + details),
  ].join('\n');
}

function formatMachineAudit(report: MachineAuditReport): string {
  return report.checks.map(({ label, ok }) => `${ok ? 'OK' : 'FAIL'} | ${label}`).join('\n');
}

async function loadRunConfig(path?: string) {
  try {
    return await loadConfigFile(resolveConfigPath(path));
  } catch (error) {
    if (path !== undefined || !(error instanceof Error) || !isMissingPath(error.cause)) throw error;
    try {
      return await loadConfigFile(resolveGlobalActiveConfigPath());
    } catch (globalError) {
      if (globalError instanceof Error && isMissingPath(globalError.cause)) throw error;
      throw globalError;
    }
  }
}

const presetOptions = {
  help: sharedOptions.help,
  'presets-file': { type: 'string' },
  json: { type: 'boolean' },
} as const;

async function handlePresetCommand([command, ...args]: string[]): Promise<void> {
  if (command === undefined || command === '--help' || command === '-h') {
    console.log(help);
    return;
  }
  if (command === 'save') {
    const { values } = parseArgs({ args, options: {
      ...presetOptions,
      config: sharedOptions.config,
      id: { type: 'string' },
      name: { type: 'string' },
      commander: { type: 'string' },
      'commander-model': { type: 'string' },
      'commander-effort': { type: 'string' },
      'antigravity-plugin': { type: 'string' },
      'codex-role': { type: 'string' },
      'codex-model': { type: 'string' },
      'codex-effort': { type: 'string' },
      description: { type: 'string' },
    } });
    if (values.help) return void console.log(help);
    if (!values.id || !values.name || !values.commander) throw new Error('Preset save requires --id, --name, and --commander.');

    const host = readChoice('--commander', values.commander, HOST_TARGETS)!;
    const config = await loadConfigFile(resolveConfigPath(readPath('--config', values.config)));
    const model = values['commander-model'];
    const effort = values['commander-effort'];
    const preset = PresetRecordSchema.parse({
      id: values.id,
      name: values.name,
      description: values.description ?? '',
      commander: { host, model, effort },
      activation: {
        antigravityPlugin: values['antigravity-plugin'] ?? (host === 'antigravity' ? 'lorder' : 'disabled'),
        codexRole: values['codex-role'] ?? (host === 'codex' ? 'commander' : config.defaultWorker === 'codex' ? 'worker' : 'none'),
        codexConfigModel: values['codex-model'] ?? (host === 'codex' ? model : undefined),
        codexConfigEffort: values['codex-effort'] ?? (host === 'codex' ? effort : undefined),
      },
      config,
      updatedAt: new Date().toISOString(),
    });
    const store = await upsertPreset(preset, readPath('--presets-file', values['presets-file']));
    console.log(values.json ? JSON.stringify({ preset, store }, null, 2) : `Saved preset ${preset.id}.`);
    return;
  }

  if (command === 'list' || command === 'status') {
    const { values } = parseArgs({ args, options: { ...presetOptions, config: sharedOptions.config } });
    if (values.help) return void console.log(help);
    const presetsPath = resolvePresetsPath(readPath('--presets-file', values['presets-file']));
    const store = await loadPresetStore(presetsPath);
    if (command === 'list') {
      if (values.config !== undefined) throw new Error('Preset list does not accept --config.');
      const list = store.presets.map(({ id, name }) => `${id === store.activePresetId ? '*' : ' '} ${id} | ${name}`).join('\n');
      console.log(values.json ? JSON.stringify({ ...store, presetsPath }, null, 2) : list || 'No presets saved.');
      return;
    }
    const preset = store.presets.find(({ id }) => id === store.activePresetId) ?? null;
    const audit = await auditMachineState(preset, { configPath: readPath('--config', values.config) });
    console.log(values.json ? JSON.stringify({ activePresetId: store.activePresetId, preset, presetsPath, audit }, null, 2)
      : `${preset ? `Active preset ${preset.id}` : 'No active preset.'}\n${formatMachineAudit(audit)}`);
    return;
  }

  if (command === 'use' || command === 'delete') {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
      ...presetOptions, config: sharedOptions.config, out: { type: 'string' },
    } });
    if (values.help) return void console.log(help);
    const [id] = positionals;
    if (!id || positionals.length !== 1) throw new Error(`Preset ${command} requires exactly one preset ID.`);
    const presetsPath = resolvePresetsPath(readPath('--presets-file', values['presets-file']));
    if (command === 'delete') {
      if (values.config !== undefined || values.out !== undefined) throw new Error('Preset delete does not accept --config or --out.');
      const store = await deletePreset(id, presetsPath);
      console.log(values.json ? JSON.stringify({ deleted: true, store }, null, 2) : `Deleted preset ${id}.`);
      return;
    }
    const store = await loadPresetStore(presetsPath);
    const preset = store.presets.find((entry) => entry.id === id);
    if (!preset) throw new PresetSelectionError('missing', id);
    const report = await activatePreset(preset, {
      presetsPath,
      configPath: readPath('--config', values.config),
      outDir: readPath('--out', values.out),
    });
    const status = report.rolledBack ? `Rolled back preset ${id}.` : `Activated preset ${id}.`;
    console.log(values.json ? JSON.stringify(report, null, 2) : `${status}\n${formatMachineAudit(report.audit)}`);
    if (!report.audit.ok) {
      console.error(`Machine audit failed: ${report.audit.checks.filter(({ ok }) => !ok).map(({ id: checkId }) => checkId).join(', ')}.`);
      process.exitCode = 1;
    }
    return;
  }
  throw new Error(`Unknown preset command "${command}". Run lorder preset --help.`);
}

async function main([command, ...args]: string[]): Promise<void> {
  switch (command) {
    case 'init': {
      const { values } = parseArgs({
        args,
        options: {
          ...sharedOptions,
          level: { type: 'string' },
          lang: { type: 'string' },
          force: { type: 'boolean' },
        },
      });
      if (values.help) {
        console.log(help);
        return;
      }

      const configPath = resolveConfigPath(readPath('--config', values.config));
      const config = createDefaultConfig({
        level: readChoice('--level', values.level, PRESET_LEVELS),
        ruleLanguage: readChoice('--lang', values.lang, RULE_LANGUAGES),
      });
      await (values.force ? saveConfigFile : createConfigFile)(configPath, config);
      console.log(`Created config at ${configPath}`);
      return;
    }
    case 'compile': {
      const { values } = parseArgs({ args, options: { ...sharedOptions, out: { type: 'string' } } });
      if (values.help) {
        console.log(help);
        return;
      }

      const configPath = resolveConfigPath(readPath('--config', values.config));
      const outDir = readPath('--out', values.out);
      const config = await loadConfigFile(configPath);
      const written = await writeCompiledOutputs(config, outDir);
      console.log(`Wrote ${written.length} export files.`);
      return;
    }
    case 'doctor': {
      const { values } = parseArgs({ args, options: { ...sharedOptions, json: { type: 'boolean' } } });
      if (values.help) {
        console.log(help);
        return;
      }
      const path = readPath('--config', values.config);
      const config = await loadConfigFile(resolveConfigPath(path)).catch((error: unknown) => {
        if (path === undefined && error instanceof Error && isMissingPath(error.cause)) return undefined;
        throw error;
      });
      const report = await runDoctor(config);
      console.log(values.json ? JSON.stringify(report, null, 2) : formatDoctorReport(report));
      return;
    }
    case 'run': {
      const { values } = parseArgs({
        args,
        options: {
          ...sharedOptions,
          mode: { type: 'string' },
          worker: { type: 'string' },
          workdir: { type: 'string' },
          prompt: { type: 'string' },
          'prompt-file': { type: 'string' },
          session: { type: 'string' },
          'resume-write': { type: 'boolean' },
          model: { type: 'string' },
          effort: { type: 'string' },
          escalation: { type: 'boolean' },
          worktree: { type: 'boolean' },
          'context-file': { type: 'string', multiple: true },
          'out-file': { type: 'string' },
          json: { type: 'boolean' },
        },
      });
      if (values.help) {
        console.log(help);
        return;
      }

      const mode = readChoice('--mode', values.mode, WORKER_MODES);
      if (mode === undefined) throw new Error('Run requires --mode.');
      if (values.prompt !== undefined && values['prompt-file'] !== undefined) {
        throw new Error('Choose either --prompt or --prompt-file.');
      }
      const worker = readChoice('--worker', values.worker, WORKER_ADAPTER_IDS);
      const effort = readChoice('--effort', values.effort, EFFORT_LEVELS);
      const config = await loadRunConfig(readPath('--config', values.config));
      const result = await runWorker(config, {
        mode,
        worker,
        workdir: readPath('--workdir', values.workdir) ?? process.cwd(),
        prompt: values.prompt,
        promptFile: readPath('--prompt-file', values['prompt-file']),
        sessionId: values.session,
        resumeWrite: values['resume-write'],
        model: values.model,
        effort,
        escalation: values.escalation,
        worktree: values.worktree,
        contextFiles: values['context-file']?.map((file) => readPath('--context-file', file)),
        outFile: readPath('--out-file', values['out-file']),
      });
      console.log(values.json ? JSON.stringify(result, null, 2) : formatWorkerReceipt(result));
      return;
    }
    case 'preset':
      return handlePresetCommand(args);
    case 'ui': {
      const { values } = parseArgs({
        args,
        options: { ...sharedOptions, host: { type: 'string' }, port: { type: 'string' }, out: { type: 'string' } },
      });
      if (values.help) {
        console.log(help);
        return;
      }

      const host = values.host?.trim() || '127.0.0.1';
      let port = 3855;
      if (values.port !== undefined) {
        if (!/^\d+$/.test(values.port)) {
          throw new Error(`Invalid --port value "${values.port}". Expected an integer between 0 and 65535.`);
        }
        port = Number(values.port);
        if (!Number.isInteger(port) || port < 0 || port > 65535) {
          throw new Error(`Invalid --port value "${values.port}". Expected an integer between 0 and 65535.`);
        }
      }

      const handle = await startUiServer({
        host,
        port,
        configPath: readPath('--config', values.config),
        outDir: readPath('--out', values.out),
      });
      console.log(`Lorder UI listening on ${handle.url}`);

      await new Promise<void>((resolveExit) => {
        const shutdown = () => {
          void handle.close().finally(resolveExit);
        };
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
      });
      return;
    }
    case '--version':
    case '-v': {
      if (args.length > 0) throw new Error('Use lorder --version without additional arguments.');
      const manifest = await readFile(new URL('../package.json', import.meta.url), 'utf8');
      console.log(JSON.parse(manifest).version);
      return;
    }
    case undefined:
    case '--help':
    case '-h':
      if (args.length > 0) throw new Error('Use lorder --help without additional arguments.');
      console.log(help);
      return;
    default:
      throw new Error(`Unknown command "${command}". Run lorder --help.`);
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
