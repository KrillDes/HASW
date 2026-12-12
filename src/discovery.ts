import { hash } from 'node:crypto';
import { posix } from 'node:path';
import { pathInRepo, settings, type Config, type Route } from './config.js';
import { type Repository } from './files.js';
import { headings, linkPath, markdownLines, resolveLink, samePath } from './markdown.js';

const kinds = {
  adr: { key: 'architecture', prefix: 'adr' },
  adrs: { key: 'architecture', prefix: 'adr' },
  decisions: { key: 'architecture', prefix: 'adr' },
  'architecture-decisions': { key: 'architecture', prefix: 'adr' },
  spec: { key: 'rules', prefix: 'spec' },
  specs: { key: 'rules', prefix: 'spec' },
  hspec: { key: 'hspec', prefix: 'hspec' },
  hspecs: { key: 'hspec', prefix: 'hspec' },
  changes: { key: 'history', prefix: 'change' },
} as const;
type Kind = typeof kinds[keyof typeof kinds];

function sourceDirectories(repo: Repository, parent = '.'): { path: string; kind: Kind }[] {
  return repo.entries(parent).flatMap((entry) => {
    if (!entry.isDirectory()) return [];
    const path = parent === '.' ? entry.name : `${parent}/${entry.name}`;
    if (!pathInRepo(path)) return [];
    const name = entry.name.toLowerCase();
    if (Object.hasOwn(kinds, name)) return [{ path, kind: kinds[name as keyof typeof kinds] }];
    const containers = parent === '.' ? ['doc', 'docs', 'documentation', 'openspec']
      : ['doc', 'docs', 'documentation'].includes(parent.toLowerCase()) ? ['openspec', 'architecture'] : [];
    return containers.includes(name) ? sourceDirectories(repo, path) : [];
  });
}

function candidatePaths(repo: Repository, source: string, kind: Kind, changes: string) {
  const candidates = new Map<string, { topic: string; titlePath?: string }>();
  for (const path of [...repo.documentPaths([source])].sort()) {
    if (!pathInRepo(path)) continue;
    const inChanges = samePath(path.slice(0, changes.length + 1), `${changes}/`);
    const parent = posix.dirname(path);
    if (inChanges && (!samePath(source, changes) || samePath(parent, changes) ||
        samePath(parent, `${changes}/archive`))) continue;
    const parts = posix.relative(source, path).split('/');
    const name = parts.at(-1)!;
    if (name.startsWith('_')) continue;
    if (kind.key === 'history') {
      const archive = parts[0].toLowerCase() === 'archive' ? 1 : 0;
      if (parts.length > archive + 1) {
        const folder = posix.join(source, ...parts.slice(0, archive + 1));
        const topic = parts[archive];
        const previous = candidates.get(folder);
        const primary = parts.length === archive + 2;
        if (primary && /^proposal\.md$/i.test(name)) candidates.set(folder, { topic, titlePath: path });
        else if (!previous?.titlePath && primary && /^readme\.md$/i.test(name)) {
          candidates.set(folder, { topic, titlePath: path });
        } else if (!previous) candidates.set(folder, { topic });
        continue;
      }
    }
    if (/^(?:index|readme)\.md$/i.test(name)) continue;
    const stem = name.slice(0, -3);
    const topic = kind.key === 'rules' && /^spec$/i.test(stem) && parts.length > 1
      ? parts.at(-2)! : stem;
    candidates.set(path, { topic, titlePath: path });
  }
  return candidates;
}

export function discoverRoutes(repo: Repository, config: Config) {
  const routes = { ...config.routes };
  const changes = settings(config).changes;
  const known = new Map<Kind['key'], Set<string>>([
    ['rules', new Set()], ['architecture', new Set()], ['history', new Set()], ['hspec', new Set()],
  ]);
  const pathKey = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
  for (const route of Object.values(routes)) {
    for (const [key, targets] of known) {
      const address = route[key];
      if (address === undefined) continue;
      const link = resolveLink('.', address);
      if (link.kind === 'local') targets.add(pathKey(link.target));
    }
  }

  const sources = sourceDirectories(repo).sort((a, b) => a.path < b.path ? -1 : 1);
  for (const { path: source, kind } of sources) {
    const targets = known.get(kind.key)!;
    for (const [path, { topic, titlePath }] of candidatePaths(repo, source, kind, changes)) {
      if (targets.has(pathKey(path))) continue;
      const slug = topic.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const base = `${kind.prefix}-${slug || hash('sha256', path, 'hex').slice(0, 8)}`;
      let id = base;
      for (let suffix = 2; Object.hasOwn(routes, id); suffix++) id = `${base}-${suffix}`;
      const title = titlePath ? headings(markdownLines(repo.read(titlePath) ?? '')).find((h) => h.level === 1)?.title : '';
      routes[id] = { title: title || topic, [kind.key]: linkPath(path) } satisfies Route;
      targets.add(pathKey(path));
    }
  }
  return routes;
}
