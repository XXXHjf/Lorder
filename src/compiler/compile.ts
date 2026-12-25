import type { HostTarget, LorderConfig } from '../config/schema.js';
import { compileAntigravity } from './antigravity.js';
import { compileClaudeCode } from './claude-code.js';
import { compileCodex } from './codex.js';
import { compileCursor } from './cursor.js';
import type { CompiledFile } from './shared.js';

export type { CompiledFile, WrittenExportFile } from './shared.js';

const hostCompilers = {
  antigravity: compileAntigravity,
  codex: compileCodex,
  'claude-code': compileClaudeCode,
  cursor: compileCursor,
} satisfies Record<HostTarget, (config: LorderConfig) => CompiledFile[]>;

export function compileConfig(config: LorderConfig): CompiledFile[] {
  return config.export.hosts.flatMap((host) => hostCompilers[host](config));
}
