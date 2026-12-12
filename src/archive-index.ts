import { hash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join, posix } from 'node:path';
import { checkCards, parseCard, type CardIndexEntry } from './cards.js';
import { settings, type Config } from './config.js';
import { type Files, type Repository } from './files.js';
import { anchors, markdownLinks, pathKey, resolveLink } from './markdown.js';

const directory = '.hasw/cache';
const cachePath = `${directory}/archive-index`;
const format = 2;

export type ArchivedCard = CardIndexEntry & {
  stamp: string;
  errors: string[];
  links: { address: string; line: number }[];
  targets: string[];
  anchors: string[];
  lineCount: number;
};

export class ArchiveIndex {
  readonly entries = new Map<string, ArchivedCard>();
  private readonly repo: Repository;
  private readonly config: Config;
  private readonly project: ReturnType<typeof settings>;
  private readonly absoluteArchive: string;
  private readonly identity: string;

  constructor(repo: Repository, config: Config, paths: string[]) {
    this.repo = repo;
    this.config = config;
    this.project = settings(config);
    this.absoluteArchive = repo.path(this.project.archive);
    this.identity = JSON.stringify([format, repo.root, this.project.archive, config.locale ?? 'en']);
    const cached = this.load();
    for (const path of paths) {
      const key = pathKey(path);
      if (this.entries.has(key)) throw new Error(`Archive path differs only by case: ${path}.`);
      const stamp = this.stamp(path);
      const entry = cached?.[path];
      this.entries.set(key, entry?.stamp === stamp && entry.path === path ? entry : this.inspect(path, stamp));
    }
  }

  private stamp(path: string) {
    const stat = lstatSync(join(this.absoluteArchive, posix.basename(path)), { bigint: true, throwIfNoEntry: false });
    if (!stat?.isFile()) throw new Error(`Expected a regular archive file at ${path}.`);
    return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
  }

  read(entry: Pick<ArchivedCard, 'path' | 'stamp'>) {
    const text = this.repo.read(entry.path);
    if (text === undefined || this.stamp(entry.path) !== entry.stamp) {
      throw new Error(`${entry.path} changed. Retry the command.`);
    }
    return text;
  }

  private inspect(path: string, stamp: string): ArchivedCard {
    const text = this.read({ path, stamp });
    const card = parseCard(path, text, this.project);
    const { id, name, title, state, archived } = card;
    const links = markdownLinks(text).map(({ address, line }) => ({ address, line }));
    const targets = new Set(links.flatMap(({ address }) => {
      const link = resolveLink(path, address);
      return link.kind === 'local' ? [pathKey(link.target)] : [];
    }));
    return {
      path, id, name, title, state, archived, stamp,
      errors: checkCards([card], this.config),
      links, targets: [...targets],
      anchors: [...anchors(text)], lineCount: text.split(/\r?\n/).length,
    };
  }

  sourcesTo(targets: Iterable<string>) {
    const requested = new Set(targets);
    return new Set([...this.entries.values()].filter((entry) => entry.targets.some((target) => requested.has(target)))
      .map(({ path }) => path));
  }

  private load(): Record<string, ArchivedCard> | undefined {
    try {
      const text = this.repo.read(cachePath);
      if (text === undefined) return;
      const newline = text.indexOf('\n');
      const payload = text.slice(newline + 1);
      if (newline !== 64 || text.slice(0, newline) !== hash('sha256', payload)) return;
      const cached = JSON.parse(payload);
      if (cached.identity === this.identity && cached.entries && typeof cached.entries === 'object') return cached.entries;
    } catch {
      // The index is derived from the checkout and can be rebuilt without it.
    }
  }

  save(changed: Files = new Map()) {
    try {
      for (const path of changed.keys()) {
        if (posix.dirname(path) !== this.project.archive || path === this.project.archiveIndex || !/\.md$/i.test(path)) continue;
        this.entries.set(pathKey(path), this.inspect(path, this.stamp(path)));
      }
      const entries = Object.fromEntries([...this.entries.values()].map((entry) => [entry.path, entry]));
      const payload = JSON.stringify({ identity: this.identity, entries });
      const text = `${hash('sha256', payload)}\n${payload}`;
      const ignore = `${directory}/.gitignore`;
      if (this.repo.read(ignore) === undefined) this.repo.apply(new Map(), new Map([[ignore, '*\n']]));
      const previous = this.repo.read(cachePath);
      if (previous !== text) this.repo.apply(previous === undefined ? new Map() : new Map([[cachePath, previous]]), new Map([[cachePath, text]]));
    } catch {
      // A cache write failure must not invalidate a committed archive operation.
    }
  }
}
