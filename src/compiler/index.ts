import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { LorderConfig } from '../config/schema.js';
import { compileConfig } from './compile.js';
import type { WrittenExportFile } from './shared.js';

export { compileConfig } from './compile.js';
export type { CompiledFile, WrittenExportFile } from './shared.js';

export async function writeCompiledOutputs(
  config: LorderConfig,
  outDir = config.export.outDir,
  cwd = process.cwd(),
): Promise<WrittenExportFile[]> {
  const destination = resolve(cwd, outDir);
  const written: WrittenExportFile[] = [];

  for (const { host, relativePath, content } of compileConfig(config)) {
    const absolutePath = resolve(destination, relativePath);
    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, content, 'utf8');
    written.push({ host, relativePath, absolutePath, bytes: Buffer.byteLength(content, 'utf8') });
  }

  return written;
}
