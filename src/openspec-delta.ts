import { headings, markdownBody, markdownLines } from './markdown.js';

const operations = ['added', 'modified', 'removed', 'renamed'] as const;
type Operation = typeof operations[number];
type Heading = ReturnType<typeof headings>[number];
type Span = { start: number; end: number; body: string; children: Heading[]; visible: string[] };
type Requirement = { name: string; body: string; source?: Span };
type Delta = { kind: 'added' | 'modified'; requirement: Requirement } | { kind: 'removed'; name: string } |
  { kind: 'renamed'; name: string; to: string };

function document(text: string) {
  const lines = markdownLines(text);
  const starts = [0, ...[...text.matchAll(/\r?\n/g)].map((match) => match.index + match[0].length)];
  if (lines[0]?.raw.replace(/^\uFEFF/, '').trim() === '---') {
    const end = lines.findIndex(({ raw }, index) => index > 0 && /^(?:---|\.\.\.)\s*$/.test(raw));
    if (end >= 0) for (let i = 0; i <= end; i++) lines[i].visible = '';
  }
  const items = headings(lines);
  function span(heading: Heading): Span {
    const following = items.find((item) => item.index > heading.index && item.level <= heading.level);
    const endLine = following?.index ?? lines.length;
    const start = starts[heading.index] ?? text.length;
    const end = starts[endLine] ?? text.length;
    return {
      start, end, body: markdownBody(text.slice(start, end)),
      children: items.filter((item) => item.index > heading.index && item.index < endLine),
      visible: lines.slice(heading.end, endLine).map(({ visible }) => visible),
    };
  }
  return { items, span };
}

function requirementName(title: string) {
  return /^Requirement:\s*(\S.*)$/i.exec(title)?.[1].replace(/\s+#+\s*$/, '').trim();
}

function requirement(doc: ReturnType<typeof document>, heading: Heading, path: string): Requirement {
  const name = requirementName(heading.title);
  if (!name) throw new Error(`${path}:${heading.index + 1}: expected a ### Requirement: name heading.`);
  const source = doc.span(heading);
  return { name, body: source.body, source };
}

function validateRequirement(item: Requirement, path: string) {
  const lines = markdownLines(item.body);
  const scenarios = headings(lines).filter(({ level }) => level === 4);
  const firstScenario = scenarios[0];
  const statement = lines.slice(1, firstScenario?.index ?? lines.length).map(({ visible }) => visible).join(' ');
  if (!/\b(?:SHALL|MUST)\b/.test(statement) || !firstScenario) {
    throw new Error(`${path}: requirement "${item.name}" needs a SHALL/MUST statement and a scenario.`);
  }
  for (const [index, scenario] of scenarios.entries()) {
    const body = lines.slice(scenario.end, scenarios[index + 1]?.index ?? lines.length);
    if (!/^Scenario:\s*\S/i.test(scenario.title) || !body.some(({ visible }) => visible.trim())) {
      throw new Error(`${path}: requirement "${item.name}" needs a named Scenario heading with a nonempty body.`);
    }
  }
}

function compareScenarios(before: Requirement, after: Requirement, path: string) {
  const names = (body: string) => headings(markdownLines(body)).filter(({ level }) => level === 4)
    .map(({ title }) => title.replace(/^Scenario:\s*/i, '').trim());
  const remaining = new Map<string, number>();
  for (const name of names(after.body)) remaining.set(name, (remaining.get(name) ?? 0) + 1);
  const missing = names(before.body).filter((name) => {
    const count = remaining.get(name) ?? 0;
    if (count) remaining.set(name, count - 1);
    return count === 0;
  });
  if (missing.length) throw new Error(`${path}: MODIFIED requirement "${after.name}" omits scenario(s): ${missing.join(', ')}.`);
}

function parseDelta(text: string, path: string) {
  const doc = document(text);
  const deltas: Delta[] = [];
  const seen = new Set<Operation>();
  const known = doc.items.filter(({ level, title }) => level === 2 && operations.some((kind) => title.toLowerCase() === `${kind} requirements`));
  const blocks = known.map((heading) => ({ heading, span: doc.span(heading) }));
  for (const item of doc.items) {
    if (item.level === 3 && requirementName(item.title) && !blocks.some(({ span }) => span.children.includes(item))) {
      throw new Error(`${path}:${item.index + 1}: requirement sits outside an OpenSpec delta section.`);
    }
  }
  for (const { heading, span } of blocks) {
    const kind = heading.title.toLowerCase().split(' ')[0] as Operation;
    if (seen.has(kind)) throw new Error(`${path}: duplicate ${heading.title} section.`);
    seen.add(kind);
    const start = deltas.length;
    if (kind === 'renamed') {
      let from: string | undefined;
      for (const line of span.visible) {
        const pair = /^\s*(?:[-*+]\s*)?(FROM|TO):\s*`?###\s*Requirement:\s*(.+?)`?\s*$/.exec(line);
        if (!pair) {
          if (/^\s*(?:[-*+]\s*)?(?:FROM|TO)\s*:/i.test(line)) throw new Error(`${path}: invalid FROM/TO rename entry.`);
          continue;
        }
        const name = requirementName(`Requirement: ${pair[2]}`)!;
        if (pair[1] === 'FROM' && from === undefined) from = name;
        else if (pair[1] === 'TO' && from !== undefined) {
          deltas.push({ kind, name: from, to: name });
          from = undefined;
        } else throw new Error(`${path}: pair each FROM requirement with its TO requirement.`);
      }
      if (from !== undefined) throw new Error(`${path}: missing TO for "${from}".`);
    } else {
      for (const child of span.children.filter(({ level }) => level === 3)) {
        const entry = requirement(doc, child, path);
        if (kind === 'removed') deltas.push({ kind, name: entry.name });
        else {
          validateRequirement(entry, path);
          deltas.push({ kind, requirement: { name: entry.name, body: entry.body } });
        }
      }
      if (kind === 'removed') for (const line of span.visible) {
        const match = /^\s*[-*+]\s*`?###\s*Requirement:\s*(.+?)`?\s*$/.exec(line);
        if (match) deltas.push({ kind, name: requirementName(`Requirement: ${match[1]}`)! });
      }
    }
    if (deltas.length === start) throw new Error(`${path}: ${heading.title} needs at least one requirement.`);
  }
  if (!deltas.length) throw new Error(`${path}: no recognized requirement deltas.`);
  const purpose = doc.items.find(({ level, title }) => level === 2 && title.toLowerCase() === 'purpose');
  return { deltas, purpose: purpose ? markdownBody(doc.span(purpose).visible.join('\n')) : '' };
}

const folded = (name: string) => name.toLowerCase().replace(/\s+/g, ' ');

export function mergeOpenSpecDelta(before: string | undefined, delta: string, specPath: string, deltaPath: string, retire: boolean) {
  const { deltas, purpose } = parseDelta(delta, deltaPath);
  const doc = before === undefined ? undefined : document(before);
  const sections = doc?.items.filter(({ level, title }) => level === 2 && title.toLowerCase() === 'requirements') ?? [];
  if (doc && sections.length !== 1) throw new Error(`${specPath}: expected one ## Requirements section.`);
  const section = sections[0] && doc?.span(sections[0]);
  const originals = doc && section ? section.children.filter(({ level }) => level === 3)
    .map((item) => requirement(doc, item, specPath)) : [];
  const requirements = new Map(originals.map((item) => [item.name, item]));
  if (new Set(originals.map(({ name }) => folded(name))).size !== originals.length) {
    throw new Error(`${specPath}: duplicate requirement names.`);
  }
  const expect = (name: string) => {
    const item = requirements.get(name);
    if (!item) throw new Error(`${deltaPath}: requirement "${name}" was not found in ${specPath}.`);
    return item;
  };
  const available = (name: string, exception?: string) => {
    if ([...requirements.keys()].some((current) => current !== exception && folded(current) === folded(name))) {
      throw new Error(`${deltaPath}: requirement "${name}" already exists in ${specPath}.`);
    }
  };
  const removals = new Set(deltas.flatMap((item) => item.kind === 'removed' ? [folded(item.name)] : []));
  const unique = new Set<string>();
  for (const item of deltas) {
    const name = 'requirement' in item ? item.requirement.name : item.name;
    const key = `${item.kind}:${folded(name)}`;
    if (unique.has(key)) throw new Error(`${deltaPath}: duplicate ${item.kind.toUpperCase()} requirement "${name}".`);
    unique.add(key);
  }
  for (const delta of deltas) if (delta.kind === 'renamed') {
    const item = expect(delta.name);
    if (delta.name === delta.to || removals.has(folded(delta.name)) || removals.has(folded(delta.to))) {
      throw new Error(`${deltaPath}: conflicting rename of "${delta.name}" to "${delta.to}".`);
    }
    available(delta.to, delta.name);
    requirements.delete(delta.name);
    requirements.set(delta.to, { ...item, name: delta.to, body: item.body.replace(/^[^\n]+/, `### Requirement: ${delta.to}`) });
  }
  for (const delta of deltas) if (delta.kind === 'removed') {
    expect(delta.name);
    requirements.delete(delta.name);
  }
  for (const delta of deltas) if (delta.kind === 'modified') {
    const item = expect(delta.requirement.name);
    compareScenarios(item, delta.requirement, deltaPath);
    requirements.set(item.name, { ...delta.requirement, source: item.source });
  }
  for (const delta of deltas) if (delta.kind === 'added') {
    if (removals.has(folded(delta.requirement.name))) throw new Error(`${deltaPath}: use MODIFIED to replace "${delta.requirement.name}".`);
    available(delta.requirement.name);
    requirements.set(delta.requirement.name, delta.requirement);
  }
  if (!requirements.size) {
    if (!retire) throw new Error(`${deltaPath}: removing the last requirement needs retire_capabilities: true in .openspec.yaml.`);
    return undefined;
  }
  if (before === undefined || !section) {
    const capability = specPath.split('/').slice(-2, -1)[0];
    return `# ${capability} Specification\n\n## Purpose\n\n${purpose || `Defines the expected behavior of ${capability}.`}\n\n## Requirements\n\n` +
      [...requirements.values()].map(({ body }) => body).join('\n\n') + '\n';
  }

  const bySource = new Map([...requirements.values()].map((item) => [item.source, item]));
  const eol = before.includes('\r\n') ? '\r\n' : '\n';
  const edits = originals.flatMap((item) => {
    const { start, end } = item.source!;
    const result = bySource.get(item.source);
    if (result?.body === item.body) return [];
    return [{ start, end, text: result ? result.body.replace(/\n/g, eol) + (end < before.length ? eol + eol : eol) : '' }];
  });
  const additions = [...requirements.values()].filter((item) => item.source === undefined);
  if (additions.length) {
    const prefix = before.slice(0, section.end);
    const gap = prefix.endsWith(eol + eol) ? '' : prefix.endsWith(eol) ? eol : eol + eol;
    edits.push({ start: section.end, end: section.end, text: gap + additions.map(({ body }) => body.replace(/\n/g, eol)).join(eol + eol) + eol + (section.end < before.length ? eol : '') });
  }
  return edits.reverse().reduce((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), before);
}
