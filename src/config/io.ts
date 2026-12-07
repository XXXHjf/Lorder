import { link, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseConfig, type LorderConfig } from './schema.js';

export const DEFAULT_CONFIG_FILENAME = 'lorder.config.json';
let temporaryFileSequence = 0;

export function resolveConfigPath(configPath?: string, cwd = process.cwd()): string {
  return resolve(cwd, configPath ?? DEFAULT_CONFIG_FILENAME);
}

export async function loadConfigFile(configPath: string): Promise<LorderConfig> {
  let content: string;
  try {
    content = await readFile(configPath, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new Error(`Config file not found at "${configPath}". Run lorder init to create it.`, { cause: error });
    }
    throw error;
  }

  let input: unknown;
  try {
    input = JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`Invalid JSON in config file "${configPath}".`, { cause: error });
  }
  return parseConfig(input);
}

async function writeConfigFile(
  configPath: string,
  config: LorderConfig,
  publish: (temporaryPath: string, configPath: string) => Promise<void>,
): Promise<LorderConfig> {
  const validated = parseConfig(config);
  const directory = dirname(configPath);
  await mkdir(directory, { recursive: true });
  const temporaryPath = join(directory, `.lorder-${process.pid}-${Date.now()}-${temporaryFileSequence++}.tmp`);
  const temporaryFile = await open(temporaryPath, 'wx');

  try {
    try {
      await temporaryFile.writeFile(`${JSON.stringify(validated, null, 2)}\n`, 'utf8');
    } finally {
      await temporaryFile.close();
    }
    await publish(temporaryPath, configPath);
  } finally {
    await rm(temporaryPath, { force: true });
  }
  return validated;
}

export function saveConfigFile(configPath: string, config: LorderConfig): Promise<LorderConfig> {
  return writeConfigFile(configPath, config, rename);
}

export async function createConfigFile(configPath: string, config: LorderConfig): Promise<LorderConfig> {
  try {
    return await writeConfigFile(configPath, config, link);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw new Error(`Config file already exists at "${configPath}". Use --force to replace it.`, { cause: error });
    }
    throw error;
  }
}
