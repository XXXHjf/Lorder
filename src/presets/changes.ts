import { lstat, mkdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { saveConfigFile } from '../config/io.js';
import type { LorderConfig } from '../config/schema.js';

export function isAbsent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

export async function previousBytes(path: string) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1) throw new Error(`Refusing to modify linked or non-regular file "${path}".`);
    return await readFile(path);
  } catch (error) {
    if (isAbsent(error)) return null;
    throw error;
  }
}

// Keep only the files touched by this activation. Never replace an entire user directory.
export class ActivationChanges {
  private readonly undo: Array<() => Promise<unknown>> = [];

  onRollback(restore: () => Promise<unknown>) {
    this.undo.push(restore);
  }

  private async prepare(path: string) {
    const parent = dirname(resolve(path));
    const created = await mkdir(parent, { recursive: true });
    if (created) {
      this.onRollback(async () => {
        for (let dir = parent; dir !== dirname(created); dir = dirname(dir)) {
          try {
            await rmdir(dir);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOTEMPTY') return;
            if (!isAbsent(error)) throw error;
          }
        }
      });
    }
    return previousBytes(path);
  }

  async writeText(path: string, content: string) {
    const before = await this.prepare(path);
    if (before?.equals(Buffer.from(content))) return;
    this.onRollback(() => before === null ? rm(path, { force: true }) : writeFile(path, before));
    await writeFile(path, content, 'utf8');
  }

  writeJson(path: string, value: unknown) {
    return this.writeText(path, `${JSON.stringify(value, null, 2)}\n`);
  }

  async saveConfig(path: string, config: LorderConfig) {
    const before = await this.prepare(path);
    await saveConfigFile(path, config);
    this.onRollback(() => before === null ? rm(path, { force: true }) : writeFile(path, before));
  }

  async removeLocalSkill(path: string) {
    const before = await previousBytes(path);
    if (before === null) return;
    await rm(path);
    this.onRollback(() => writeFile(path, before));
    const dir = dirname(path);
    try {
      await rmdir(dir);
      this.onRollback(() => mkdir(dir));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY' && !isAbsent(error)) throw error;
    }
  }

  async rollback(reason: unknown) {
    const errors: unknown[] = [];
    for (const restore of this.undo.reverse()) {
      try {
        await restore();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) {
      throw new AggregateError(errors, `${reason}. Rollback incomplete: ${errors.join(' | ')}`, { cause: reason });
    }
  }
}
