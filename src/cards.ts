import { existsSync } from 'node:fs';
import { posix } from 'node:path';
import { layouts, requiredSections, settings, validateId, type Config, type Layout, type Locale, type ProfileSection } from './config.js';
import { checklist, headings, markdownBody, markdownLines, joinLines, replaceBody } from './markdown.js';
import { type Files, type Repository } from './files.js';

const archiveName = /^(\d{4}-\d{2}-\d{2})-(.+)\.md$/;
type Settings = ReturnType<typeof settings>;
export type Card = ReturnType<typeof parseCard>;
export type CardIndexEntry = Pick<Card, 'path' | 'id' | 'name' | 'title' | 'state' | 'archived'>;

export const sectionKeys = ['continuation', 'scope', 'requirements', 'design', 'plan', 'decisions', 'acceptance', 'checks', 'rules'] as const;
export type SectionKey = typeof sectionKeys[number];
const profileLabel = 'Profile';
const routeLabel = 'Route';
const checkPrompts = {
  en: '- Record the command or scenario and its outcome or reason for skipping it.',
  ru: '- Укажи команду или сценарий и результат либо причину пропуска.',
};
const detailedPrompts = {
  en: {
    requirements: 'Describe expected behavior, important edge cases, and compatibility requirements.',
    design: 'Link to the affected architecture and entry point. Explain the chosen approach, what it reuses, and trade-offs. Define a baseline and measurement if performance is a goal.',
    plan: 'List implementation steps and targeted checks in dependency order. Use checkboxes for work due before archive. Write archive and later verification as prose.',
    decisions: 'Record significant decisions and why they were made.',
    checks: checkPrompts.en,
  },
  ru: {
    requirements: 'Опиши ожидаемое поведение, важные пограничные сценарии и требования к совместимости.',
    design: 'Дай ссылки на архитектуру и точку входа. Объясни выбор решения, что оно переиспользует и какие у него компромиссы. Для оптимизации зафиксируй исходный показатель и способ замера.',
    plan: 'Перечисли шаги реализации и целевые проверки в порядке зависимостей. Отмечай чекбоксами работу до архивации. Саму архивацию и последующую проверку опиши обычным текстом.',
    decisions: 'Запиши значимые решения и их причины.',
    checks: checkPrompts.ru,
  },
};

export function today(): string {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
}

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().startsWith(value);
}

export function cardPaths(repo: Repository, project: Settings, id?: string): string[] {
  const active = id === undefined
    ? repo.entries(project.changes).map((entry) => posix.join(project.changes, entry.name))
    : [posix.join(project.changes, `${id}.md`)].filter((path) => existsSync(repo.path(path)));
  const archived = repo.entries(project.archive)
    .filter((entry) => id === undefined || archiveName.exec(entry.name)?.[2] === id)
    .map((entry) => posix.join(project.archive, entry.name));
  const reserved = [project.index, project.archiveIndex, project.template];
  return [...active, ...archived].filter((path) => /\.md$/i.test(path) && !reserved.includes(path)).sort();
}

export function parseCard(path: string, text: string, project: Settings) {
  const { layout } = project;
  const archived = posix.dirname(path) === project.archive;
  const name = posix.basename(path);
  const info = archived ? archiveName.exec(name) : null;
  const id = archived ? (info?.[2] ?? '') : name.slice(0, -3);
  const lines = markdownLines(text);
  const allHeadings = headings(lines);
  const levelTwo = allHeadings.filter(({ level }) => level === 2);
  const metadata = lines.slice(0, levelTwo[0]?.index ?? lines.length);
  const title = allHeadings.filter(({ level }) => level === 1);
  const fields = (label: string) => metadata.flatMap(({ visible }) =>
    visible.startsWith(`${label}:`) ? [visible.slice(label.length + 1).trim()] : []);
  const [state, ...otherStates] = fields(layout.state);
  const [updated, ...otherDates] = fields(layout.updated);
  const [route, ...otherRoutes] = fields(routeLabel);
  const [profile, ...otherProfiles] = fields(profileLabel);
  const sections = levelTwo.map(({ title, end: start }, index) => {
    const end = levelTwo[index + 1]?.index ?? lines.length;
    return { title, start, end, lines: lines.slice(start, end) };
  });
  return {
    path, text, id, archived, date: info?.[1] ?? '', name, title: title.length === 1 ? title[0].title : '',
    state: otherStates.length ? '' : (state ?? ''), updated: otherDates.length ? '' : (updated ?? ''),
    route, duplicateRoute: otherRoutes.length > 0,
    profile, duplicateProfile: otherProfiles.length > 0,
    sections, openItems: checklist(lines.map(({ visible }) => visible)).filter(({ checked }) => !checked),
  };
}

export function checkDetails(card: Card, config: Config, completing = card.archived): string[] {
  if (card.profile === undefined) return [];
  if (card.duplicateProfile) return [`${card.path}: expected a single Profile field.`];
  if (card.archived && card.profile !== 'detailed') return [];
  const keys = requiredSections(config, card.profile);
  if (!keys) return [`${card.path}: unknown profile "${card.profile}".`];
  const layout = layouts[config.locale ?? 'en'];
  const errors: string[] = [];
  for (const key of keys) {
    const title = layout[key];
    const sections = card.sections.filter((section) => section.title === title);
    if (sections.length !== 1) {
      errors.push(`${card.path}: ${card.profile} cards require one "## ${title}" section.`);
    } else if (key === 'checks') {
      if (completing && !sections[0].lines.some(({ visible }) => visible.trim() && !Object.values(checkPrompts).includes(visible.trim()))) {
        errors.push(`${card.path}: record verification results in "${layout.checks}" before archiving.`);
      }
    } else if (completing && !sections[0].lines.some(({ visible }) => visible.trim())) {
      errors.push(`${card.path}: fill in "${title}" before archiving.`);
    }
  }
  return errors;
}

export function checkCards(cards: Card[], config: Config): string[] {
  const { layout } = settings(config);
  const errors: string[] = [];
  const seen = new Map<string, string>();
  for (const card of cards) {
    const { path, id, archived } = card;
    try {
      validateId(id);
      if (id === 'index' || !card.name.endsWith('.md') || (archived && !validDate(card.date))) throw new Error();
    } catch {
      errors.push(`${path}: invalid card filename.`);
    }
    if (seen.has(id)) errors.push(`Duplicate change ID "${id}": ${seen.get(id)} and ${path}.`);
    seen.set(id, path);
    if (!card.title) errors.push(`${path}: expected one H1 title.`);
    if (!validDate(card.updated)) errors.push(`${path}: expected one valid ${layout.updated} date (YYYY-MM-DD).`);
    if (card.duplicateRoute) errors.push(`${path}: expected a single Route field.`);
    if (card.route !== undefined) {
      try {
        validateId(card.route);
        if (!archived && !Object.hasOwn(config.routes, card.route)) {
          errors.push(`${path}: route "${card.route}" is missing from the project configuration.`);
        }
      } catch {
        errors.push(`${path}: Route must contain a valid route ID.`);
      }
    }
    const states: string[] = archived ? [layout.completed] : [layout.active, layout.deferred];
    if (!states.includes(card.state)) errors.push(`${path}: ${layout.state} must be ${states.join(' or ')}.`);
    for (const title of [layout.continuation, layout.scope, layout.acceptance, layout.checks]) {
      const sections = card.sections.filter((section) => section.title === title);
      if (sections.length !== 1 || !sections[0].lines.some((line) => line.visible.trim())) {
        errors.push(`${path}: expected one nonempty "## ${title}" section.`);
      } else if (title === layout.acceptance && !checklist(sections[0].lines.map(({ visible }) => visible)).length) {
        errors.push(`${path}: "${title}" requires at least one checkbox.`);
      }
    }
    errors.push(...checkDetails(card, config));
    if (archived && card.openItems.length) errors.push(`${path}: archived card has unchecked items.`);
  }
  return errors;
}

export function listCards(files: Files, paths: string[], project: Settings): Card[] {
  return paths.map((path) => parseCard(path, files.get(path)!, project));
}

export function getCard(repo: Repository, project: Settings, id: string, knownPaths?: string[]) {
  validateId(id);
  const paths = knownPaths ?? cardPaths(repo, project, id);
  if (paths.length === 0) throw new Error(`Change "${id}" was not found.`);
  if (paths.length > 1) throw new Error(`Duplicate change ID "${id}": ${paths.join(', ')}.`);
  return parseCard(paths[0], repo.read(paths[0])!, project);
}

export function sectionBody(card: Card, heading: string): string {
  const sections = card.sections.filter(({ title }) => title === heading);
  if (sections.length !== 1) return '';
  const body = sections[0].lines.map(({ raw }) => raw).join('\n').trim();
  return body.replace(/^<!-- (?:hasw|isw): (.*) -->$/gm, '').trim() || body.replace(/^<!-- (?:hasw|isw): (.*) -->$/, '$1');
}

export function verificationNotes(card: Card, layout: Layout) {
  const notes = sectionBody(card, layout.checks);
  return Object.values(checkPrompts).includes(notes) ? '' : notes;
}

function updateMetadata(text: string, fields: [string, string][]) {
  const lines = markdownLines(text);
  const end = headings(lines).find(({ level }) => level === 2)?.index ?? lines.length;
  return joinLines(text, lines.map(({ raw, visible }, index) => {
    const field = index < end ? fields.find(([label]) => visible.startsWith(`${label}:`)) : undefined;
    return field ? `${field[0]}: ${field[1]}` : raw;
  }));
}

export function completeCard(text: string, date: string, layout: Layout) {
  return updateMetadata(text, [[layout.state, layout.completed], [layout.updated, date]]);
}

export function updateSection(card: Card, layout: Layout, key: SectionKey, input: string, append: boolean) {
  const title = layout[key];
  const body = markdownBody(input);
  if (!body.trim()) throw new Error('Provide Markdown for the selected section.');
  const inputHeadings = headings(markdownLines(body));
  if (inputHeadings.some(({ level }) => level <= 2)) {
    throw new Error('Section content can use headings at level 3 or deeper.');
  }

  const { text } = card;
  const matches = card.sections.filter((section) => section.title === title);
  if (matches.length > 1) throw new Error(`${card.path}: expected one "## ${title}" section.`);
  const [section] = matches;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let updated: string;
  if (section) {
    const original = markdownBody(section.lines.map(({ raw }) => raw).join('\n'));
    const previous = key === 'checks' && Object.values(checkPrompts).includes(original) ? '' : original;
    if (body === original || (append && previous.endsWith(`\n\n${body}`))) return text;
    const oldBody = append && previous.trim() ? previous + '\n\n' : '';
    updated = replaceBody(text, section.start, section.end, oldBody + body);
  } else {
    const separator = text.endsWith(eol + eol) ? '' : text.endsWith(eol) ? eol : eol + eol;
    updated = text + separator + `## ${title}` + eol + eol + body.replace(/\n/g, eol) + eol;
  }

  const before = card.sections.map((section) => section.title);
  if (!section) before.push(title);
  const after = headings(markdownLines(updated)).filter(({ level }) => level === 2).map(({ title }) => title);
  if (before.length !== after.length || before.some((heading, index) => heading !== after[index])) {
    throw new Error('Section content must preserve the card headings. Close code fences and HTML comments within the section.');
  }
  return updateMetadata(updated, [[layout.updated, today()]]);
}

export function template(locale: Locale): string {
  if (locale === 'ru') {
    return [
      '# {{title}}', '', 'Состояние: В работе', '', 'Обновлено: {{date}}', '', '## Продолжение', '',
      'Укажи следующее действие, последний подтверждённый результат и блокер, если он есть.', '',
      '## Цель и границы', '', 'Опиши ожидаемое изменение и добавь ссылки на правила, код и целевую проверку.', '',
      '## Критерии приёмки', '', '- [ ] Запиши наблюдаемый результат и способ проверки.', '',
      '## Проверки', '', checkPrompts.ru, '',
    ].join('\n');
  }
  return [
    '# {{title}}', '', 'State: In progress', '', 'Updated: {{date}}', '', '## Continuation', '',
    'Record the next action, last verified result, and any blocker.', '',
    '## Goal and scope', '', 'Describe the change and link to the relevant rules, code, and check.', '',
    '## Acceptance criteria', '', '- [ ] Record an observable result and how to verify it.', '',
    '## Checks', '', checkPrompts.en, '',
  ].join('\n');
}

export function addProfile(text: string, locale: Locale, profile: string, required: ProfileSection[]): string {
  const layout = layouts[locale];
  const lines = markdownLines(text);
  const sections = headings(lines).filter(({ level }) => level === 2);
  const first = sections[0]?.index ?? lines.length;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const header = lines.slice(0, first);
  const prefix = header.filter(({ visible }) => !visible.startsWith(`${profileLabel}:`)).map(({ raw }) => raw).join(eol).trimEnd();
  const body = lines.slice(first).map(({ raw }) => raw).join(eol).trimEnd();
  const extras = required.filter((key) => !sections.some(({ title }) => title === layout[key]))
    .map((key) => `## ${layout[key]}${eol}${eol}<!-- hasw: ${detailedPrompts[locale][key]} -->`);
  return [prefix, `${profileLabel}: ${profile}`, body, ...extras].filter(Boolean).join(eol + eol) + eol;
}

export function fillTemplate(text: string, id: string, title: string): string {
  if (!title.trim() || /[\r\n]/.test(title)) throw new Error('The title must be one nonempty line.');
  const values: Record<string, string> = { id, title: title.trim(), date: today() };
  return text.replace(/^# Название изменения(?=\r?$)/m, '# {{title}}')
    .replace(/^Обновлено: ГГГГ-ММ-ДД(?=\r?$)/m, 'Обновлено: {{date}}')
    .replace(/\{\{(id|title|date)\}\}/g, (_, key) => values[key]);
}

export function setCardRoute(text: string, route: string): string {
  const lines = markdownLines(text);
  const firstSection = headings(lines).find(({ level }) => level === 2)?.index ?? lines.length;
  const field = lines.findIndex(({ visible }, index) => index < firstSection && visible.startsWith(`${routeLabel}:`));
  const label = `${routeLabel}: ${route}`;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  if (firstSection === lines.length && field < 0) return text + eol + label + eol;
  return joinLines(text, lines.map(({ raw }, index) => {
    if (index === field) return label;
    if (field < 0 && index === firstSection) return `${label}${eol}${eol}${raw}`;
    return raw;
  }));
}

export const generatedIndex = /^<!-- Generated by (?:hasw|isw) index -->\r?$/m;

export function indexes(cards: CardIndexEntry[], config: Config): Files {
  const project = settings(config);
  const ru = config.locale === 'ru';
  const active = cards.filter((card) => !card.archived)
    .sort((a, b) => Number(a.state === project.layout.deferred) - Number(b.state === project.layout.deferred) ||
      (a.id > b.id ? 1 : -1));
  const archived = cards.filter((card) => card.archived).sort((a, b) => a.name > b.name ? -1 : 1);
  const render = (title: string, navigation: string, entries: CardIndexEntry[]) => [
    `# ${title}`, '', navigation, '', '<!-- Generated by hasw index -->', '',
    ru ? '| Карточка | Состояние |' : '| Change | State |', '| --- | --- |',
    ...entries.map((card) => {
      const label = card.title.replace(/[&[\]|\\`<>]/g, (char) => `&#${char.charCodeAt(0)};`);
      return `| [${label}](${card.name}) | ${card.state} |`;
    }),
    '',
  ].join('\n');
  return new Map([
    [project.index, render(ru ? 'Рабочий реестр изменений' : 'Active changes',
      ru ? '[Шаблон](_TEMPLATE.md) · [Архив](archive/INDEX.md)' : '[Template](_TEMPLATE.md) · [Archive](archive/INDEX.md)', active)],
    [project.archiveIndex, render(ru ? 'Архив завершённых изменений' : 'Archived changes',
      ru ? '[Рабочий реестр](../INDEX.md)' : '[Active changes](../INDEX.md)', archived)],
  ]);
}
