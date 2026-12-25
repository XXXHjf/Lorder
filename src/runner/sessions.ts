import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { WorkerAdapterId } from '../config/schema.js';
import { resolveLorderHome } from '../presets/store.js';
import { isMissingPath } from './process.js';
import type { WorkerRunResult } from './types.js';

function sessionPath(env: NodeJS.ProcessEnv, worker: WorkerAdapterId, sessionId: string, workdir: string): string {
  const key = createHash('sha256').update(JSON.stringify([workdir, sessionId])).digest('hex');
  return join(resolveLorderHome(env), 'sessions', worker, key);
}

export async function readSessionSandbox(
  env: NodeJS.ProcessEnv, worker: WorkerAdapterId, sessionId: string, workdir: string,
): Promise<WorkerRunResult['sandbox']> {
  try {
    const saved = await readFile(sessionPath(env, worker, sessionId, workdir), 'utf8');
    return saved === 'workspace-write' ? 'workspace-write' : 'read-only';
  } catch (error) {
    if (isMissingPath(error)) return 'read-only';
    throw error;
  }
}

export async function saveSessionSandbox(env: NodeJS.ProcessEnv, { worker, sessionId, sandbox }: WorkerRunResult, workdir: string) {
  if (!sessionId) return;
  const path = sessionPath(env, worker, sessionId, workdir);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, sandbox, 'utf8');
}
