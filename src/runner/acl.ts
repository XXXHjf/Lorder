import { resolve } from 'node:path';
import { spawnWithStdin } from './process.js';

export async function grantCodexSandboxReadAcl(filePath: string): Promise<void> {
  if (process.platform !== 'win32') return;

  try {
    await spawnWithStdin({
      executable: 'icacls.exe',
      args: [resolve(filePath), '/grant', 'CodexSandboxUsers:(R)'],
      cwd: process.cwd(),
    });
  } catch {
    // ACL changes are best-effort for machines without the Codex sandbox group or icacls.
  }
}
