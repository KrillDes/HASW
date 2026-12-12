import { existsSync, lstatSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { validDate, type SectionKey } from './cards.js';
import { idPattern, openSpecArchiveDirectory, pathInRepo, validateId, type Config } from './config.js';
import { type Repository } from './files.js';
import { checklist, headingAnchors, linkPath, markdownLines, resolveLink, samePath } from './markdown.js';
import { verificationReport } from './report.js';

const root = 'openspec';
const changes = `${root}/changes`;
export const openSpecArchive = openSpecArchiveDirectory;

export type ContextOptions = { section?: SectionKey; resume?: boolean; compact?: boolean; verify?: boolean; json?: boolean };

export function findOpenSpecRoot(cwd: string, boundary?: string) {
  for (let directory = resolve(cwd); ; directory = dirname(directory)) {
    if (lstatSync(join(directory, root), { throwIfNoEntry: false })?.isDirectory() &&
        lstatSync(join(directory, changes), { throwIfNoEntry: false })?.isDirectory()) return directory;
    if (directory === boundary || directory === dirname(directory) || existsSync(join(directory, '.git'))) return undefined;
  }
}

export function openSpecChange(repo: Repository, id: string, includeArchive = true) {
  validateId(id);
  if (!lstatSync(repo.path(root), { throwIfNoEntry: false })?.isDirectory() ||
      !lstatSync(repo.path(changes), { throwIfNoEntry: false })?.isDirectory()) return undefined;
  const active = `${changes}/${id}`;
  if (id !== 'archive' && lstatSync(repo.path(active), { throwIfNoEntry: false })?.isDirectory()) {
    return { path: active, archived: false, date: null };
  }
  if (!includeArchive || !lstatSync(repo.path(openSpecArchive), { throwIfNoEntry: false })?.isDirectory()) return undefined;
  const latest = repo.entries(openSpecArchive).filter((entry) => entry.isDirectory() &&
    entry.name.slice(11) === id && entry.name[10] === '-' && validDate(entry.name.slice(0, 10)))
    .map(({ name }) => name).sort().at(-1);
  return latest ? { path: `${openSpecArchive}/${latest}`, archived: true, date: latest.slice(0, 10) } : undefined;
}

export type OpenSpecChange = NonNullable<ReturnType<typeof openSpecChange>>;

export function openSpecDeltaPaths(repo: Repository, path: string) {
  const base = `${path}/specs`;
  return [...repo.documentPaths([base])].filter((file) => file.endsWith('/spec.md')).sort().map((deltaPath) => {
    const relative = posix.relative(base, deltaPath);
    if (!pathInRepo(relative)) throw new Error(`Unsupported OpenSpec path: ${deltaPath}`);
    return { deltaPath, specPath: `${root}/specs/${relative}` };
  });
}

export function openSpecTasks(text: string | undefined) {
  return text === undefined ? [] : checklist(markdownLines(text).map(({ visible }) => visible));
}

export function currentOpenSpecHistory(repo: Repository, address: string) {
  const link = resolveLink('.', address);
  if (link.kind !== 'local' || link.fragment || link.line !== undefined || !link.target.startsWith(`${changes}/`) ||
      posix.dirname(link.target) !== changes || existsSync(repo.path(link.target))) return address;
  const id = posix.basename(link.target);
  if (!idPattern.test(id)) return address;
  const change = openSpecChange(repo, id);
  return change?.archived ? linkPath(change.path) + link.suffix : address;
}

type Heading = ReturnType<typeof headingAnchors>[number];

function section(lines: ReturnType<typeof markdownLines>, headings: Heading[], index: number) {
  const item = headings[index];
  const next = headings.slice(index + 1).find(({ level }) => level <= item.level);
  return lines.slice(item.index, next?.index ?? lines.length).map(({ raw }) => raw).join('\n').trim();
}

function requirements(repo: Repository, paths: ReturnType<typeof openSpecDeltaPaths>, archived: boolean) {
  return paths.map(({ deltaPath, specPath }) => {
    const baseline = archived ? undefined : repo.read(specPath);
    const oldLines = markdownLines(baseline ?? '');
    const oldHeadings = headingAnchors(oldLines);
    const deltaLines = markdownLines(repo.read(deltaPath) ?? '');
    const deltaHeadings = headingAnchors(deltaLines);
    const relevant = deltaHeadings.flatMap((heading, index) => {
      if (heading.level !== 2) return [];
      const operation = /^(ADDED|MODIFIED|REMOVED|RENAMED) Requirements$/i.exec(heading.title)?.[1].toLowerCase();
      if (!operation) return [];
      const end = deltaHeadings.findIndex((item, i) => i > index && item.level <= heading.level);
      const candidates = deltaHeadings.slice(index + 1, end < 0 ? undefined : end);
      const currentSection = (title: string) => {
        const current = oldHeadings.findIndex((item) => item.level === 3 && item.title === title);
        return current < 0 ? null : section(oldLines, oldHeadings, current);
      };
      const changes = candidates.flatMap(({ title, level }, offset) => {
        if (level !== 3 || !/^Requirement:\s+/i.test(title)) return [];
        return [{ operation, title, proposed: section(deltaLines, deltaHeadings, index + offset + 1),
          current: operation === 'added' ? null : currentSection(title) }];
      });
      if (changes.length) return changes;
      const proposed = section(deltaLines, deltaHeadings, index);
      const renamed = operation === 'renamed' ? [...proposed.matchAll(/^-\s+FROM:\s*`?###\s+(Requirement: [^`\n]+)`?/gim)] : [];
      const current = renamed.map((match) => currentSection(match[1].trim())).filter(Boolean).join('\n\n') || null;
      return [{ operation, title: heading.title, proposed, current }];
    });
    return { deltaPath, specPath: baseline === undefined ? null : specPath, requirements: relevant };
  });
}

export const openSpecArtifacts: Partial<Record<SectionKey, string>> = {
  scope: 'proposal.md', design: 'design.md', plan: 'tasks.md', checks: 'verification.md',
};

export function openSpecContext(repo: Repository, id: string, change: OpenSpecChange,
  options: ContextOptions, config?: Config) {
  const { path, archived, date } = change;
  const ru = config?.locale === 'ru';
  const metadata = { ok: true, source: 'openspec', id, path, state: archived ? 'completed' : 'active', updated: date, archived };
  const header = `${id} | OpenSpec${archived ? ' | Archived' : ''}\n${path}`;
  const requested = options.section ?? 'continuation';
  if (!options.resume && openSpecArtifacts[requested]) {
    const file = `${path}/${openSpecArtifacts[requested]}`;
    const body = repo.read(file)?.trim();
    if (!body) throw new Error(`${file}: OpenSpec artifact was not found.`);
    return options.json ? { ...metadata, section: requested, body } : `${header}\n\n${body}`;
  }
  if (!options.resume && !['continuation', 'acceptance', 'requirements', 'rules'].includes(requested)) {
    throw new Error(`OpenSpec has no standard artifact for section "${requested}".`);
  }

  const tasksPath = `${path}/tasks.md`;
  const verificationPath = `${path}/verification.md`;
  const loadTasks = options.resume || requested === 'continuation';
  const tasks = loadTasks ? repo.read(tasksPath) : undefined;
  const checks = options.resume && !options.compact ? repo.read(verificationPath)?.trim() ?? '' : '';
  const checklist = openSpecTasks(tasks);
  const pending = checklist.filter((item) => !item.checked);
  const locateTask = ({ line, label }: typeof pending[number]) => ({ path: tasksPath, line, text: label });
  const nextTask = pending[0] ? locateTask(pending[0]) : null;
  const saved = loadTasks ? repo.read(`${path}/continuation.md`)?.trim() : undefined;
  const nextAction = archived ? (ru ? 'Задача в архиве OpenSpec.' : 'This OpenSpec change is archived.')
    : nextTask ? `${nextTask.text} (${nextTask.path}:${nextTask.line})`
    : tasks === undefined ? (ru ? `Открой план задачи. Файл ${tasksPath} ещё не создан.` : `Plan the next step. ${tasksPath} has not been created.`)
    : (ru ? 'Открытых пунктов нет. Проверь готовность через hasw check.' : 'No unchecked tasks. Verify the change with hasw check.');
  const continuation = [saved, nextAction].filter(Boolean).join('\n\n');
  const specPaths = options.resume || requested !== 'continuation' ? openSpecDeltaPaths(repo, path) : [];
  const specs = options.compact || options.verify ? [] : requirements(repo, specPaths, archived);
  const formatRequirements = () => specs.flatMap(({ deltaPath, specPath, requirements }) => [
    `${deltaPath}${specPath ? ` → ${specPath}` : ''}`,
    ...requirements.map(({ operation, proposed, current }) =>
      `${operation.toUpperCase()}\n${proposed}${current ? `\n\n${ru ? 'Текущее требование' : 'Current requirement'}\n${current}` : ''}`),
  ]).join('\n\n');
  if (!options.resume) {
    const body = requested === 'continuation' ? continuation : formatRequirements();
    return options.json ? { ...metadata, section: requested, body } : [header, body].filter(Boolean).join('\n\n');
  }

  const routes = Object.entries(config?.routes ?? {}).flatMap(([routeId, route]) => {
    const rules = route.rules ? resolveLink('.', route.rules) : undefined;
    const matchesSpec = rules?.kind === 'local' && (options.compact || options.verify ? specPaths : specs)
      .some(({ specPath }) => specPath && samePath(specPath, rules.target));
    return routeId === id || matchesSpec ? [{ id: routeId, ...route, reason: routeId === id ? 'change-id' : 'changed-spec' }] : [];
  });
  const optional = ['proposal', 'design'].flatMap((name) => {
    const file = `${path}/${name}.md`;
    return lstatSync(repo.path(file), { throwIfNoEntry: false })?.isFile() ? [{ path: file, reason: `${name}-on-demand` }] : [];
  });
  const sources = [
    ...optional,
    ...(tasks === undefined ? [] : [{ path: tasksPath, reason: 'task-checklist' }]),
    ...(saved ? [{ path: `${path}/continuation.md`, reason: 'saved-handoff' }] : []),
    ...(checks ? [{ path: verificationPath, reason: 'verification-record' }] : []),
    ...(options.compact || options.verify ? specPaths : specs).flatMap(({ deltaPath, specPath }) => [
      { path: deltaPath, reason: 'change-delta' }, ...(specPath && !archived && existsSync(repo.path(specPath))
        ? [{ path: specPath, reason: 'current-spec' }] : []),
    ]),
  ];
  const hasTasks = checklist.length > 0;
  const closure = { status: archived ? 'archived' : pending.length || !hasTasks ? 'blocked' : 'ready',
    ready: !archived && hasTasks && pending.length === 0, scope: 'external',
    blockers: pending.map(({ label }) => label), uncheckedAcceptance: pending.length,
    openItems: archived ? [] : pending.map(locateTask) };
  if (options.verify) return verificationReport({ id, path,
    criteria: checklist.map((task) => ({ ...locateTask(task), checked: task.checked })), checks,
    evidencePath: checks ? verificationPath : null, closure, route: routes.length === 1 ? routes[0] : null, sources }, options.json);
  if (options.json) return {
    ...metadata, version: 2, continuation, nextTask, pendingTasks: pending.length, sources,
    ...(options.compact ? { compact: true } : { checks, specifications: specs }),
    routes, routeId: routes.length === 1 ? routes[0].id : null, route: routes.length === 1 ? routes[0] : null,
    changedSinceHandoff: [], closure,
  };
  const otherTasks = closure.openItems.slice(1).map(({ path, line, text }) => `- [ ] ${text} (${path}:${line})`);
  return [header, continuation,
    otherTasks.length && [ru ? '## Другие открытые пункты' : '## Other open tasks', ...otherTasks].join('\n'),
    formatRequirements(), checks && `Verification\n${checks}`, ...routes.map(({ id, rules, entry, check, command, architecture }) =>
    [id, rules, architecture, entry, check, command].filter(Boolean).join('\n')),
    ...optional.map(({ path, reason }) => `${reason.startsWith('proposal') ? 'Proposal' : 'Design'}: ${path}`),
  ].filter(Boolean).join('\n\n');
}
