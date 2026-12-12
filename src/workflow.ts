import { existsSync, statSync } from 'node:fs';
import { posix } from 'node:path';
import {
  addProfile, cardPaths, checkCards, checkDetails, completeCard, fillTemplate, generatedIndex, getCard, indexes, listCards, parseCard, sectionBody, type Card,
  setCardRoute, template, today, updateSection, validDate, verificationNotes, type CardIndexEntry, type SectionKey,
} from './cards.js';
import { ArchiveIndex, type ArchivedCard } from './archive-index.js';
import { configName, parseConfig, renderConfig, requiredSections, routeLinkKeys, settings, technicalRouteKeys, validateId,
  type AgentTool, type Config, type Locale } from './config.js';
import { addAgentIntegrations } from './agent.js';
import { discoverRoutes } from './discovery.js';
import { fileDiff } from './diff.js';
import { Repository, type Files } from './files.js';
import { updateAgentGuide } from './guide.js';
import { handoffChanges, saveHandoff } from './handoff.js';
import { humanSpecification } from './hspec.js';
import { bindStore, type StoreMember } from './shared-store.js';
import { anchors, checklist, markdownLinks, movedLink, pathKey, resolveLink, samePath, visitLinks } from './markdown.js';
import { currentOpenSpecHistory, openSpecChange, openSpecContext, type ContextOptions } from './openspec.js';
import { applyRuleUpdates, OverlappingRulesError, readRuleUpdates, renderRuleUpdates, ruleTarget, stageRules,
  type RuleEdit, type RuleOperation, type RuleUpdate } from './rules.js';
import { listChanges, verificationReport } from './report.js';

const closureText = {
  en: {
    heading: 'Closure', ready: 'Ready for archive preview.', blocked: 'Work remaining.', archived: 'Already archived.',
    line: 'Checklist item at line', acceptance: 'Unchecked acceptance criteria',
  },
  ru: {
    heading: 'Закрытие', ready: 'Готова к предпросмотру архивации.', blocked: 'Доработать перед архивацией.',
    archived: 'В архиве.', line: 'Пункт на строке', acceptance: 'Незакрытых критериев приёмки',
  },
};

type RuleFileUpdate = { path: string; before: string; after: string };
type ArchiveEntry = { id: string; destination: string | null; alreadyArchived: boolean; blockers: string[] };
type LinkInspection = {
  removed?: Set<string>;
  repo?: Repository;
  configPath?: string;
  scan?: typeof markdownLinks;
  onTarget?: (source: string, targetKey: string) => void;
  history?: Map<string, ArchivedCard>;
};
type ArchiveSnapshot = { files: Files; cards: Card[]; history: ArchiveIndex };
const memberRouteFields = ['architecture', 'entry', 'check', 'command'] as const;
type RouteRoots = Partial<Record<typeof routeLinkKeys[number] | 'command', string>>;

function requireValid(errors: string[]) {
  if (errors.length) throw new Error(errors.join('\n'));
}

function errorsFrom(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).split('\n');
}

function uncheckedItem({ label, line }: Card['openItems'][number], lineLabel: string) {
  return `[ ] ${label || `${lineLabel} ${line}`}`;
}

function normalized(text: string | undefined) {
  return text?.replace(/\r\n/g, '\n');
}

function canUseDefaultDirectory(repo: Repository, config: Config) {
  const project = settings(config);
  const docs = repo.entries('.').find((entry) => samePath(entry.name, 'docs'));
  if (!docs) return true;
  if (!docs.isDirectory()) return false;
  const changes = repo.entries('docs').find((entry) => samePath(entry.name, 'changes'));
  if (!changes) return true;
  if (!changes.isDirectory()) return false;

  const entries = repo.entries(project.changes);
  const archive = entries.find((entry) => samePath(entry.name, 'archive'));
  if (archive && !archive.isDirectory()) return false;
  const files = entries.filter((entry) => entry !== archive).concat(repo.entries(project.archive));
  if (files.some((entry) => !entry.isFile() || (entry.name !== '.gitkeep' && !entry.name.endsWith('.md')))) return false;
  for (const index of [project.index, project.archiveIndex]) {
    const text = repo.read(index);
    if (text !== undefined && !generatedIndex.test(text)) return false;
  }
  const paths = cardPaths(repo, project);
  const candidates = readFiles(repo, paths);
  const existingTemplate = repo.read(project.template);
  if (existingTemplate !== undefined) {
    const probe = posix.join(project.changes, 'hasw-template-check.md');
    const body = fillTemplate(existingTemplate, 'hasw-template-check', 'HASW');
    const [card] = listCards(new Map([[probe, body]]), [probe], project);
    if (checkCards([card], config).length) return false;
  }
  return checkCards(listCards(candidates, paths, project), config).length === 0;
}

function initialConfig(repo: Repository, locale: Locale): Config {
  const config: Config = { version: 1, locale, routes: {} };
  if (canUseDefaultDirectory(repo, config)) return config;
  const rootEntries = repo.entries('.');
  let directory = '.hasw';
  for (let suffix = 2; rootEntries.some((entry) => samePath(entry.name, directory)); suffix++) {
    directory = `.hasw-${suffix}`;
  }
  return { ...config, changes: `${directory}/changes` };
}

export function init(repo: Repository, locale?: Locale, tools?: AgentTool[], binding?: { id: string; path?: string }): string {
  return repo.locked(() => {
    const previous = repo.read(configName);
    if (previous === undefined && ['.hasw.json', '.isw.json'].some((name) => existsSync(repo.path(name)))) {
      throw new Error(`Convert your project configuration to ${configName} before running hasw init.`);
    }
    const base = previous === undefined ? initialConfig(repo, locale ?? 'en') : parseConfig(previous);
    const routes = discoverRoutes(repo, base);
    const addedRoutes = Object.keys(routes).length - Object.keys(base.routes).length;
    const configured = { ...base, routes, ...(tools ? { tools: [...new Set([...(base.tools ?? []), ...tools])] } : {}) };
    const config = binding ? bindStore(repo.root, configured, binding.id, binding.path) : configured;
    const project = settings(config);
    const originals: Files = new Map();
    const additions: Files = new Map();
    if (!config.store && repo.read(project.template) === undefined) additions.set(project.template, template(config.locale ?? 'en'));
    const agents = repo.read('AGENTS.md');
    const updatedAgents = updateAgentGuide(agents, config.locale ?? 'en');
    if (agents !== updatedAgents) {
      if (agents !== undefined) originals.set('AGENTS.md', agents);
      additions.set('AGENTS.md', updatedAgents);
    }
    const paths = cardPaths(repo, project);
    const files = readFiles(repo, paths);
    const cards = listCards(files, paths, project);
    requireValid(checkCards(cards, config));
    if (!config.store) {
      for (const [path, content] of indexes(cards, config)) {
        if (repo.read(path) === undefined) additions.set(path, content);
      }
    }
    const skipped = addAgentIntegrations(repo, config.tools ?? [], originals, additions);
    const next = renderConfig(config, previous === undefined ? undefined : { text: previous, config: base });
    if (previous !== next) {
      if (previous !== undefined) originals.set(configName, previous);
      additions.set(configName, next);
    }
    return [
      repo.apply(originals, additions) ? `Initialized HASW in ${repo.root}.` : 'HASW is already initialized.',
      ...(addedRoutes ? [`Added ${addedRoutes} documentation route(s).`] : []),
      ...(binding ? [`Linked shared store: ${binding.id}.`] : []),
      ...skipped.map((path) => `Kept existing agent file: ${path}`),
    ].join('\n');
  });
}

function readFiles(repo: Repository, paths: string[]): Files {
  const files: Files = new Map();
  for (const path of paths) {
    const content = repo.read(path);
    if (content !== undefined) files.set(path, content);
  }
  return files;
}

export class Workflow {
  readonly project: ReturnType<typeof settings>;
  readonly repo: Repository;
  readonly config: Config;
  readonly configText: string;
  readonly configPath: string;
  readonly member?: StoreMember;

  constructor(repo: Repository, config: Config, configText: string, configPath = configName, member?: StoreMember) {
    this.repo = repo;
    this.config = config;
    this.configText = configText;
    this.configPath = configPath;
    this.member = member;
    this.project = settings(config);
  }

  private locked<T>(work: () => T, mode: 'write' | 'read' | 'archive' = 'write') {
    const verified = () => {
      if (this.repo.read(this.configPath) !== this.configText) throw new Error(`${this.configPath} changed. Retry the command.`);
      if (this.member && new Repository(this.member.root).read(this.member.name) !== this.member.text) {
        throw new Error('The member configuration changed. Retry the command.');
      }
      return work();
    };
    if (mode === 'read') return this.repo.readLocked(verified);
    if (mode === 'archive') return this.repo.archiveLocked(verified);
    return this.repo.locked(verified);
  }

  private addDocumentFiles(files: Files, known: string[] = []) {
    const present = new Set([...files.keys(), ...known].map(pathKey));
    for (const path of this.repo.documentPaths(this.project.linkScope)) {
      const key = pathKey(path);
      if (present.has(key)) continue;
      files.set(path, this.repo.read(path)!);
      present.add(key);
    }
  }

  private snapshot() {
    const { project, repo } = this;
    const paths = cardPaths(repo, project);
    const files = readFiles(repo, [...paths, project.template, project.index, project.archiveIndex]);
    this.addDocumentFiles(files);
    if (!files.has(project.template)) throw new Error(`Missing ${project.template}.`);
    const cards = listCards(files, paths, project);
    requireValid(checkCards(cards, this.config));
    return { files, cards };
  }

  private archiveSnapshot(includeDocs = true): ArchiveSnapshot {
    const { project, repo } = this;
    const archived: string[] = [];
    const active: string[] = [];
    for (const path of cardPaths(repo, project)) {
      (posix.dirname(path) === project.archive ? archived : active).push(path);
    }
    const history = new ArchiveIndex(repo, this.config, archived);
    const files = readFiles(repo, [...active, project.template, project.index, project.archiveIndex]);
    if (!files.has(project.template)) throw new Error(`Missing ${project.template}.`);
    if (includeDocs) this.addDocumentFiles(files, archived);
    const cards = listCards(files, active, project);
    const errors = checkCards(cards, this.config);
    const seen = new Map(cards.map(({ id, path }) => [id, path]));
    for (const entry of history.entries.values()) {
      const previous = seen.get(entry.id);
      if (previous) errors.push(`Duplicate change ID "${entry.id}": ${previous} and ${entry.path}.`);
      seen.set(entry.id, entry.path);
      errors.push(...entry.errors);
    }
    requireValid(errors);
    return { files, cards, history };
  }

  private withIndexes(files: Files, cards: CardIndexEntry[]): Files {
    const updated = new Map(files);
    for (const [path, content] of indexes(cards, this.config)) {
      if (normalized(files.get(path)) !== content) updated.set(path, content);
    }
    return updated;
  }

  private linkErrors(files: Files, config: Config, {
    removed = new Set<string>(), repo = this.repo, configPath = this.configPath, scan = markdownLinks, onTarget, history,
  }: LinkInspection = {}): string[] {
    const errors: string[] = [];
    const anchorCache = new Map<string, Set<string>>();
    const lineCounts = new Map<string, number>();
    const targetPaths = new Map<string, string>();
    const targetExists = new Map<string, boolean>();
    const contents = new Map([...files].map(([path, text]) => [pathKey(path), text]));
    const problem = (source: string, address: string, localOnly = false) => {
      const link = resolveLink(source, address);
      if (link.kind === 'external') return localOnly ? 'expected a repository-relative path' : undefined;
      if (link.kind === 'invalid') return 'invalid local address';
      const { target, fragment } = link;
      const key = pathKey(target);
      if (!localOnly) onTarget?.(source, key);
      if (removed.has(key)) return 'target missing';
      const pending = contents.get(key);
      const indexed = pending === undefined ? history?.get(key) : undefined;
      if (indexed) {
        if (link.pathname.endsWith('/')) return 'expected a directory';
        if (link.line !== undefined && (Number(link.line) < 1 || Number(link.line) > indexed.lineCount)) return 'line out of range';
        if (fragment && !indexed.anchors.includes(fragment)) return 'anchor missing';
        return undefined;
      }
      const diskPath = targetPaths.get(target) ?? repo.path(target);
      targetPaths.set(target, diskPath);
      if (pending === undefined) {
        const exists = targetExists.get(target) ?? existsSync(diskPath);
        targetExists.set(target, exists);
        if (!exists) return 'target missing';
      }
      if (link.pathname.endsWith('/') && !statSync(diskPath, { throwIfNoEntry: false })?.isDirectory()) return 'expected a directory';
      if (link.line !== undefined) {
        if (pending === undefined && !statSync(diskPath, { throwIfNoEntry: false })?.isFile()) return 'expected a file for a line link';
        if (!lineCounts.has(key)) {
          const text = pending ?? repo.read(target)!;
          lineCounts.set(key, text.split(/\r?\n/).length);
        }
        const line = Number(link.line);
        if (line < 1 || line > lineCounts.get(key)!) return 'line out of range';
      }
      if (!fragment || !/\.md$/i.test(target)) return undefined;
      if (!anchorCache.has(key)) {
        anchorCache.set(key, anchors(pending ?? repo.read(target) ?? ''));
      }
      return anchorCache.get(key)?.has(fragment) ? undefined : 'anchor missing';
    };
    const checkLinks = (source: string, links: { address: string; line: number }[]) => {
      for (const { address, line } of links) {
        const error = problem(source, address);
        if (error) errors.push(`${source}:${line}: ${error}: ${address}`);
      }
    };
    for (const [key, entry] of history ?? []) {
      if (!contents.has(key)) checkLinks(entry.path, entry.links);
    }
    for (const [source, text] of files) {
      if (/\.md$/i.test(source)) checkLinks(source, scan(text));
    }
    const documents = this.humanSpecPaths(this.config);
    for (const [id, route] of Object.entries(config.routes)) {
      for (const field of routeLinkKeys) {
        const address = route[field];
        if (address === undefined) continue;
        const target = field === 'history' ? currentOpenSpecHistory(repo, address) : address;
        const error = problem('.', target, true);
        if (error) errors.push(`${configPath}: routes.${id}.${field}: ${error}: ${address}`);
        const link = field === 'rules' && resolveLink('.', target);
        if (link && link.kind === 'local' && documents.has(pathKey(link.target))) {
          errors.push(`${configPath}: routes.${id}.rules: use a technical Spec file separate from HSpec.`);
        }
      }
    }
    for (const address of new Set(Object.values(config.routes).flatMap(({ hspec }) => hspec ? [hspec] : []))) {
      try {
        const result = humanSpecification(address, (path) =>
          removed.has(pathKey(path)) ? undefined : contents.get(pathKey(path)) ?? repo.read(path), documents, true);
        errors.push(...result.errors);
      } catch (error) {
        errors.push(...errorsFrom(error));
      }
    }
    return errors;
  }

  private memberLinkErrors(id?: string) {
    if (!this.member) return [];
    const { root, config, name } = this.member;
    const routes = Object.fromEntries(Object.entries(config.routes)
      .filter(([key]) => Object.hasOwn(this.config.routes, key) && (id === undefined || key === id))
      .map(([key, { title, architecture, entry, check }]) => [key, { title, architecture, entry, check }]));
    return this.linkErrors(new Map(), { ...config, routes }, { repo: new Repository(root), configPath: `${root}/${name}` });
  }

  private humanSpecPaths(config: Config) {
    return new Set(Object.values(config.routes).flatMap(({ hspec }) => {
      const link = hspec && resolveLink('.', hspec);
      return link && link.kind === 'local' ? [pathKey(link.target)] : [];
    }));
  }

  humanSpec(id: string, json = false) {
    return this.locked(() => {
      const route = this.getRoute(id);
      if (!route.hspec) throw new Error(`Route "${id}" has no HSpec link.`);
      const { errors, ...document } = humanSpecification(route.hspec, (path) => this.repo.read(path), this.humanSpecPaths(this.config));
      requireValid(errors);
      return json ? { ok: true, routeId: id, ...document } : `${document.path}:${document.line}\n\n${document.body}`;
    }, 'read');
  }

  newCard(id: string, options: { title?: string; profile?: string; route?: string } = {}) {
    validateId(id);
    if (options.route !== undefined) validateId(options.route);
    if (id === 'index') throw new Error('The change ID "index" is reserved for the registries.');
    return this.locked(() => {
      const { project } = this;
      const { files, cards, history } = this.archiveSnapshot(false);
      const archived = [...history.entries.values()];
      if (cards.some((card) => card.id === id) || archived.some((card) => card.id === id)) {
        throw new Error(`Change "${id}" already exists.`);
      }
      if (openSpecChange(this.repo, id, false)) throw new Error(`Change "${id}" already exists in OpenSpec.`);
      const path = posix.join(project.changes, `${id}.md`);
      let content = fillTemplate(files.get(project.template)!, id, options.title ?? id);
      if (options.profile !== undefined) {
        const required = requiredSections(this.config, options.profile);
        if (!required) throw new Error(`Unknown profile "${options.profile}".`);
        content = addProfile(content, this.config.locale ?? 'en', options.profile, required);
      }
      if (options.route !== undefined) content = setCardRoute(content, options.route);
      const updated = new Map(files).set(path, content);
      const nextCards = listCards(updated, [...cards.map((card) => card.path), path], project);
      requireValid(checkCards(nextCards, this.config));
      this.repo.apply(files, this.withIndexes(updated, [...nextCards, ...archived]));
      history.save();
      return path;
    });
  }

  private rulesTarget(card: Card) {
    const rules = card.route && Object.hasOwn(this.config.routes, card.route) ? this.config.routes[card.route].rules : undefined;
    if (!rules) {
      throw new Error(`${card.path}: link a configured route with a rules heading before saving a rules update.`);
    }
    return ruleTarget(rules, this.project.changes);
  }

  private ruleEdits(card: Card): RuleEdit[] {
    return readRuleUpdates(card, this.project.layout.rules).map((update) => ({
      update, id: card.id,
      target: update.operation ? ruleTarget(update.address, this.project.changes) : this.rulesTarget(card),
    }));
  }

  private groupRuleEdits(edits: RuleEdit[], files: Files) {
    const groups = new Map<string, RuleEdit[]>();
    for (const edit of edits) {
      const { target } = edit;
      const path = groups.keys().find((candidate) => samePath(candidate, target.path)) ??
        files.keys().find((candidate) => samePath(candidate, target.path)) ?? target.path;
      const group = groups.get(path) ?? [];
      group.push(edit);
      groups.set(path, group);
    }
    return groups;
  }

  private applyRuleEdits(path: string, entries: RuleEdit[], files: Files): RuleFileUpdate {
    const before = files.get(path) ?? this.repo.read(path);
    if (before === undefined) throw new Error(`${path}: rules document not found.`);
    return { path, before, after: applyRuleUpdates(before, entries) };
  }

  private plannedRuleUpdates(card: Card, files: Files) {
    return Array.from(this.groupRuleEdits(this.ruleEdits(card), files), ([path, entries]) => this.applyRuleEdits(path, entries, files));
  }

  updateCard(id: string, section: SectionKey, body: string, append = false,
    rules: { target?: string; operation?: RuleOperation; removeScenarios?: string[] } | undefined = undefined) {
    return this.locked(() => {
      const card = getCard(this.repo, this.project, id);
      if (card.archived) throw new Error(`${card.path}: archived cards are read-only for hasw update.`);
      if (section === 'rules') {
        if (append) throw new Error('Provide the complete new rules body without --append.');
        const explicitTarget = rules?.target;
        const target = explicitTarget ? ruleTarget(explicitTarget, this.project.changes) : this.rulesTarget(card);
        const document = this.repo.read(target.path);
        if (document === undefined) throw new Error(`${target.path}: rules document not found.`);
        const staged = stageRules(document, target, body, rules?.operation, rules?.removeScenarios);
        let previous: RuleUpdate[] = [];
        try {
          previous = readRuleUpdates(card, this.project.layout.rules);
        } catch (error) {
          if (explicitTarget) throw error;
        }
        const updates = previous.filter((update) => update.address !== staged.address && (explicitTarget || update.operation));
        updates.push(staged);
        body = renderRuleUpdates(updates);
      }
      const previous = new Map([[card.path, card.text]]);
      let text = updateSection(card, this.project.layout, section, body, append);
      if (section === 'continuation' && card.route && Object.hasOwn(this.config.routes, card.route)) {
        text = saveHandoff(this.repo, card.path, text, card.route, this.getRoute(card.route));
      }
      const updated = new Map([[card.path, text]]);
      requireValid(checkCards(listCards(updated, [card.path], this.project), this.config));
      return this.repo.apply(previous, updated) ? `Updated ${card.path}` : `Up to date: ${card.path}`;
    });
  }

  private closureStatus(card: Card, strictRules = false) {
    const copy = closureText[this.config.locale ?? 'en'];
    if (card.archived) return {
      status: 'archived' as const, scope: 'card', ready: false, blockers: [], uncheckedAcceptance: 0, openItems: [],
    };

    const acceptance = card.sections.find(({ title }) => title === this.project.layout.acceptance);
    const isAcceptance = (line: number) => acceptance && line > acceptance.start && line <= acceptance.end;
    const count = card.openItems.filter(({ line }) => isAcceptance(line)).length;
    const remaining = new Set<string>();
    if (count) remaining.add(`${copy.acceptance} — ${count}.`);
    for (const item of card.openItems) {
      if (!isAcceptance(item.line)) remaining.add(uncheckedItem(item, copy.line));
    }
    for (const issue of [...checkCards([card], this.config), ...checkDetails(card, this.config, true)]) {
      remaining.add(issue);
    }
    try {
      const updates = this.plannedRuleUpdates(card, new Map());
      const affected = new Map(updates.map(({ path, after }) => [path, after]));
      requireValid(this.linkErrors(affected, { ...this.config, routes: {} }));
    } catch (error) {
      if (strictRules) throw error;
      for (const issue of errorsFrom(error)) remaining.add(issue);
    }
    return {
      status: remaining.size ? 'blocked' as const : 'ready' as const,
      scope: 'card', ready: remaining.size === 0, blockers: [...remaining], uncheckedAcceptance: count,
      openItems: card.openItems.map(({ label, line }) => ({ path: card.path, line, text: label })),
    };
  }

  private formatClosure(card: Card, closure: ReturnType<Workflow['closureStatus']>) {
    const copy = closureText[this.config.locale ?? 'en'];
    const prefix = `${card.path}: `;
    const checklistBlockers = new Set(card.openItems.map((item) => uncheckedItem(item, copy.line)));
    return [
      `## ${copy.heading}`, copy[closure.status],
      ...closure.blockers.filter((item) => !checklistBlockers.has(item))
        .map((item) => `- ${item.startsWith(prefix) ? item.slice(prefix.length) : item}`),
      ...closure.openItems.map(({ path, line, text }) => `- [ ] ${text || `${copy.line} ${line}`} (${path}:${line})`),
    ].join('\n');
  }

  context(id: string, options: ContextOptions = {}) {
    return this.locked(() => {
      validateId(id);
      const paths = cardPaths(this.repo, this.project, id);
      const external = openSpecChange(this.repo, id, paths.length === 0);
      if (external && !paths.length) return openSpecContext(this.repo, id, external, options, this.config);
      if (external && !external.archived && paths.length) throw new Error(`Change "${id}" exists in both HASW and OpenSpec.`);
      const card = getCard(this.repo, this.project, id, paths);
      const { layout } = this.project;
      const { active, deferred, completed } = layout;
      const states: string[] = card.archived ? [completed] : [active, deferred];
      if (!states.includes(card.state) || !validDate(card.updated)) {
        throw new Error(`${card.path}: invalid card metadata. Run hasw check for details.`);
      }
      const requireSection = (key: SectionKey) => {
        if (key === 'rules') {
          const updates = readRuleUpdates(card, layout.rules);
          if (updates.length) return updates.map(({ address, body, operation, removeScenarios }) => {
            const removals = removeScenarios?.length ? `\n${this.config.locale === 'ru' ? 'Явное удаление сценариев' : 'Explicit scenario removals'}: ${removeScenarios.map((anchor) => `#${anchor}`).join(', ')}` : '';
            return `${operation ? `${operation.toUpperCase()} ` : ''}${address}${removals}${body ? `\n\n${body}` : ''}`;
          }).join('\n\n');
        }
        const body = sectionBody(card, layout[key]);
        if (!body) throw new Error(`${card.path}: expected one nonempty "## ${layout[key]}" section.`);
        return body;
      };
      const header = `${id} | ${card.state} | ${card.updated}\n${card.path}`;
      const state = card.archived ? 'completed' : card.state === deferred ? 'deferred' : 'active';
      const metadata = { ok: true, id, path: card.path, state, updated: card.updated, archived: card.archived };
      if (!options.resume) {
        const section = options.section ?? 'continuation';
        const body = requireSection(section);
        return options.json ? { ...metadata, section, body } : `${header}\n\n${body}`;
      }

      if (card.duplicateRoute) throw new Error(`${card.path}: expected a single Route field.`);
      let route = card.route === undefined ? 'Route: unassigned. Run hasw route to find the relevant route.' : '';
      let changes: ReturnType<typeof handoffChanges>;
      let routeData: ReturnType<Workflow['getRoute']> | undefined;
      let routeRoots: RouteRoots | undefined;
      if (card.route !== undefined) {
        validateId(card.route);
        if (card.archived && !Object.hasOwn(this.config.routes, card.route)) {
          route = `Archived route: ${card.route} (removed from config)`;
        } else {
          const view = this.viewRoute(card.route);
          routeData = view.route;
          routeRoots = view.routeRoots;
          route = `Route: ${this.formatRoute(card.route, routeData, routeRoots)}`;
        }
        if (!card.archived && routeData) {
          changes = handoffChanges(
            this.repo, card.path, card.text, card.route, this.getRoute(card.route), this.config.locale ?? 'en',
          );
        }
      }
      const closure = this.closureStatus(card);
      const sources = [{ path: card.path, reason: 'change-id', ...(this.member ? { root: this.repo.root } : {}) },
        ...technicalRouteKeys.flatMap((key) => {
        const address = routeData?.[key];
        if (!address) return [];
        const link = resolveLink('.', address);
        return link.kind === 'local' ? [{ path: link.target, reason: `route-${key}`,
          ...(routeRoots?.[key] ? { root: routeRoots[key] } : {}) }] : [];
      })];
      if (options.verify) {
        const section = card.sections.find(({ title }) => title === layout.acceptance);
        const criteria = section ? checklist(section.lines.map(({ visible }) => visible)).map(({ line, label, checked }) =>
          ({ path: card.path, line: section.start + line, text: label, checked })) : [];
        const checks = verificationNotes(card, layout);
        return verificationReport({ id, path: card.path, criteria, checks, evidencePath: checks ? card.path : null,
          closure, route: routeData ?? null, routeRoots, sources }, options.json);
      }
      const continuation = requireSection('continuation');
      if (options.json) return {
        ...metadata, continuation, ...(options.compact ? { compact: true } : {
          acceptance: requireSection('acceptance'), checks: sectionBody(card, layout.checks),
        }),
        routeId: card.route ?? null, route: routeData ?? null, ...(routeRoots ? { routeRoots } : {}),
        changedSinceHandoff: changes?.items ?? [], closure,
        sources,
      };
      return [
        header,
        changes && [`## ${changes.heading}`, ...changes.items.map((item) => `- ${item}`)].join('\n'),
        this.formatClosure(card, closure),
        `## ${layout.continuation}\n${continuation}`,
        !options.compact && `## ${layout.acceptance}\n${requireSection('acceptance')}`,
        route,
      ].filter(Boolean).join('\n\n');
    }, 'read');
  }

  list(scope: 'active' | 'archive' | 'all', json?: boolean) {
    return this.locked(() => listChanges(this.repo, this.config, scope, json), 'read');
  }

  route(id?: string, json = false) {
    return this.locked(() => {
      if (!id) {
        const routes = Object.keys(this.config.routes).sort().map((id) => ({ id, title: this.config.routes[id].title }));
        if (json) return { ok: true, routes };
        return routes.map(({ id, title }) => `${id}  ${title}`).join('\n') ||
          `No routes configured in ${configName}.`;
      }
      const { route, routeRoots } = this.viewRoute(id);
      return json ? { ok: true, id, route, ...(routeRoots ? { routeRoots } : {}) } : this.formatRoute(id, route, routeRoots);
    }, 'read');
  }

  private getRoute(id: string) {
    const routes = this.config.routes;
    if (!Object.hasOwn(routes, id)) throw new Error(`Route "${id}" was not found.`);
    const route = routes[id];
    if (!route.history) return route;
    return { ...route, history: currentOpenSpecHistory(this.repo, route.history) };
  }

  private viewRoute(id: string) {
    const base = this.getRoute(id);
    if (!this.member) return { route: base, routeRoots: undefined };
    const route = { ...base };
    const routeRoots: RouteRoots = {};
    for (const key of [...routeLinkKeys, 'command'] as const) {
      if (route[key]) routeRoots[key] = this.repo.root;
    }
    const routes = this.member.config.routes;
    const local = Object.hasOwn(routes, id) ? routes[id] : undefined;
    if (local?.check && !local.command) {
      delete route.command;
      delete routeRoots.command;
    }
    for (const key of memberRouteFields) {
      if (local?.[key] === undefined) continue;
      route[key] = local[key];
      routeRoots[key] = this.member.root;
    }
    return { route, routeRoots };
  }

  private formatRoute(id: string, route: ReturnType<Workflow['getRoute']>, roots?: RouteRoots) {
    const field = (label: string, key: keyof RouteRoots) =>
      route[key] && `${label}${roots?.[key] ? ` [${roots[key]}]` : ''}: ${route[key]}`;
    return [
      `${id}  ${route.title}`, field('Rules', 'rules'), field('Architecture', 'architecture'),
      field('Entry', 'entry'), field('Check', 'check'), field('HSpec', 'hspec'), field('History', 'history'),
      roots ? field('Check command', 'command') : route.command,
    ].filter(Boolean).join('\n');
  }

  index() {
    return this.locked(() => {
      const { files, cards, history } = this.archiveSnapshot(false);
      const count = this.repo.apply(files, this.withIndexes(files, [...cards, ...history.entries.values()]));
      history.save();
      return count ? 'Indexes updated.' : 'Indexes are up to date.';
    });
  }

  check(json = false) {
    return this.locked(() => {
      let checkedCards = 0;
      try {
        const { files, cards } = this.snapshot();
        checkedCards = cards.length;
        const errors = [...indexes(cards, this.config)].flatMap(([path, expected]) =>
          normalized(files.get(path))?.replace(generatedIndex, '<!-- Generated by hasw index -->') === expected ?
            [] : [`${path}: stale index. Run hasw index.`]);
        requireValid([...errors, ...this.linkErrors(files, this.config), ...this.memberLinkErrors()]);
        for (const card of cards) {
          if (!card.archived) this.plannedRuleUpdates(card, files);
        }
      } catch (error) {
        if (!json) throw error;
        return { ok: false, checkedCards, errors: errorsFrom(error) };
      }
      return json ? { ok: true, checkedCards, errors: [] } : `Checked ${checkedCards} change card(s).`;
    }, 'read');
  }

  checkChange(id: string, json = false) {
    return this.locked(() => {
      const card = getCard(this.repo, this.project, id);
      const routes = card.route && Object.hasOwn(this.config.routes, card.route) ? { [card.route]: this.getRoute(card.route) } : {};
      const files = new Map([[card.path, card.text]]);
      const config = { ...this.config, routes };
      requireValid(checkCards([card], this.config));
      requireValid([...this.linkErrors(files, config), ...(card.route ? this.memberLinkErrors(card.route) : [])]);
      const closure = this.closureStatus(card, true);
      return json ? { ok: true, id, path: card.path, closure } : [`Checked ${card.path}.`, ...closure.blockers].join('\n');
    }, 'read');
  }

  archive(id: string, date = today(), preview = false, json = false) {
    validateId(id);
    if (!validDate(date)) throw new Error('Use a valid archive date (YYYY-MM-DD).');
    return this.locked(() => {
      const plan = this.archivePlan(id, date, preview);
      if (plan.archived) {
        if (!json) return `Already archived: ${plan.destination}`;
        const archived = { ok: true, id, status: 'archived', destination: plan.destination };
        return preview ? { ...archived, ready: false, blockers: [], specChanges: [] } :
          { ...archived, alreadyArchived: true, updatedSpecs: [] };
      }
      const { before, after } = plan.changes;
      if (!preview) {
        this.repo.apply(before, after);
        plan.history.save(after);
        return json ? {
          ok: true, id, status: 'archived', destination: plan.destination, alreadyArchived: false, updatedSpecs: plan.rulePaths,
        } : plan.message;
      }
      const specChanges = plan.rulePaths.map((path) => ({ path, diff: fileDiff(path, before.get(path)!, after.get(path)!) }));
      if (json) return {
        ok: true, id, status: 'preview', ready: plan.blockers.length === 0, destination: plan.destination,
        blockers: plan.blockers, specChanges,
      };
      return [
        `Archive preview: ${plan.destination}`,
        ...plan.blockers,
        ...(specChanges.length ? specChanges.map(({ diff }) => diff) : ['No staged specification changes.']),
      ].join('\n\n');
    }, preview ? 'read' : 'archive');
  }

  archiveBatch(ids: string[], date = today(), preview = false, json = false) {
    for (const id of ids) validateId(id);
    if (new Set(ids).size !== ids.length) throw new Error('List each change ID only once in the archive batch.');
    if (!validDate(date)) throw new Error('Use a valid archive date (YYYY-MM-DD).');
    return this.locked(() => {
      const snapshot = this.archiveSnapshot();
      const { files, cards, history } = snapshot;
      const archivedById = new Map([...history.entries.values()].map((entry) => [entry.id, entry]));
      const entries = new Map<string, ArchiveEntry>();
      const moves = new Map<string, string>();
      const edits: RuleEdit[] = [];
      for (const id of ids) {
        const card = cards.find((candidate) => candidate.id === id);
        const archived = archivedById.get(id);
        const entry: ArchiveEntry = { id, destination: null, alreadyArchived: false, blockers: [] };
        entries.set(id, entry);
        const external = openSpecChange(this.repo, id, !card && !archived);
        if (external) {
          entry.blockers.push(card || archived ? `Change "${id}" exists in both HASW and OpenSpec.` :
            `Change "${id}" is an OpenSpec change. Archive it separately with hasw archive ${id}.`);
        } else if (archived) {
          entry.destination = archived.path;
          entry.alreadyArchived = true;
        } else if (!card) {
          entry.blockers.push(`Change "${id}" was not found.`);
        } else {
          const destination = this.archiveDestination(id, date);
          entry.destination = destination;
          entry.blockers.push(...this.archiveBlockers(card));
          if (existsSync(this.repo.path(destination))) {
            entry.blockers.push(`${destination} already exists.`);
            continue;
          }
          moves.set(pathKey(card.path), destination);
          try {
            edits.push(...this.ruleEdits(card));
          } catch (error) {
            entry.blockers.push(...errorsFrom(error));
          }
        }
      }

      const ruleUpdates: RuleFileUpdate[] = [];
      const conflicts: ({ path: string } & OverlappingRulesError['conflicts'][number])[] = [];
      for (const [path, group] of this.groupRuleEdits(edits, files)) {
        try {
          ruleUpdates.push(this.applyRuleEdits(path, group, files));
        } catch (error) {
          if (error instanceof OverlappingRulesError) {
            for (const conflict of error.conflicts) {
              conflicts.push({ path, ...conflict });
              const detail = `Rules updates overlap: ${conflict.targets.join(' and ')} (${conflict.ids.join(', ')}).`;
              for (const id of conflict.ids) entries.get(id)!.blockers.push(detail);
            }
          } else {
            for (const id of new Set(group.map(({ id }) => id))) entries.get(id)!.blockers.push(...errorsFrom(error));
          }
        }
      }
      const blocked = new Set([...entries.values()].filter(({ blockers }) => blockers.length).map(({ id }) => id));
      const plan = moves.size ? this.finishArchive(snapshot, moves, ruleUpdates, date, blocked) : undefined;
      const errors = [...new Set([...entries.values()].flatMap(({ blockers }) => blockers).concat(plan?.errors ?? []))];
      const ready = errors.length === 0;
      if (!preview && ready && plan) {
        this.repo.apply(plan.before, plan.after);
        history.save(plan.after);
      }
      const changes = [...entries.values()].map((entry) => ({ ...entry,
        status: entry.blockers.length ? 'blocked' : entry.alreadyArchived || (!preview && ready) ? 'archived' : 'ready',
      }));
      const updatedSpecs = plan?.rulePaths ?? [];
      if (json) return {
        ok: preview || ready, status: preview ? 'preview' : ready ? 'archived' : 'blocked', ready, changes, conflicts, errors,
        ...(preview ? { specChanges: updatedSpecs.map((path) => ({ path,
          diff: fileDiff(path, plan!.before.get(path)!, plan!.after.get(path)!),
        })) } : { updatedSpecs: ready ? updatedSpecs : [] }),
      };
      if (!preview) requireValid(errors);
      return [
        preview ? (ready ? 'Archive batch preview: ready.' : 'Archive batch preview: blocked.') : 'Archive batch complete.',
        ...changes.map(({ id, destination, status, alreadyArchived }) =>
          `${id}: ${alreadyArchived ? 'already archived' : status}${destination ? ` → ${destination}` : ''}`),
        ...errors,
        ...updatedSpecs.map((path) => preview ? fileDiff(path, plan!.before.get(path)!, plan!.after.get(path)!) : `Updated rules: ${path}`),
      ].join('\n\n');
    }, preview ? 'read' : 'archive');
  }

  private archiveDestination(id: string, date: string) {
    return posix.join(this.project.archive, `${date}-${id}.md`);
  }

  private archiveBlockers(card: Card) {
    const blockers: string[] = [];
    if (card.openItems.length) {
      const copy = closureText[this.config.locale ?? 'en'];
      blockers.push(
        `${card.path}: complete all unchecked items before archiving.`,
        ...card.openItems.map((item) => `- ${uncheckedItem(item, copy.line)}`),
        `Review readiness with hasw context ${card.id} --resume.`,
      );
    }
    blockers.push(...checkDetails(card, this.config, true));
    return blockers;
  }

  private archivePlan(id: string, date: string, preview = false) {
    const snapshot = this.archiveSnapshot();
    const { files, cards, history } = snapshot;
    const card = cards.find((candidate) => candidate.id === id);
    if (!card) {
      const archived = [...history.entries.values()].find((candidate) => candidate.id === id);
      if (archived) return { archived: true as const, destination: archived.path };
      throw new Error(`Change "${id}" was not found.`);
    }
    const blockers = this.archiveBlockers(card);
    if (!preview) requireValid(blockers);
    const destination = this.archiveDestination(id, date);
    if (existsSync(this.repo.path(destination))) throw new Error(`${destination} already exists.`);

    const ruleUpdates = this.plannedRuleUpdates(card, files);
    const plan = this.finishArchive(snapshot, new Map([[pathKey(card.path), destination]]), ruleUpdates, date,
      new Set(blockers.length ? [id] : []));
    requireValid(plan.errors);
    const message = [`Archived: ${destination}`, ...plan.rulePaths.map((path) => `Updated rules: ${path}`)].join('\n');
    return { archived: false as const, destination, blockers, rulePaths: plan.rulePaths, message, changes: plan, history };
  }

  private finishArchive({ files, cards, history }: ArchiveSnapshot, moves: Map<string, string>, ruleUpdates: RuleFileUpdate[], date: string,
    blocked: Set<string>) {
    const { project, config } = this;
    for (const update of ruleUpdates) files.set(update.path, update.before);
    const originals = new Map(files);
    originals.delete(project.index);
    originals.delete(project.archiveIndex);
    for (const update of ruleUpdates) originals.set(update.path, update.after);
    const scanned = new Map<string, ReturnType<typeof markdownLinks>>();
    const scan = (text: string) => {
      const known = scanned.get(text);
      if (known !== undefined) return known;
      const references = markdownLinks(text);
      scanned.set(text, references);
      return references;
    };
    const backlinks = history.sourcesTo(moves.keys());
    const errors = this.linkErrors(originals, config, {
      scan, history: history.entries, onTarget: (source, target) => { if (moves.has(target)) backlinks.add(source); },
    });
    for (const source of backlinks) {
      const entry = history.entries.get(pathKey(source));
      if (entry && !originals.has(source)) {
        const text = history.read(entry);
        files.set(source, text);
        originals.set(source, text);
      }
    }

    const relocate = (path: string) => moves.get(pathKey(path)) ?? path;
    const updated: Files = new Map();
    const archived: Files = new Map();
    for (const [path, text] of originals) {
      const target = relocate(path);
      if (target === path && !backlinks.has(path)) {
        updated.set(path, text);
        continue;
      }
      const content = target !== path ? completeCard(text, date, project.layout) : text;
      const destination = target === path ? updated : archived;
      destination.set(target, visitLinks(content, (address) => movedLink(path, target, address, relocate), scan(content)));
    }
    for (const destination of moves.values()) updated.set(destination, archived.get(destination)!);
    const nextConfig = structuredClone(config);
    for (const route of Object.values(nextConfig.routes)) {
      for (const field of routeLinkKeys) {
        const address = route[field];
        if (address !== undefined) route[field] = movedLink('.', '.', address, relocate);
      }
    }
    const nextCards = cards.map((card) => {
      const path = relocate(card.path);
      const text = updated.get(path)!;
      return path === card.path && text === card.text ? card : parseCard(path, text, project);
    });
    const changedHistory: Card[] = [];
    const historicalCards = [...history.entries.values()].map((entry) => {
      const text = updated.get(entry.path);
      if (text === undefined) return entry;
      const card = parseCard(entry.path, text, project);
      changedHistory.push(card);
      return card;
    });
    errors.push(...checkCards([...nextCards, ...changedHistory].filter(({ id }) => !blocked.has(id)), nextConfig));
    const result = this.withIndexes(updated, [...nextCards, ...historicalCards]);
    errors.push(...this.linkErrors(result, nextConfig, { removed: new Set(moves.keys()), scan, history: history.entries }));
    const nextConfigText = renderConfig(nextConfig, { text: this.configText, config });
    if (nextConfigText !== this.configText) {
      files.set(this.configPath, this.configText);
      result.set(this.configPath, nextConfigText);
    }
    const rulePaths = ruleUpdates.map(({ path }) => path).filter((path) => files.get(path) !== result.get(path)).sort();
    return { before: files, after: result, rulePaths, errors: [...new Set(errors)] };
  }
}
