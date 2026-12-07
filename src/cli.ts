#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { writeCompiledOutputs } from './compiler/index.js';
import { createConfigFile, loadConfigFile, resolveConfigPath, saveConfigFile } from './config/io.js';
import { createDefaultConfig } from './config/presets.js';
import { EFFORT_LEVELS, PRESET_LEVELS, RULE_LANGUAGES, WORKER_ADAPTER_IDS } from './config/schema.js';
import { formatWorkerReceipt, runDoctor, runWorker, WORKER_MODES, type DoctorReport } from './runner/index.js';
import { isMissingPath } from './runner/process.js';
import { startUiServer } from './server/index.js';

const help = `Usage:
  lorder init [--config <path>] [--level L1|L2|L3|L4] [--lang en|zh-CN] [--force]
  lorder compile [--config <path>] [--out <dir>]
  lorder doctor [--config <path>] [--json]
  lorder run --mode <exec|resume|inspect|review> [--worker codex|claude-code|custom]
      [--workdir <dir>] [--prompt <text> | --prompt-file <path>] [--session <id>]
      [--model <name>] [--effort low|medium|high|xhigh] [--escalation] [--worktree]
      [--context-file <path>] [--out-file <path>] [--config <path>] [--json]
  lorder ui [--host <host>] [--port <port>] [--config <path>] [--out <dir>]

Commands:
  init     Create a config file. Defaults to level L2 and language en.
  compile  Write the rules and skills for the configured hosts.
  doctor   Check Node.js, Git, and worker executables.
  run      Run a worker in the current directory or in --workdir.
  ui       Start the local bilingual web console (default: 127.0.0.1:3855).

Options:
  --config <path>  Config file path (default: lorder.config.json).
  --level <level>  Delegation preset for init.
  --lang <lang>    Rule language for init.
  --force         Replace an existing config file during init.
  --out <dir>     Override the config's export directory during compile.
  --json          Print the doctor report or run result as JSON.
  --context-file  Add a Codex context path. Repeat as needed.
  -h, --help      Show this help message.`;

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
      const config = await loadConfigFile(resolveConfigPath(readPath('--config', values.config)));
      const result = await runWorker(config, {
        mode,
        worker,
        workdir: readPath('--workdir', values.workdir) ?? process.cwd(),
        prompt: values.prompt,
        promptFile: readPath('--prompt-file', values['prompt-file']),
        sessionId: values.session,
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
