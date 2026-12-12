import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isScalar, parseDocument, stringify } from 'yaml';

export const configName = '.hasw/config.yaml';
export const openSpecArchiveDirectory = 'openspec/changes/archive';
export const idPattern = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

export const layouts = {
  en: {
    state: 'State', updated: 'Updated', active: 'In progress', deferred: 'Deferred',
    completed: 'Completed', continuation: 'Continuation', scope: 'Goal and scope',
    acceptance: 'Acceptance criteria', checks: 'Checks', requirements: 'Requirements',
    design: 'Design', plan: 'Implementation plan', decisions: 'Decisions', rules: 'Rules update',
  },
  ru: {
    state: 'Состояние', updated: 'Обновлено', active: 'В работе', deferred: 'Отложено',
    completed: 'Завершено', continuation: 'Продолжение', scope: 'Цель и границы',
    acceptance: 'Критерии приёмки', checks: 'Проверки', requirements: 'Требования',
    design: 'Проектирование', plan: 'План реализации', decisions: 'Решения', rules: 'Обновление правил',
  },
};

export type Locale = keyof typeof layouts;
export type Layout = typeof layouts[Locale];
export const agentTools = ['opencode', 'codex'] as const;
export type AgentTool = typeof agentTools[number];
export const actions = ['explore', 'propose', 'resume', 'verify', 'archive'] as const;
export type Action = typeof actions[number];
export const profileSections = ['requirements', 'design', 'plan', 'decisions', 'checks'] as const;
export type ProfileSection = typeof profileSections[number];
const detailedProfile: ProfileSection[] = ['requirements', 'design', 'plan', 'checks'];
export const technicalRouteKeys = ['rules', 'entry', 'check', 'architecture', 'history'] as const;
export const routeLinkKeys = [...technicalRouteKeys, 'hspec'] as const;
export type Route = {
  title: string;
  rules?: string;
  entry?: string;
  check?: string;
  architecture?: string;
  history?: string;
  hspec?: string;
  command?: string;
};
export type Config = {
  version: 1;
  locale?: Locale;
  changes?: string;
  linkScope?: string[];
  tools?: AgentTool[];
  guidance?: Partial<Record<Action, string>>;
  profiles?: Record<string, { required: ProfileSection[] }>;
  stores?: Record<string, string>;
  store?: string;
  routes: Record<string, Route>;
};

export function pathInRepo(value: string): boolean {
  return value === '.' || (value.length > 0 && !/[\\\u0000:*?"<>|]/.test(value) &&
    value.split('/').every((part) => part !== '' && !/[. ]$/.test(part)));
}

export function validateId(id: string): void {
  if (!idPattern.test(id) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/.test(id)) {
    throw new Error('Use a lowercase ID such as basket-search or release-0.1.0.');
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function configDocument(text: string) {
  const document = parseDocument(text, { stringKeys: true });
  if (document.errors.length) throw new Error(`${configName}: ${document.errors[0].message.trimEnd()}`);
  return document;
}

export function parseConfig(text: string): Config {
  const document = configDocument(text);
  let raw: unknown;
  try {
    raw = document.toJS({ maxAliasCount: 0 });
  } catch (error) {
    throw new Error(`${configName}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!record(raw) || raw.version !== 1 || !record(raw.routes)) {
    throw new Error(`${configName} requires version 1 and a routes object.`);
  }
  if (raw.locale !== undefined && raw.locale !== 'en' && raw.locale !== 'ru') {
    throw new Error('locale must be en or ru.');
  }
  if (raw.changes !== undefined && (typeof raw.changes !== 'string' || raw.changes === '.' ||
      !pathInRepo(raw.changes) || raw.changes.toLowerCase().split('/').includes('.git'))) {
    throw new Error('changes must be a repository-relative directory.');
  }
  if (raw.linkScope !== undefined && (!Array.isArray(raw.linkScope) ||
      raw.linkScope.some((path) => typeof path !== 'string' || !pathInRepo(path)))) {
    throw new Error('linkScope must contain repository-relative files or directories.');
  }
  if (raw.tools !== undefined && (!Array.isArray(raw.tools) || raw.tools.some((tool) => !agentTools.includes(tool)))) {
    throw new Error(`tools must contain supported values: ${agentTools.join(', ')}.`);
  }
  if (raw.guidance !== undefined && (!record(raw.guidance) || Object.entries(raw.guidance).some(([action, text]) =>
    !actions.includes(action as Action) || typeof text !== 'string' || !text.trim()))) {
    throw new Error(`guidance must map these actions to nonempty text: ${actions.join(', ')}.`);
  }
  if (raw.profiles !== undefined) {
    if (!record(raw.profiles)) throw new Error('profiles must be an object.');
    for (const [id, profile] of Object.entries(raw.profiles)) {
      validateId(id);
      if (id === 'detailed' || !record(profile) || !Array.isArray(profile.required) || !profile.required.length ||
        profile.required.some((section) => !profileSections.includes(section)) ||
        new Set(profile.required).size !== profile.required.length) {
        throw new Error(`Profile "${id}" must have unique required sections from: ${profileSections.join(', ')}. The detailed profile is reserved.`);
      }
    }
  }
  if (raw.stores !== undefined) {
    if (!record(raw.stores)) throw new Error('stores must map IDs to project directories.');
    for (const [id, path] of Object.entries(raw.stores)) {
      validateId(id);
      if (typeof path !== 'string' || !path.trim() || /[\u0000\r\n]/.test(path)) throw new Error(`Store "${id}" needs a directory path.`);
    }
  }
  if (raw.store !== undefined && (typeof raw.store !== 'string' || !record(raw.stores) || !Object.hasOwn(raw.stores, raw.store))) {
    throw new Error('store must name a directory in the stores map.');
  }
  for (const [id, route] of Object.entries(raw.routes)) {
    validateId(id);
    if (!record(route) || typeof route.title !== 'string' || !route.title.trim() ||
      !routeLinkKeys.some((key) => route[key] !== undefined) ||
      [...routeLinkKeys, 'command'].some((key) => {
        const value = route[key];
        return value !== undefined && (typeof value !== 'string' || !value.trim());
      })) {
      throw new Error(`Route "${id}" requires a title and at least one path (rules, entry, check, architecture, history or hspec).`);
    }
  }
  return raw as Config;
}

export function renderConfig(config: Config, previous?: { text: string; config: Config }) {
  if (previous === undefined) return stringify(config);
  if (isDeepStrictEqual(previous.config, config)) return previous.text;

  const document = configDocument(previous.text);
  function update(before: unknown, after: unknown, keys: (string | number)[]) {
    if (isDeepStrictEqual(before, after)) return;
    if (record(before) && record(after)) {
      for (const key of Object.keys(before)) {
        if (!Object.hasOwn(after, key)) document.deleteIn([...keys, key]);
      }
      for (const [key, value] of Object.entries(after)) update(before[key], value, [...keys, key]);
      return;
    }
    if (Array.isArray(before) && Array.isArray(after) && isDeepStrictEqual(before, after.slice(0, before.length))) {
      for (const value of after.slice(before.length)) document.addIn(keys, value);
      return;
    }
    const node = document.getIn(keys, true);
    if (isScalar(node) && typeof after === typeof before) node.value = after;
    else document.setIn(keys, after);
  }

  update(previous.config, config, []);
  const text = document.toString();
  return previous.text.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text;
}

export function settings(config: Config) {
  const changes = config.changes ?? 'docs/changes';
  const archive = posix.join(changes, 'archive');
  return {
    changes, archive,
    index: posix.join(changes, 'INDEX.md'),
    archiveIndex: posix.join(archive, 'INDEX.md'),
    template: posix.join(changes, '_TEMPLATE.md'),
    layout: layouts[config.locale ?? 'en'],
    linkScope: config.linkScope ?? ['docs', 'README.md', 'AGENTS.md'],
  };
}

export function requiredSections(config: Config, profile: string): ProfileSection[] | undefined {
  if (profile === 'detailed') return detailedProfile;
  return config.profiles && Object.hasOwn(config.profiles, profile) ? config.profiles[profile].required : undefined;
}

export function findConfig(cwd: string, exact = false) {
  for (let directory = resolve(cwd); ; directory = dirname(directory)) {
    const path = join(directory, configName);
    if (existsSync(path)) {
      const text = readFileSync(path, 'utf8');
      return { root: directory, name: configName, text, config: parseConfig(text) };
    }
    if (exact || directory === dirname(directory) || existsSync(join(directory, '.git'))) {
      return undefined;
    }
  }
}
