import { createDefaultConfig } from '../config/presets.js';
import type { LorderConfig } from '../config/schema.js';
import { resolveAntigravityBinary } from './adapters/antigravity.js';
import { resolveClaudeBinary } from './adapters/claude-code.js';
import { resolveCodexBinary } from './adapters/codex.js';
import { findExecutableInPath, processDiagnostics, resolveConfiguredExecutable, spawnWithStdin } from './process.js';
import type { DoctorReport, ToolCheck } from './types.js';

interface ResolvedTool {
  executable: string;
  source: Exclude<ToolCheck['source'], 'missing'>;
}

async function checkTool(
  id: string,
  resolveTool: () => Promise<ResolvedTool | null>,
  env: NodeJS.ProcessEnv,
  configured?: string,
  checkVersion = true,
): Promise<ToolCheck> {
  const unavailable: ToolCheck = {
    id, available: false, executable: null, version: null,
    source: configured ? 'configured' : 'missing',
    details: configured ? 'Configured executable not found: "' + configured + '".' : 'Executable not found.',
  };

  try {
    const resolved = await resolveTool();
    if (!resolved) return unavailable;
    const { executable, source } = resolved;
    unavailable.executable = executable;

    if (!checkVersion) {
      return { id, executable, source, available: true, version: null, details: 'Configured command found. Version was not checked.' };
    }
    const result = await spawnWithStdin({
      executable, args: ['--version'], cwd: process.cwd(), env, timeoutMs: 5000,
    });
    if (result.exitCode !== 0) {
      const details = '--version exited with code ' + result.exitCode + '. ' + processDiagnostics(result);
      return { ...unavailable, details: details.trim() };
    }
    const version = result.stdout.trim() || result.stderr.trim();
    if (!version) return { ...unavailable, details: '--version returned no output.' };
    return { id, executable, source, available: true, version, details: 'Version check passed.' };
  } catch (error) {
    return { ...unavailable, details: error instanceof Error ? error.message : String(error) };
  }
}

export async function runDoctor(
  config: LorderConfig = createDefaultConfig(),
  env = process.env,
  { probeConfigured = true }: { probeConfigured?: boolean } = {},
): Promise<DoctorReport> {
  const codexPath = config.workers.codex.binaryPath.trim();
  const claudePath = config.workers['claude-code'].binaryPath.trim();
  const agyPath = config.workers.antigravity.binaryPath.trim();
  const custom = config.workers.custom;
  const customCommand = custom.command.trim();
  const customEnv = { ...env, ...custom.env };
  const [node, git, codex, claude, antigravity, customCheck] = await Promise.all([
    checkTool('node', async () => ({ executable: process.execPath, source: 'configured' }), env, process.execPath),
    checkTool('git', async () => {
      const executable = await findExecutableInPath('git', env);
      return executable ? { executable, source: 'path' } : null;
    }, env),
    checkTool('codex', () => resolveCodexBinary(codexPath, env), env, codexPath, probeConfigured || !codexPath),
    checkTool('claude-code', () => resolveClaudeBinary(claudePath, env), env, claudePath, probeConfigured || !claudePath),
    checkTool('antigravity', () => resolveAntigravityBinary(agyPath, env), env, agyPath, probeConfigured || !agyPath),
    checkTool('custom', async () => {
      const executable = customCommand ? await resolveConfiguredExecutable(customCommand, customEnv) : null;
      return executable ? { executable, source: 'configured' } : null;
    }, customEnv, customCommand, false),
  ]);

  return {
    platform: process.platform, arch: process.arch, node, git,
    workers: { codex, 'claude-code': claude, antigravity, custom: customCheck },
    checkedAt: new Date().toISOString(),
  };
}
