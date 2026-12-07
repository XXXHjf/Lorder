import type { LorderConfig } from '../config/schema.js';
import { compiledFile, renderRules, ruleDescription, type CompiledFile } from './shared.js';

export function compileCursor(config: LorderConfig): CompiledFile[] {
  const rules = [
    '---',
    `description: ${JSON.stringify(ruleDescription(config.ruleLanguage))}`,
    'globs: "**/*"',
    'alwaysApply: true',
    '---',
    '',
    renderRules(config),
  ].join('\n');

  return [compiledFile('cursor', '.cursor/rules/lorder.mdc', rules)];
}
