type CodexTomlKeys = { model?: string; model_reasoning_effort?: string };
type Block = { start: number; end: number; inner: string };

const tomlKeys = ['model', 'model_reasoning_effort'] as const;
const startMarker = '<!-- LORDER:START -->';
const endMarker = '<!-- LORDER:END -->';

function newlineFor(content: string): string {
  return content.match(/\r?\n/)?.[0] ?? '\n';
}

function scanTopLevelToml(content: string) {
  // Consume comments and quoted strings so that keys and table headers inside multiline values are skipped.
  const basicString = /"(?:\\.|[^"\\\r\n])*"/.source;
  const literalString = /'[^'\r\n]*'/.source;
  const tokens = new RegExp([
    `^[ \\t]*(?<table>\\[{1,2}(?:${basicString}|${literalString}|[^\\r\\n\\]"'])+\\]{1,2})[ \\t]*(?=#|$)`,
    `^(?<prefix>[ \\t]*(?<quote>["']?)(?<key>${tomlKeys.join('|')})\\k<quote>[ \\t]*=[ \\t]*)(?<value>${basicString}|${literalString})(?=[ \\t]*(?:#|$))`,
    /#[^\r\n]*/.source,
    /"""(?:\\[\s\S]|"(?!"")|[^"\\])*"""/.source,
    /'''[\s\S]*?'''/.source,
    basicString,
    literalString,
  ].join('|'), 'gm');
  const assignments: { key: keyof CodexTomlKeys; value: string; index: number }[] = [];
  for (const token of content.matchAll(tokens)) {
    const { table, prefix, key, value } = token.groups!;
    if (table) return { assignments, tableIndex: token.index };
    if (key) assignments.push({ key: key as keyof CodexTomlKeys, value, index: token.index + prefix.length });
  }
  return { assignments, tableIndex: content.length };
}

export function readTopLevelTomlKeys(content: string): CodexTomlKeys {
  const keys: CodexTomlKeys = {};
  for (const { key, value } of scanTopLevelToml(content.replace(/^\uFEFF/, '')).assignments) {
    keys[key] = value.startsWith("'") ? value.slice(1, -1) : JSON.parse(value.replace(/\\(\\|U[\da-fA-F]{8})/g, (escape, code: string) =>
      code === '\\' ? escape : JSON.stringify(String.fromCodePoint(parseInt(code.slice(1), 16))).slice(1, -1)));
  }
  return keys;
}

export function upsertTopLevelTomlKeys(content: string, updates: CodexTomlKeys): string {
  const eol = newlineFor(content);
  const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = content.slice(bom.length);
  const { assignments, tableIndex } = scanTopLevelToml(text);
  const updated = new Set<keyof CodexTomlKeys>();
  let beforeTable = '';
  let cursor = 0;
  for (const { key, value, index } of assignments) {
    const update = updates[key];
    if (update === undefined) continue;
    beforeTable += text.slice(cursor, index) + JSON.stringify(update);
    cursor = index + value.length;
    updated.add(key);
  }
  beforeTable += text.slice(cursor, tableIndex);

  const missing = tomlKeys.filter((key) => updates[key] !== undefined && !updated.has(key));
  if (missing.length) {
    if (beforeTable && !beforeTable.endsWith('\n')) beforeTable += eol;
    beforeTable += missing.map((key) => `${key} = ${JSON.stringify(updates[key])}${eol}`).join('');
  }
  return bom + beforeTable + text.slice(tableIndex);
}

function legacyBlock(content: string): Block | null {
  const heading = /^# 后台工兵执行边界（受主控派活时）[ \t]*$/m.exec(content);
  if (!heading) return null;
  const nextHeading = /^#{1,6}[ \t]/m.exec(content.slice(heading.index + heading[0].length));
  const end = nextHeading ? heading.index + heading[0].length + nextHeading.index : content.length;
  const section = content.slice(heading.index, end);
  const inner = section.replace(/(?:\r?\n[ \t]*)+$/, '');
  return { start: heading.index, end: heading.index + inner.length, inner };
}

function markerBlock(content: string): Block | null {
  const match = /<!-- LORDER:START -->([\s\S]*?)<!-- LORDER:END -->/.exec(content);
  if (!match) return null;
  return { start: match.index, end: match.index + match[0].length, inner: match[1].trim() };
}

export function extractLegacyCodexWorkerBlock(content: string): string | null {
  return legacyBlock(content)?.inner ?? null;
}

export function extractMarkerBlock(content: string): string | null {
  return markerBlock(content)?.inner ?? null;
}

export function reconcileMarkerBlock(content: string, blockInner: string | null): string {
  const eol = newlineFor(content);
  const marked = markerBlock(content);
  const block = marked ?? legacyBlock(content);
  const replacement = blockInner === null
    ? ''
    : [startMarker, blockInner.trim().replace(/\r?\n/g, eol), endMarker].join(eol);
  if (block) {
    const suffix = content.slice(block.end);
    // The final line break belongs to an appended marker, so repeated switches do not accumulate it.
    const retainedSuffix = marked && blockInner === null && suffix === eol ? '' : suffix;
    return content.slice(0, block.start) + replacement + retainedSuffix;
  }
  if (!replacement) return content;

  const separator = content && !content.endsWith(eol + eol) ? (content.endsWith(eol) ? eol : eol + eol) : '';
  return content + separator + replacement + eol;
}
