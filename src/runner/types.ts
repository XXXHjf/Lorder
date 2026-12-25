import type { EffortLevel, LorderConfig, WorkerAdapterId } from '../config/schema.js';

export const WORKER_MODES = ['exec', 'resume', 'inspect', 'review'] as const;
export type WorkerMode = (typeof WORKER_MODES)[number];

export interface WorkerRunRequest {
  mode: WorkerMode;
  worker?: WorkerAdapterId;
  workdir: string;
  prompt?: string;
  promptFile?: string;
  sessionId?: string;
  resumeWrite?: boolean;
  model?: string;
  effort?: EffortLevel;
  escalation?: boolean;
  worktree?: boolean;
  contextFiles?: string[];
  outFile?: string;
  timeoutMs?: number;
}

export interface TokenUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

export interface WorkerRunResult {
  worker: WorkerAdapterId;
  mode: WorkerMode;
  executable: string;
  model: string;
  effort: EffortLevel;
  sandbox: 'read-only' | 'workspace-write';
  sessionId: string | null;
  usage: TokenUsage | null;
  output: string;
  exitCode: number;
  stderr: string;
}

export interface AdapterRunContext {
  config: LorderConfig;
  mode: WorkerMode;
  workdir: string;
  prompt: string;
  model: string;
  effort: EffortLevel;
  sandbox: WorkerRunResult['sandbox'];
  sessionId: string | null;
  worktree: boolean;
  contextFiles: string[];
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

export interface WorkerAdapter {
  id: WorkerAdapterId;
  run(ctx: AdapterRunContext): Promise<WorkerRunResult>;
}

export interface ToolCheck {
  id: string;
  available: boolean;
  executable: string | null;
  version: string | null;
  source: 'localappdata' | 'home' | 'path' | 'configured' | 'missing';
  details: string;
}

export interface DoctorReport {
  platform: NodeJS.Platform;
  arch: string;
  node: ToolCheck;
  git: ToolCheck;
  workers: Record<WorkerAdapterId, ToolCheck>;
  checkedAt: string;
}
