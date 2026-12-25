import type { LorderConfig } from '../config/schema.js';
import { compiledFile, renderRules, renderWorkerSkill, ruleDescription, type CompiledFile } from './shared.js';

export function compileAntigravity(config: LorderConfig): CompiledFile[] {
  const adaptive = config.delegation.strategy === 'adaptive';
  const manifest = {
    name: 'lorder',
    displayName: 'Lorder',
    version: '0.1.0',
    description: ruleDescription(config.ruleLanguage),
    suggestedPrompts: config.ruleLanguage === 'en'
      ? ['Choose how to delegate this task.', adaptive ? 'Draft a concise worker brief.' : 'Draft a five-part worker brief.', 'Review the current changes.']
      : ['为这项任务确定分工。', adaptive ? '简要说明工兵任务。' : '起草一份五要素任务单。', '审查当前改动。'],
  };

  return [
    compiledFile('antigravity', 'plugin.json', JSON.stringify(manifest, null, 2)),
    compiledFile('antigravity', 'rules/AGENTS.md', renderRules(config)),
    compiledFile('antigravity', 'skills/lorder-worker/SKILL.md', renderWorkerSkill(config)),
  ];
}
