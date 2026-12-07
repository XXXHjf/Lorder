import type { LorderConfig, ValidationIssue, WorkerAdapterId } from '../../src/config/schema.js';
import type { DELEGATION_PRESETS } from '../../src/config/presets.js';
import type { CompiledFile, WrittenExportFile } from '../../src/compiler/shared.js';
import type { DoctorReport } from '../../src/runner/types.js';

export interface ConfigResponse {
  config: LorderConfig;
  configPath: string;
  exists: boolean;
  presets: typeof DELEGATION_PRESETS;
  modelPresets: Record<WorkerAdapterId, readonly string[]>;
}

export interface SaveConfigResponse {
  config: LorderConfig;
  configPath: string;
  saved: boolean;
}

export interface CompileResponse {
  config: LorderConfig;
  outDir: string;
  files: WrittenExportFile[];
}

export interface PreviewResponse {
  files: CompiledFile[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly issues: ValidationIssue[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    issues?: ValidationIssue[];
  };

  if (!response.ok) {
    const issueDetails = Array.isArray(data.issues)
      ? data.issues.map((issue) => `${issue.path.map(String).join('.') || 'config'}: ${issue.message}`)
      : [];
    const message = [data.error ?? `Request failed (${response.status})`, ...issueDetails].join(' — ');
    throw new ApiError(message, response.status, data.issues ?? []);
  }

  return data as T;
}

export function fetchConfig(): Promise<ConfigResponse> {
  return requestJson<ConfigResponse>('/api/config');
}

export function saveConfig(config: LorderConfig): Promise<SaveConfigResponse> {
  return requestJson<SaveConfigResponse>('/api/config', {
    method: 'PUT',
    body: JSON.stringify(config),
  });
}

export function previewCompile(config: LorderConfig): Promise<PreviewResponse> {
  return requestJson<PreviewResponse>('/api/preview', {
    method: 'POST',
    body: JSON.stringify(config),
  });
}

export function compileConfigToDisk(config: LorderConfig): Promise<CompileResponse> {
  return requestJson<CompileResponse>('/api/compile', {
    method: 'POST',
    body: JSON.stringify(config),
  });
}

export function fetchDoctor(): Promise<DoctorReport> {
  return requestJson<DoctorReport>('/api/doctor');
}
