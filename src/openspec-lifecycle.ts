import { existsSync } from 'node:fs';
import { today, validDate, type SectionKey } from './cards.js';
import { fileDiff } from './diff.js';
import { type Files, type Repository } from './files.js';
import { markdownBody } from './markdown.js';
import { mergeOpenSpecDelta } from './openspec-delta.js';
import { openSpecArchive, openSpecArtifacts, openSpecChange, openSpecDeltaPaths, openSpecTasks, type OpenSpecChange } from './openspec.js';

function valueLines(text: string, key: string) {
  const input = text.replace(/^\uFEFF/, '');
  return [...input.matchAll(new RegExp(`^${key}:[ \\t]*(.*)$`, 'gm'))];
}

function scalar(text: string, key: string, path: string) {
  const matches = valueLines(text, key);
  if (!matches.length) return undefined;
  const value = matches[0][1].trim().match(/^(?:"([^"\n]*)"|'([^'\n]*)'|([\w.-]+))(?:\s+#.*)?$/);
  if (matches.length !== 1 || !value) throw new Error(`${path}: expected one scalar ${key} setting.`);
  return value[1] ?? value[2] ?? value[3];
}

function settings(repo: Repository, path: string) {
  const metadataPath = `${path}/.openspec.yaml`;
  const metadata = repo.read(metadataPath) ?? '';
  const projectPath = 'openspec/config.yaml';
  const project = repo.read(projectPath) ?? '';
  for (const [file, text] of [[metadataPath, metadata], [projectPath, project]]) {
    const first = text.split(/\r?\n/).map((line) => line.trim()).find((line) => line && !line.startsWith('#') && line !== '---');
    if ((first && (first.startsWith('{') || first.startsWith('['))) || /^<<\s*:/m.test(text)) {
      throw new Error(`${file}: use top-level scalar OpenSpec settings for the local workflow.`);
    }
  }
  const schema = scalar(metadata, 'schema', metadataPath) ?? scalar(project, 'schema', projectPath) ?? 'spec-driven';
  if (schema !== 'spec-driven') throw new Error(`${metadataPath}: schema "${schema}" requires a custom OpenSpec workflow.`);
  const flag = (key: string) => {
    const matches = valueLines(metadata, key);
    if (!matches.length) return false;
    const match = /^(true|false)(?:\s+#.*)?$/i.exec(matches[0][1].trim());
    if (!match || matches.length !== 1) throw new Error(`${metadataPath}: ${key} must be true or false.`);
    return match[1].toLowerCase() === 'true';
  };
  const skip = flag('skip_specs');
  const retire = flag('retire_capabilities');
  if (skip && retire) throw new Error(`${metadataPath}: skip_specs and retire_capabilities cannot both be true.`);
  return { skip, retire };
}

function plan(repo: Repository, change: OpenSpecChange) {
  const { path, archived } = change;
  const taskPath = `${path}/tasks.md`;
  const tasks = openSpecTasks(repo.read(taskPath));
  if (!tasks.length) throw new Error(`${taskPath}: provide an implementation checklist.`);
  const blockers = tasks.filter(({ checked }) => !checked).map(({ label, line }) =>
    `${taskPath}:${line}: unchecked task${label ? `: ${label}` : ''}.`);
  if (archived && blockers.length) throw new Error(blockers.join('\n'));
  const before: Files = new Map();
  const after: Files = new Map();
  if (!archived) {
    const { skip, retire } = settings(repo, path);
    const deltas = openSpecDeltaPaths(repo, path);
    if (skip && deltas.length) throw new Error(`${path}: remove the spec deltas or clear skip_specs.`);
    if (!skip && !deltas.length) throw new Error(`${path}: no spec deltas. For a change without spec edits set skip_specs: true in .openspec.yaml.`);
    for (const { specPath, deltaPath } of deltas) {
      const original = repo.read(specPath);
      const update = mergeOpenSpecDelta(original, repo.read(deltaPath)!, specPath, deltaPath, retire);
      if (original !== undefined) before.set(specPath, original);
      if (update !== undefined) after.set(specPath, update);
    }
  }
  return { blockers, before, after };
}

export function checkOpenSpec(repo: Repository, id?: string, json = false) {
  return repo.readLocked(() => {
    const ids = id === undefined ? repo.entries('openspec/changes').filter((entry) => entry.isDirectory() && entry.name !== 'archive')
      .map(({ name }) => name).sort() : [id];
    const results = ids.map((id) => {
      try {
        const change = openSpecChange(repo, id);
        if (!change) throw new Error(`OpenSpec change "${id}" was not found.`);
        const { blockers } = plan(repo, change);
        return { id, valid: true, ready: !change.archived && blockers.length === 0, archived: change.archived, blockers, errors: [] };
      } catch (error) {
        return { id, valid: false, ready: false, blockers: [], errors: (error instanceof Error ? error.message : String(error)).split('\n') };
      }
    });
    const errors = results.flatMap((item) => item.errors);
    if (json) return { ok: errors.length === 0, source: 'openspec', checkedChanges: results.length, results, errors };
    if (errors.length) throw new Error(errors.join('\n'));
    return [`Checked ${results.length} OpenSpec change(s).`, ...results.flatMap(({ blockers }) => blockers)].join('\n');
  });
}

export function archiveOpenSpec(repo: Repository, id: string, date = today(), preview = false, json = false) {
  if (!validDate(date)) throw new Error('Use a valid archive date (YYYY-MM-DD).');
  const archive = () => {
    const change = openSpecChange(repo, id);
    if (!change) throw new Error(`OpenSpec change "${id}" was not found.`);
    const result = { ok: true, source: 'openspec', id };
    if (change.archived) return json ? { ...result, status: 'archived', destination: change.path, alreadyArchived: true } :
      `Already archived: ${change.path}`;
    const destination = `${openSpecArchive}/${date}-${id}`;
    if (existsSync(repo.path(destination))) throw new Error(`${destination} already exists.`);
    const { before, after, blockers } = plan(repo, change);
    const affected = [...new Set([...before.keys(), ...after.keys()])].filter((path) => before.get(path) !== after.get(path));
    if (preview) {
      const specChanges = affected.map((path) => ({ path,
        operation: !before.has(path) ? 'added' : !after.has(path) ? 'removed' : 'modified',
        diff: fileDiff(path, before.get(path) ?? '', after.get(path) ?? ''),
      }));
      return json ? { ...result, status: 'preview', ready: blockers.length === 0, destination, blockers, specChanges } :
        [`Archive preview: ${destination}`, ...blockers,
          ...specChanges.map(({ diff }) => diff), ...(!specChanges.length ? ['No staged specification changes.'] : [])].join('\n\n');
    }
    if (blockers.length) throw new Error(blockers.join('\n'));
    repo.apply(before, after, { from: change.path, to: destination });
    return json ? { ...result, status: 'archived', destination, alreadyArchived: false, updatedSpecs: affected } :
      [`Archived: ${destination}`, ...affected.map((path) => `${after.has(path) ? 'Updated' : 'Retired'} spec: ${path}`)].join('\n');
  };
  return preview ? repo.readLocked(archive) : repo.archiveLocked(archive);
}

export function updateOpenSpec(repo: Repository, id: string, section: SectionKey, input: string, append?: boolean) {
  return repo.archiveLocked(() => {
    const change = openSpecChange(repo, id);
    if (!change) throw new Error(`OpenSpec change "${id}" was not found.`);
    if (change.archived) throw new Error(`${change.path}: archived OpenSpec tasks are read-only.`);
    settings(repo, change.path);
    const artifact = section === 'continuation' ? 'continuation.md' : openSpecArtifacts[section];
    if (!artifact) throw new Error(`${change.path}: edit OpenSpec spec deltas directly in the specs folder of the change.`);
    const path = `${change.path}/${artifact}`;
    const previous = repo.read(path);
    const body = markdownBody(input);
    if (!body.trim()) throw new Error('Provide Markdown for the selected OpenSpec artifact.');
    const eol = previous?.includes('\r\n') ? '\r\n' : '\n';
    const current = previous === undefined ? '' : markdownBody(previous);
    const next = (append && current && !current.endsWith(`\n\n${body}`) && current !== body ? `${current}\n\n${body}` :
      append && current ? current : body).replace(/\n/g, eol) + eol;
    return repo.apply(previous === undefined ? new Map() : new Map([[path, previous]]), new Map([[path, next]])) ?
      `Updated ${path}` : `Up to date: ${path}`;
  });
}
