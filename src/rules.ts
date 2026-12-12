import { hash } from 'node:crypto';
import { type Card } from './cards.js';
import { headingAnchors, headings, markdownBody, markdownLines, replaceBody, resolveLink, samePath, sectionIndex } from './markdown.js';

export const ruleOperations = ['add', 'replace', 'remove'] as const;
export type RuleOperation = typeof ruleOperations[number];
export type RuleUpdate = { address: string; base: string; body: string; operation?: RuleOperation; removeScenarios?: string[] };
export type RuleEdit = { target: ReturnType<typeof ruleTarget>; update: RuleUpdate; id: string };

export class OverlappingRulesError extends Error {
  readonly conflicts: { ids: string[]; targets: string[] }[];

  constructor(conflicts: OverlappingRulesError['conflicts']) {
    super(conflicts.map(({ targets: [first, next] }) => `${first}: rules updates overlap with ${next}.`).join('\n'));
    this.conflicts = conflicts;
  }
}

export function ruleTarget(address: string, changes: string) {
  const link = resolveLink('.', address);
  if (link.kind !== 'local' || !/\.md$/i.test(link.target) || !link.fragment || link.line !== undefined ||
      link.target.toLowerCase().split('/').includes('.git')) {
    throw new Error(`${address}: rules updates require a project Markdown heading (file.md#heading).`);
  }
  if (samePath(link.target.slice(0, changes.length + 1), `${changes}/`)) {
    throw new Error('The rules heading must be in project documentation outside the change directory.');
  }
  return { address, path: link.target, anchor: link.fragment };
}

function locate(text: string, anchor: string, address: string) {
  const lines = markdownLines(text);
  const items = headingAnchors(lines);
  const index = sectionIndex(items, anchor);
  if (index < 0) throw new Error(`${address}: rules heading not found.`);
  const heading = items[index];
  const following = items.slice(index + 1).findIndex((item) => item.level <= heading.level);
  const next = following < 0 ? items.length : index + 1 + following;
  const end = items[next]?.start ?? lines.length;
  const body = markdownBody(lines.slice(heading.end, end).map(({ raw }) => raw).join('\n'));
  return { lines, items, index, heading, next, end, body };
}

function replaceRules(text: string, section: ReturnType<typeof locate>, body: string, address: string) {
  if (body === section.body) return text;
  const lines = markdownLines(`${body}\n\n# HASW section boundary`);
  if (!body.trim() || lines.at(-1)?.visible !== '# HASW section boundary') {
    throw new Error(`${address}: provide a nonempty rules body with closed code fences and HTML comments.`);
  }
  if (headings(lines.slice(0, -1)).some(({ level }) => level <= section.heading.level)) {
    throw new Error(`${address}: include the body only. Use headings deeper than the target heading.`);
  }
  const updated = replaceBody(text, section.heading.end, section.end, body);
  const before = section.items.slice(section.next).map(({ anchor }) => anchor);
  const after = headingAnchors(markdownLines(updated)).slice(section.index + 1);
  const next = after.findIndex(({ level }) => level <= section.heading.level);
  const remaining = next < 0 ? [] : after.slice(next).map(({ anchor }) => anchor);
  if (before.length !== remaining.length || before.some((anchor, i) => anchor !== remaining[i])) {
    throw new Error(`${address}: the rules update would change anchors outside the selected section.`);
  }
  return updated;
}

function fingerprint(section: ReturnType<typeof locate>, operation?: RuleOperation) {
  const content = operation === 'add' ? section.heading.title : section.body;
  return hash('sha256', `${section.heading.level}\n${content}`, 'hex');
}

function validScenarioAnchors(anchors: string[]) {
  return Array.isArray(anchors) && anchors.every((anchor) => typeof anchor === 'string' && /^[\p{L}\p{M}\p{N}_-]+$/u.test(anchor)) &&
    new Set(anchors).size === anchors.length;
}

export function stageRules(text: string, target: ReturnType<typeof ruleTarget>, input: string,
  operation?: RuleOperation, removeScenarios?: string[]): RuleUpdate {
  if (removeScenarios && !validScenarioAnchors(removeScenarios)) {
    throw new Error('Provide a distinct scenario heading anchor for each --remove-scenario option.');
  }
  const section = locate(text, target.anchor, target.address);
  const body = markdownBody(input);
  const update = { address: target.address, base: fingerprint(section, operation), body, operation, removeScenarios };
  editRules(text, section, update);
  return update;
}

export function renderRuleUpdates(updates: RuleUpdate[]) {
  return updates.map(({ body, ...update }) => {
    const metadata = JSON.stringify(update)
    .replace(/[<>]/g, (char) => char === '<' ? '\\u003c' : '\\u003e');
    let length = 3;
    for (const match of body.matchAll(/~{3,}/g)) length = Math.max(length, match[0].length + 1);
    const fence = '~'.repeat(length);
    return `<!-- hasw-rules ${metadata} -->\n\n${fence}markdown\n${body}\n${fence}`;
  }).join('\n\n');
}

export function readRuleUpdates(card: Card, heading: string): RuleUpdate[] {
  const sections = card.sections.filter((section) => section.title === heading);
  if (!sections.length) return [];
  const text = sections.length === 1 ? markdownBody(sections[0].lines.map(({ raw }) => raw).join('\n')) : '';
  const matches = [...text.matchAll(/<!-- (?:hasw|isw)-rules ([^\n]+) -->\n\n(~{3,})markdown\n([\s\S]*?)\n\2(?=\n\n<!-- (?:hasw|isw)-rules |$)/g)];
  try {
    if (matches.length && matches.map((match) => match[0]).join('\n\n') === text) return matches.map((match) => {
      const metadata = JSON.parse(match[1]) as Partial<RuleUpdate> | null;
      const body = match[3];
      if (typeof metadata?.address !== 'string' || typeof metadata.base !== 'string' ||
          !/^[a-f0-9]{64}$/.test(metadata.base) ||
          (metadata.operation !== undefined && !ruleOperations.includes(metadata.operation)) ||
          (metadata.removeScenarios !== undefined && (!validScenarioAnchors(metadata.removeScenarios) ||
            (metadata.operation !== undefined && metadata.operation !== 'replace'))) ||
          (metadata.operation === 'remove' ? body !== '' : !body.trim())) throw new Error();
      return { address: metadata.address, base: metadata.base, body, operation: metadata.operation, removeScenarios: metadata.removeScenarios };
    });
  } catch {
    // A malformed update must be saved again before it can be applied.
  }
  throw new Error(`${card.path}: invalid rules update. Save it with hasw update ${card.id} --section rules.`);
}

function editRules(text: string, section: ReturnType<typeof locate>, { address, body, operation }: RuleUpdate) {
  if (operation !== 'add' && operation !== 'remove') {
    if (!body.trim()) throw new Error('Provide the new rules as Markdown.');
    return replaceRules(text, section, body, address);
  }
  if (operation === 'add') {
    const additions = headingAnchors(markdownLines(body));
    const childLevel = section.heading.level + 1;
    if (additions[0]?.index !== 0 || additions[0]?.level !== childLevel || additions.some(({ level }) => level < childLevel)) {
      throw new Error(`${address}: start with a new heading one level deeper than the target heading.`);
    }
    const existing = new Set(section.items.slice(section.index + 1, section.next)
      .filter(({ level }) => level === childLevel).map(({ base }) => base));
    for (const { base, title } of additions.filter(({ level }) => level === childLevel)) {
      if (existing.has(base)) throw new Error(`${address}: heading "${title}" already exists.`);
      existing.add(base);
    }
    const probe = markdownLines(`${body}\n\n# HASW section boundary`);
    if (probe.at(-1)?.visible !== '# HASW section boundary') {
      throw new Error(`${address}: close code fences and HTML comments inside the addition.`);
    }
    const updated = replaceBody(text, section.end, section.end, body);
    const expected = section.items.map(({ anchor }) => anchor);
    const actual = headingAnchors(markdownLines(updated)).map(({ anchor }) => anchor);
    actual.splice(section.next, additions.length);
    if (expected.join('\n') !== actual.join('\n')) {
      throw new Error(`${address}: the rules update would change anchors outside the new section.`);
    }
    return updated;
  }

  if (section.heading.level === 1 || body !== '') {
    throw new Error(`${address}: removal takes no Markdown and requires a section below a document heading.`);
  }
  const starts = [0, ...[...text.matchAll(/\r?\n/g)].map((match) => match.index + match[0].length)];
  const updated = text.slice(0, starts[section.heading.start]) + text.slice(starts[section.end] ?? text.length);
  const expected = section.items.filter((_, index) => index < section.index || index >= section.next);
  const actual = headingAnchors(markdownLines(updated));
  if (expected.length !== actual.length || expected.some(({ anchor }, index) => actual[index].anchor !== anchor)) {
    throw new Error(`${address}: the rules update would change anchors outside the removed section.`);
  }
  return updated;
}

type RuleSection = ReturnType<typeof locate>;
type Scenario = { anchor: string; title: string; body: string };

function scenarios(section: RuleSection) {
  const groups = new Map<string, Scenario[]>();
  const parents: RuleSection['items'] = [];
  for (let index = section.index + 1; index < section.next; index++) {
    const heading = section.items[index];
    while (parents.length && parents.at(-1)!.level >= heading.level) parents.pop();
    parents.push(heading);
    if (!/^(?:Scenario(?: Outline| Template)?|Сценарий|Структура сценария):\s*\S/iu.test(heading.title)) continue;
    const key = JSON.stringify(parents.map(({ base }) => base));
    let next = index + 1;
    while (next < section.next && section.items[next].level > heading.level) next++;
    const end = section.items[next]?.start ?? section.end;
    const body = markdownBody(section.lines.slice(heading.end, end).map(({ raw }) => raw).join('\n'));
    const group = groups.get(key) ?? [];
    group.push({ anchor: heading.anchor, title: heading.title, body });
    groups.set(key, group);
  }
  return groups;
}

function checkScenarioRemovals(before: Map<string, Scenario[]>, after: Map<string, Scenario[]>, update: RuleUpdate) {
  const missing: Scenario[] = [];
  for (const [key, previous] of before) {
    const retained = after.get(key) ?? [];
    if (retained.length >= previous.length) continue;
    const remaining = [...previous];
    // Duplicate titles within the same scope need a matching body to identify which anchor disappeared.
    for (const choice of retained) {
      const match = remaining.findIndex((item) => item.body === choice.body);
      if (match < 0 || remaining.filter((item) => item.body === choice.body).length > 1) {
        throw new Error(`${update.address}: ambiguous removal of duplicate scenario headings. Target the exact heading with --operation remove.`);
      }
      remaining.splice(match, 1);
    }
    missing.push(...remaining);
  }
  const approved = new Set(update.removeScenarios ?? []);
  const errors = missing.filter(({ anchor }) => !approved.delete(anchor)).map(({ anchor, title }) =>
    `${update.address}: replacement would remove scenario "${title}" (#${anchor}). Keep it or stage again with --remove-scenario ${anchor}.`);
  for (const anchor of approved) errors.push(`${update.address}: --remove-scenario ${anchor} does not match a removed scenario in this replacement.`);
  if (errors.length) throw new Error(errors.join('\n'));
}

export function applyRuleUpdates(text: string, entries: RuleEdit[]) {
  const edits = entries.map(({ update, target, id }) => {
    if (target.address !== update.address) {
      throw new Error(`${target.address}: the route's rules target changed. Review and save the rules update again.`);
    }
    const section = locate(text, target.anchor, target.address);
    return { update, target, section, id };
  }).sort((a, b) => a.section.index - b.section.index);

  const conflicts: OverlappingRulesError['conflicts'] = [];
  for (const [index, edit] of edits.entries()) {
    const end = edit.update.operation === 'add' ? edit.section.index + 1 : edit.section.next;
    for (let after = index + 1; after < edits.length && edits[after].section.index < end; after++) {
      const next = edits[after];
      conflicts.push({ ids: [...new Set([edit.id, next.id])], targets: [edit.target.address, next.target.address] });
    }
  }
  if (conflicts.length) throw new OverlappingRulesError(conflicts);
  for (const { update, target, section } of edits) {
    const alreadyApplied = (!update.operation || update.operation === 'replace') && section.body === update.body;
    if (!alreadyApplied && fingerprint(section, update.operation) !== update.base) {
      throw new Error(`${target.address}: rules changed since the update was saved. Review and save the update again.`);
    }
  }
  for (const { target, update } of edits.reverse()) {
    const before = locate(text, target.anchor, target.address);
    const updated = editRules(text, before, update);
    if (update.operation === undefined || update.operation === 'replace') {
      const protectedScenarios = scenarios(before);
      if (protectedScenarios.size || update.removeScenarios?.length) {
        const retained = updated === text ? protectedScenarios : scenarios(locate(updated, target.anchor, target.address));
        checkScenarioRemovals(protectedScenarios, retained, update);
      }
    }
    text = updated;
  }
  return text;
}
