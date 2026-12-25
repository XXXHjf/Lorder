import type { LorderConfig } from '../config/schema.js';
import { compiledFile, renderRules, renderWorkerSkill, type CompiledFile } from './shared.js';

export function compileCodex(config: LorderConfig): CompiledFile[] {
  const rules = ['<!-- LORDER:START -->', renderRules(config), '<!-- LORDER:END -->'].join('\n');

  return [
    compiledFile('codex', 'AGENTS.md', rules),
    compiledFile('codex', '.codex/skills/lorder-worker/SKILL.md', renderWorkerSkill(config)),
  ];
}
