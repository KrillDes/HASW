import { hash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { idPattern, technicalRouteKeys, type Locale, type Route } from './config.js';
import { type Repository } from './files.js';
import { headings, joinLines, markdownLines, resolveLink, samePath } from './markdown.js';

const marker = /^<!-- (?:hasw|isw)-handoff (.*) -->$/;
type RouteKey = typeof technicalRouteKeys[number];
type Target = { address: string; fingerprint: string };
type Snapshot = {
  version: 1;
  route: string;
  commandFingerprint: string;
  targets: Partial<Record<RouteKey, Target>>;
};

const messages = {
  en: {
    title: 'Changed since the handoff',
    route: 'Linked route changed',
    target: 'Route target changed',
    command: 'Verification command changed',
    missing: 'missing',
    unavailable: 'could not inspect',
  },
  ru: {
    title: 'Изменилось после записи сводки',
    route: 'Изменился маршрут',
    target: 'Изменилась ссылка в маршруте',
    command: 'Изменилась команда проверки',
    missing: 'файл отсутствует',
    unavailable: 'не удалось проверить файл',
  },
};

function checkpointLine(text: string) {
  const lines = markdownLines(text);
  const end = headings(lines).find(({ level }) => level === 2)?.index ?? lines.length;
  const index = lines.findIndex(({ raw }, i) => i < end && marker.test(raw));
  return { lines, end, index };
}

function readCheckpoint(text: string): Snapshot | undefined {
  if (!text.includes('-handoff ')) return undefined;
  const { lines, index } = checkpointLine(text);
  if (index < 0) return undefined;
  try {
    const snapshot = JSON.parse(marker.exec(lines[index].raw)![1]) as Snapshot | null;
    if (snapshot?.version === 1 && typeof snapshot.route === 'string' && idPattern.test(snapshot.route) &&
        typeof snapshot.commandFingerprint === 'string' && snapshot.targets &&
        typeof snapshot.targets === 'object' && !Array.isArray(snapshot.targets) && technicalRouteKeys.every((key) => {
          const entry = snapshot.targets[key];
          return entry === undefined || (typeof entry?.address === 'string' && typeof entry.fingerprint === 'string');
        })) return snapshot;
  } catch {
    // The optional checkpoint can be recreated by saving the continuation.
  }
  return undefined;
}

function fingerprint(repo: Repository, path: string) {
  try {
    const target = repo.path(path);
    const stat = statSync(target, { throwIfNoEntry: false });
    if (!stat) return 'missing';
    return stat.isFile() ? hash('sha256', readFileSync(target), 'hex') : 'untracked';
  } catch {
    return 'unavailable';
  }
}

function snapshot(repo: Repository, cardPath: string, id: string, route: Route): Snapshot {
  const targets: Snapshot['targets'] = {};
  const hashes = new Map<string, string>();
  for (const key of technicalRouteKeys) {
    const address = route[key];
    if (address === undefined) continue;
    const link = resolveLink('.', address);
    let state = 'untracked';
    if (link.kind === 'local' && !samePath(link.target, cardPath)) {
      if (!hashes.has(link.target)) hashes.set(link.target, fingerprint(repo, link.target));
      state = hashes.get(link.target)!;
    }
    targets[key] = { address, fingerprint: state };
  }
  const commandFingerprint = route.command === undefined ? '' : hash('sha256', route.command, 'hex');
  return { version: 1, route: id, commandFingerprint, targets };
}

export function saveHandoff(repo: Repository, path: string, text: string, id: string, route: Route) {
  const { lines, end, index } = checkpointLine(text);
  const json = JSON.stringify(snapshot(repo, path, id, route)).replace(/[<>]/g, (char) =>
    char === '<' ? '\\u003c' : '\\u003e');
  const markerLine = `<!-- hasw-handoff ${json} -->`;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return joinLines(text, lines.map(({ raw }, i) => {
    if (i === index) return markerLine;
    if (index < 0 && i === end) return markerLine + eol + eol + raw;
    return raw;
  }));
}

export function handoffChanges(repo: Repository, path: string, text: string, id: string, route: Route, locale: Locale) {
  const before = readCheckpoint(text);
  if (!before) return undefined;
  const copy = messages[locale];
  if (before.route !== id) return { heading: copy.title, items: [`${copy.route}: ${before.route} → ${id}`] };

  const after = snapshot(repo, path, id, route);
  const changes = new Set<string>();
  for (const key of technicalRouteKeys) {
    const saved = before.targets[key];
    const current = after.targets[key];
    if (saved?.address !== current?.address) {
      changes.add(`${copy.target} (${key})`);
    } else if (current && saved?.fingerprint !== current.fingerprint) {
      const link = resolveLink('.', current.address);
      const file = link.kind === 'local' ? link.target : current.address;
      const status = current.fingerprint === 'missing' ? copy.missing
        : current.fingerprint === 'unavailable' ? copy.unavailable : '';
      changes.add(status ? `${file} (${status})` : file);
    }
  }
  if (before.commandFingerprint !== after.commandFingerprint) changes.add(copy.command);
  return changes.size ? { heading: copy.title, items: [...changes] } : undefined;
}
