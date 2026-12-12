import {
  closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync,
  realpathSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { configName, openSpecArchiveDirectory, pathInRepo } from './config.js';

export type Files = Map<string, string>;
const lockFile = '.isw.lock';
const journalFile = '.isw-journal.json';
const recoveryClaim = /^\.isw-recover-(\d+)-[a-f0-9-]{36}\.lock$/;
const readerClaim = /^\.isw-read-(\d+)-[a-f0-9-]{36}\.lock$/;
const openSpecLock = `${openSpecArchiveDirectory}/.openspec-archive.lock`;
const ignoredDirs = new Set(['.git', 'node_modules']);
type JournalEntry = { path: string; before: string | null; after: string | null };
export type DirectoryMove = { from: string; to: string };
type Journal = { version: 1; id: string; entries: JournalEntry[]; move?: DirectoryMove; sharedArchive?: boolean };

function safePath(path: unknown): path is string {
  if (typeof path !== 'string' || !pathInRepo(path) || path === '.') return false;
  return !path.toLowerCase().split('/').some((part) =>
    part === '.git' || part === lockFile || part === journalFile || part === '.openspec-archive.lock' ||
    recoveryClaim.test(part) || readerClaim.test(part));
}

function validMove(move: DirectoryMove, paths: string[]) {
  if (!safePath(move?.from) || !safePath(move.to)) return false;
  const key = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
  const under = (path: string, parent: string) => key(path) === key(parent) || key(path).startsWith(`${key(parent)}/`);
  return !under(move.from, move.to) && !under(move.to, move.from) &&
    paths.every((path) => !under(path, move.from) && !under(path, move.to) && !under(move.from, path) && !under(move.to, path));
}

function isRunning(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('The HASW lock contains an invalid process ID.');
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return true;
    throw error;
  }
}

function parseJournal(text: string): Journal {
  try {
    const journal: Journal = JSON.parse(text);
    const seen = new Set<string>();
    if (journal.version === 1 && /^[0-9a-f-]{36}$/.test(journal.id) && Array.isArray(journal.entries) &&
        (journal.sharedArchive === undefined || typeof journal.sharedArchive === 'boolean') &&
        (journal.move !== undefined ? validMove(journal.move, journal.entries.map(({ path }) => path)) : journal.entries.length > 1) &&
        journal.entries.every(({ path, before, after }) => {
          if (!safePath(path)) return false;
          const key = process.platform === 'win32' ? path.toLowerCase() : path;
          if (seen.has(key)) return false;
          seen.add(key);
          return (before === null || typeof before === 'string') && (after === null || typeof after === 'string') && before !== after;
        })) return journal;
  } catch {
    // The original journal remains available if it cannot be read safely.
  }
  throw new Error(`${journalFile} is invalid. No files were restored.`);
}

export class Repository {
  readonly root: string;
  private archiveClaim?: string;

  constructor(root: string) {
    this.root = realpathSync(root);
  }

  path(path: string) {
    const target = resolve(this.root, path);
    const fromRoot = relative(this.root, target);
    if (isAbsolute(fromRoot) || fromRoot === '..' || fromRoot.startsWith(`..${sep}`)) {
      throw new Error(`Path leaves the project: ${path}`);
    }
    for (let current = target; current !== this.root; current = dirname(current)) {
      if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
        throw new Error(`HASW paths cannot cross a symbolic link: ${path}`);
      }
    }
    return target;
  }

  read(path: string) {
    const target = this.path(path);
    const stat = statSync(target, { throwIfNoEntry: false });
    if (!stat) return undefined;
    if (!stat.isFile()) throw new Error(`Expected a file at ${path}.`);
    return readFileSync(target, 'utf8');
  }

  entries(path: string) {
    const target = this.path(path);
    return existsSync(target) ? readdirSync(target, { withFileTypes: true }) : [];
  }

  *documentPaths(paths: string[]): IterableIterator<string> {
    const repo = this;
    function* directory(path: string): IterableIterator<string> {
      for (const entry of repo.entries(path)) {
        if (ignoredDirs.has(entry.name)) continue;
        const child = path === '.' ? entry.name : `${path}/${entry.name}`;
        if (entry.isDirectory()) yield* directory(child);
        else if (entry.isFile() && /\.md$/i.test(child)) yield child;
      }
    }
    for (const path of paths) {
      const stat = lstatSync(repo.path(path), { throwIfNoEntry: false });
      if (stat?.isDirectory()) yield* directory(path);
      else if (stat?.isFile() && /\.md$/i.test(path)) yield path;
    }
  }

  private assertNoPendingWrite() {
    if (this.hasPendingWrite()) throw new Error('An HASW write is pending. Run hasw recover after the writer has stopped.');
  }

  hasPendingWrite() {
    return existsSync(this.path(journalFile));
  }

  private hasOpenSpec() {
    return Boolean(lstatSync(this.path('openspec'), { throwIfNoEntry: false })?.isDirectory() &&
      lstatSync(this.path('openspec/changes'), { throwIfNoEntry: false })?.isDirectory());
  }

  private openSpecBusy() {
    return new Error(`OpenSpec archive lock is busy: ${openSpecLock}. Retry after archiving finishes.`);
  }

  private archiveStamp() {
    if (!this.hasOpenSpec()) return undefined;
    const archive = this.path(openSpecArchiveDirectory);
    const stat = lstatSync(archive, { throwIfNoEntry: false, bigint: true });
    if (!stat) return undefined;
    if (existsSync(this.path(openSpecLock))) throw this.openSpecBusy();
    return `${stat.dev}:${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}`;
  }

  readLocked<T>(work: () => T): T {
    this.assertNoPendingWrite();
    const claim = this.path(`.isw-read-${process.pid}-${randomUUID()}.lock`);
    writeFileSync(claim, '', { flag: 'wx' });
    try {
      // Publish the reader before checking for a writer. A writer takes its lock first, then checks for readers.
      if (existsSync(this.path(lockFile))) throw new Error(`${lockFile} exists. Another HASW command may be running.`);
      this.assertNoPendingWrite();
      const stamp = this.archiveStamp();
      const result = work();
      if (stamp !== this.archiveStamp()) throw new Error('OpenSpec archive changed during the read. Retry the command.');
      return result;
    } finally {
      unlinkSync(claim);
    }
  }

  private assertNoReaders() {
    for (const { name } of this.entries('.')) {
      const match = readerClaim.exec(name);
      if (!match) continue;
      const path = this.path(name);
      if (isRunning(Number(match[1]))) {
        if (existsSync(path)) throw new Error('An HASW read or check is running. Retry the write after it finishes.');
        continue;
      }
      try {
        unlinkSync(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }

  locked<T>(work: () => T): T {
    this.assertNoPendingWrite();
    const lock = this.path(lockFile);
    let fd: number;
    try {
      fd = openSync(lock, 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new Error(`${lockFile} exists. Another HASW command may be running.`);
      }
      throw error;
    }
    try {
      writeFileSync(fd, `${process.pid}\n`);
      this.assertNoPendingWrite();
      this.assertNoReaders();
      return work();
    } finally {
      closeSync(fd);
      unlinkSync(lock);
    }
  }

  archiveLocked<T>(work: () => T): T {
    return this.locked(() => {
      if (!this.hasOpenSpec()) return work();
      const claim = this.acquireArchiveClaim();
      this.archiveClaim = claim;
      try {
        return work();
      } finally {
        this.archiveClaim = undefined;
        if (!existsSync(this.path(journalFile))) this.releaseArchiveClaim(claim);
      }
    });
  }

  private acquireArchiveClaim() {
    const lock = this.path(openSpecLock);
    mkdirSync(dirname(lock), { recursive: true });
    const claim = JSON.stringify({ pid: process.pid, nonce: randomUUID(), owner: 'isw' });
    let fd: number;
    try {
      fd = openSync(lock, 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw this.openSpecBusy();
      throw error;
    }
    try {
      writeFileSync(fd, claim, { flush: true });
    } catch (error) {
      const owned = fstatSync(fd, { bigint: true });
      try {
        const current = lstatSync(lock, { bigint: true, throwIfNoEntry: false });
        if (current && current.ino === owned.ino && current.dev === owned.dev) unlinkSync(lock);
      } finally {
        closeSync(fd);
      }
      throw error;
    }
    closeSync(fd);
    return claim;
  }

  private releaseArchiveClaim(claim: string) {
    const path = this.path(openSpecLock);
    const before = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!before?.isFile()) return;
    try {
      if (readFileSync(path, 'utf8') !== claim) return;
      const after = lstatSync(path, { bigint: true });
      if (before.ino === after.ino && before.dev === after.dev) unlinkSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  private abandonedArchiveClaim(claim: string | undefined) {
    if (!claim) return false;
    try {
      const data = JSON.parse(claim);
      return data.owner === 'isw' && typeof data.nonce === 'string' && !isRunning(data.pid);
    } catch {
      return false;
    }
  }

  apply(before: Files, after: Files, move?: DirectoryMove): number {
    const changed = [...new Set([...after.keys(), ...before.keys()])]
      .filter((path) => before.get(path) !== after.get(path));
    if (move && (!validMove(move, changed) || this.moveState(move) !== 'source')) {
      throw new Error(`${move.from}: archive source or destination changed. Retry the command.`);
    }
    for (const path of changed) {
      if (this.read(path) !== before.get(path)) throw new Error(`${path} changed. Retry the command.`);
    }
    const journal: Journal | undefined = changed.length > 1 || move ? {
      version: 1, id: randomUUID(), entries: changed.map((path) => ({
        path, before: before.get(path) ?? null, after: after.get(path) ?? null,
      })), move, sharedArchive: this.archiveClaim ? true : undefined,
    } : undefined;
    if (journal) this.write(journalFile, JSON.stringify(journal), undefined, true);
    const written: string[] = [];
    let moved = false;
    try {
      if (move) {
        this.moveDirectory(move);
        moved = true;
      }
      for (const [index, path] of changed.entries()) {
        if (this.read(path) !== before.get(path)) throw new Error(`${path} changed. Retry the command.`);
        this.write(path, after.get(path), journal && `${journal.id}-${index}`);
        written.push(path);
      }
    } catch (error) {
      const failures: string[] = [];
      for (const path of written.reverse()) {
        try {
          if (this.read(path) !== after.get(path)) throw new Error(`${path} changed during rollback.`);
          this.write(path, before.get(path));
        } catch {
          failures.push(path);
        }
      }
      if (move && moved && !failures.length) {
        try {
          this.moveDirectory({ from: move.to, to: move.from });
        } catch {
          failures.push(move.from);
        }
      }
      if (failures.length) throw new Error(`Could not restore ${failures.join(', ')}.`, { cause: error });
      if (journal) this.write(journalFile, undefined);
      throw error;
    }
    if (journal) this.write(journalFile, undefined);
    return changed.length + Number(Boolean(move));
  }

  recover() {
    const claim = `.isw-recover-${process.pid}-${randomUUID()}.lock`;
    const claimPath = this.path(claim);
    writeFileSync(claimPath, '', { flag: 'wx' });
    try {
      // A contender publishes its claim before looking for other live contenders.
      const competing = this.entries('.').map(({ name }) => name)
        .filter((name) => name !== claim && recoveryClaim.test(name));
      if (competing.some((name) => isRunning(Number(recoveryClaim.exec(name)![1])))) {
        throw new Error('Another HASW recovery is running or starting. Retry hasw recover.');
      }
      const owner = this.read(lockFile);
      if (owner !== undefined && isRunning(Number(owner.trim()))) {
        throw new Error('Another HASW command is running. Retry hasw recover after it stops.');
      }
      const journalText = this.read(journalFile);
      if (journalText === undefined) {
        if (this.hasOpenSpec()) {
          const claim = this.read(openSpecLock);
          if (claim && this.abandonedArchiveClaim(claim)) this.releaseArchiveClaim(claim);
        }
        for (const name of competing) this.write(name, undefined);
        if (owner !== undefined) this.write(lockFile, undefined);
        return 'No interrupted HASW write.';
      }

      // Keep the old lock in place until recovery finishes. If it was already gone,
      // use a normal exclusive lock while the journal still blocks normal commands.
      if (owner === undefined) writeFileSync(this.path(lockFile), `${process.pid}\n`, { flag: 'wx' });
      let complete = false;
      try {
        const journal = parseJournal(journalText);
        this.assertNoReaders();
        let archiveClaim: string | undefined;
        if (journal.sharedArchive) {
          archiveClaim = this.read(openSpecLock);
          if (archiveClaim === undefined) archiveClaim = this.acquireArchiveClaim();
          else if (!this.abandonedArchiveClaim(archiveClaim)) throw this.openSpecBusy();
        }
        if (journal.move) this.moveState(journal.move);
        for (const entry of journal.entries) this.recoveryState(entry);
        for (const [index, entry] of Array.from(journal.entries.entries()).reverse()) {
          const token = `${journal.id}-${index}`;
          const temporary = this.path(posix.join(posix.dirname(entry.path), `.isw-${token}.tmp`));
          if (existsSync(temporary)) unlinkSync(temporary);
          if (this.recoveryState(entry) !== entry.before) this.write(entry.path, entry.before ?? undefined, token);
        }
        if (journal.move && this.moveState(journal.move) === 'destination') {
          this.moveDirectory({ from: journal.move.to, to: journal.move.from });
        }
        for (const name of competing) this.write(name, undefined);
        this.write(journalFile, undefined);
        complete = true;
        if (archiveClaim) this.releaseArchiveClaim(archiveClaim);
        return `Recovered ${journal.entries.length} file(s)${journal.move ? ' and the change folder' : ''} from an interrupted HASW write.`;
      } finally {
        if (complete || owner === undefined) this.write(lockFile, undefined);
      }
    } finally {
      unlinkSync(claimPath);
    }
  }

  private recoveryState({ path, before, after }: JournalEntry) {
    const current = this.read(path) ?? null;
    if (current !== before && current !== after) {
      throw new Error(`${path} changed outside the interrupted write. Review it before running hasw recover again.`);
    }
    return current;
  }

  private moveState(move: DirectoryMove) {
    const source = lstatSync(this.path(move.from), { throwIfNoEntry: false });
    const destination = lstatSync(this.path(move.to), { throwIfNoEntry: false });
    if (source?.isDirectory() && !destination) return 'source';
    if (!source && destination?.isDirectory()) return 'destination';
    throw new Error(`${move.from} and ${move.to}: expected exactly one change directory. Review both paths before retrying.`);
  }

  private moveDirectory(move: DirectoryMove) {
    if (this.moveState(move) !== 'source') throw new Error(`${move.from}: the change directory moved. Retry the command.`);
    const destination = this.path(move.to);
    mkdirSync(dirname(destination), { recursive: true });
    renameSync(this.path(move.from), destination);
  }

  private write(path: string, content: string | undefined, token: string = randomUUID(), flush = false) {
    const target = this.path(path);
    if (content === undefined) {
      unlinkSync(target);
      return;
    }
    mkdirSync(dirname(target), { recursive: true });
    const temporary = join(dirname(target), `.isw-${token}.tmp`);
    const mode = statSync(target, { throwIfNoEntry: false })?.mode;
    try {
      writeFileSync(temporary, content, { flag: 'wx', mode, flush });
      renameSync(temporary, target);
    } finally {
      if (existsSync(temporary)) unlinkSync(temporary);
    }
  }
}

export function initRoot(cwd: string) {
  for (let directory = resolve(cwd); ; directory = dirname(directory)) {
    if (existsSync(join(directory, configName)) || existsSync(join(directory, journalFile)) ||
        existsSync(join(directory, '.git'))) return directory;
    if (directory === dirname(directory)) return resolve(cwd);
  }
}
