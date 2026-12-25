import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { PresetRecordSchema, PresetStoreSchema, type PresetRecord, type PresetStore } from './schema.js';

export function resolveLorderHome(env = process.env): string {
  return env.LORDER_HOME?.trim() || join(homedir(), '.lorder');
}

export function resolvePresetsPath(presetsPath?: string, env = process.env): string {
  return presetsPath ? resolve(presetsPath) : join(resolveLorderHome(env), 'presets.json');
}

export function resolveGlobalActiveConfigPath(env = process.env): string {
  return join(resolveLorderHome(env), 'active.config.json');
}

export async function loadPresetStore(presetsPath?: string, env = process.env): Promise<PresetStore> {
  const path = resolvePresetsPath(presetsPath, env);
  let content: string;
  try {
    content = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { schemaVersion: 1, activePresetId: null, presets: [] };
    throw error;
  }
  return PresetStoreSchema.parse(JSON.parse(content.replace(/^\uFEFF/, '')));
}

export async function savePresetStore(store: PresetStore, presetsPath?: string, env = process.env): Promise<PresetStore> {
  const path = resolvePresetsPath(presetsPath, env);
  const validated = PresetStoreSchema.parse(store);
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  const temporaryPath = join(dir, `.lorder-presets-${randomUUID()}.tmp`);
  try {
    await writeFile(temporaryPath, `${JSON.stringify(validated, null, 2)}\n`, { flag: 'wx' });
    await rename(temporaryPath, path);
  } finally {
    await rm(temporaryPath, { force: true });
  }
  return validated;
}

export async function upsertPreset(preset: PresetRecord, presetsPath?: string, env = process.env): Promise<PresetStore> {
  const record = PresetRecordSchema.parse(preset);
  const store = await loadPresetStore(presetsPath, env);
  const index = store.presets.findIndex(({ id }) => id === record.id);
  if (index === -1) store.presets.push(record);
  else store.presets[index] = record;
  return savePresetStore(store, presetsPath, env);
}

export class PresetSelectionError extends Error {
  constructor(public readonly reason: 'missing' | 'active' | 'changed', id: string) {
    super(reason === 'changed' ? 'The active preset changed. Refresh before overwriting.'
      : reason === 'missing' ? `Preset "${id}" does not exist.` : `Cannot delete active preset "${id}".`);
  }
}

export async function replaceActivePreset(preset: PresetRecord, presetsPath: string, version: string): Promise<PresetStore> {
  const store = await loadPresetStore(presetsPath);
  if (store.activePresetId !== preset.id || store.presets.find(entry => entry.id === preset.id)?.updatedAt !== version) {
    throw new PresetSelectionError('changed', preset.id);
  }
  return savePresetStore({
    ...store,
    presets: store.presets.map(entry => entry.id === preset.id ? preset : entry),
  }, presetsPath);
}

export async function deletePreset(id: string, presetsPath?: string, env = process.env): Promise<PresetStore> {
  const store = await loadPresetStore(presetsPath, env);
  if (store.activePresetId === id) throw new PresetSelectionError('active', id);
  const index = store.presets.findIndex((preset) => preset.id === id);
  if (index === -1) throw new PresetSelectionError('missing', id);
  store.presets.splice(index, 1);
  return savePresetStore(store, presetsPath, env);
}

export async function setActivePresetId(id: string | null, presetsPath?: string, env = process.env): Promise<PresetStore> {
  const store = await loadPresetStore(presetsPath, env);
  if (id !== null && !store.presets.some((preset) => preset.id === id)) throw new PresetSelectionError('missing', id);
  return savePresetStore({ ...store, activePresetId: id }, presetsPath, env);
}
