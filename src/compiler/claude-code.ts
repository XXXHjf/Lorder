import type { LorderConfig } from '../config/schema.js';
import { compiledFile, renderRules, renderWorkerSkill, type CompiledFile } from './shared.js';

export function compileClaudeCode(config: LorderConfig): CompiledFile[] {
  const rules = ['<!-- LORDER:START -->', renderRules(config), '<!-- LORDER:END -->'].join('\n');

  return [
    compiledFile('claude-code', 'CLAUDE.md', rules),
    compiledFile('claude-code', '.claude/skills/lorder-worker/SKILL.md', renderWorkerSkill(config)),
  ];
}
