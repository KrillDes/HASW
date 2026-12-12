import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';

const [entry, count = '5', archiveSize = '120'] = process.argv.slice(2);
const repetitions = Number(count);
const archivedTasks = Number(archiveSize);
if (!entry || !Number.isInteger(repetitions) || repetitions < 1 || !Number.isInteger(archivedTasks) || archivedTasks < 1) {
  throw new Error('Usage: node cli-comparison.mjs <OpenSpec entry point> [repetitions] [archived tasks]');
}

const here = dirname(fileURLToPath(import.meta.url));
const runs = join(here, 'runs');
mkdirSync(runs, { recursive: true });
const output = mkdtempSync(join(runs, 'cli-comparison-'));
const hasw = resolve(here, '../../dist/cli.js');
const openspec = resolve(entry);
const env = { ...process.env, CI: '1', OPENSPEC_TELEMETRY: '0', OPENSPEC_NO_UPDATE_CHECK: '1' };
const id = 'retry-delivery';
const change = `openspec/changes/${id}`;
const specPath = { hasw: 'docs/specs/delivery/spec.md', openspec: 'openspec/specs/delivery/spec.md' };
const requirement = '### Requirement: Retry delivery\n\n';
const originalRule = 'The worker SHALL retry a transient failure once.';
const revisedRule = 'The worker SHALL retry a transient failure at most twice.';
const transient = '#### Scenario: Transient response\n\n- **WHEN** delivery returns 503\n- **THEN** the worker schedules another attempt';
const permanent = '#### Scenario: Permanent response\n\n- **WHEN** delivery returns 400\n- **THEN** the worker stops retrying';
const limit = '#### Scenario: Retry budget exhausted\n\n- **WHEN** two retries have failed\n- **THEN** the worker stops retrying';
const baseline = '# Delivery\n\n## Purpose\n\nDescribe how the delivery worker handles errors returned by downstream services.\n\n## Requirements\n\n';
const before = baseline + requirement + [originalRule, transient, permanent].join('\n\n') + '\n';
const replacement = [revisedRule, transient, permanent, limit].join('\n\n');
const omitted = [revisedRule, transient, limit].join('\n\n');
const evidence = 'The targeted suite passed all three scenarios.';
const next = 'Review the delivery contract and archive the change.';

function write(root, path, data) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}

function read(root, path) {
  return readFileSync(join(root, path), 'utf8');
}

function run(cli, root, args) {
  const start = performance.now();
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, env, encoding: 'utf8', timeout: 30_000 });
  assert.ifError(result.error);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, ms: performance.now() - start };
}

function ok(cli, root, ...args) {
  const result = run(cli, root, args);
  assert.equal(result.status, 0, `${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
  return result;
}

function openArtifacts(root, base, rules) {
  write(root, `${base}/proposal.md`, '# Increase transient retries\n\n## Why\n\nHandle a short downstream outage.\n\n## What Changes\n\nIncrease the retry limit.\n\n## Capabilities\n\n### New Capabilities\n\n### Modified Capabilities\n\n- `delivery`\n\n## Impact\n\nThe delivery worker (`src/worker.ts`) and its tests (`test/worker.test.ts`).\n');
  write(root, `${base}/design.md`, '# Design\n\nKeep the transient and permanent branches separate in the worker.\n');
  write(root, `${base}/tasks.md`, `# Tasks\n\n## Verification\n\n${evidence}\n\n## 1. Delivery\n\n- [x] 1.1 Verify transient retries.\n- [x] 1.2 Verify permanent failures and the retry limit.\n\n## Next\n\n${next}\n`);
  write(root, `${base}/specs/delivery/spec.md`, `## MODIFIED Requirements\n\n${requirement}${rules}\n`);
}

function stageHasw(root, rules) {
  ok(hasw, root, 'update', id, '--section', 'rules', '--target', `${specPath.hasw}#requirement-retry-delivery`, '--text', rules);
}

function seed(root, tool, history) {
  const cli = tool === 'hasw' ? hasw : openspec;
  write(root, 'src/worker.ts', 'export const shouldRetry = (status: number, retries: number) => status === 503 && retries < 2;\n');
  write(root, 'test/worker.test.ts', `import assert from 'node:assert/strict';
import { shouldRetry } from '../src/worker.ts';

assert.equal(shouldRetry(503, 1), true);
assert.equal(shouldRetry(400, 0), false);
assert.equal(shouldRetry(503, 2), false);
`);
  assert.equal(spawnSync(process.execPath, ['test/worker.test.ts'], { cwd: root, env }).status, 0);
  write(root, specPath[tool], before);
  if (tool === 'hasw') {
    write(root, '.hasw/config.yaml', stringify({ version: 1, routes: { delivery: {
      title: 'Delivery', rules: `${specPath.hasw}#requirement-retry-delivery`, entry: 'src/worker.ts', check: 'test/worker.test.ts',
    } } }));
    ok(cli, root, 'init');
    if (history) {
      ok(cli, root, 'new', 'historic-000');
      ok(cli, root, 'update', 'historic-000', '--section', 'acceptance', '--text=- [x] Verified.');
      ok(cli, root, 'archive', 'historic-000', '--date', '2026-12-01');
      const archive = 'docs/changes/archive';
      const sample = read(root, `${archive}/2026-12-01-historic-000.md`);
      for (let item = 1; item < history; item++) {
        const key = String(item).padStart(3, '0');
        write(root, `${archive}/2026-12-01-historic-${key}.md`, sample.replaceAll('historic-000', `historic-${key}`));
      }
      ok(cli, root, 'index');
    }
  } else {
    ok(cli, root, 'init', '--tools', 'none', '--scope', 'project');
    for (let item = 0; item < history; item++) {
      const base = `openspec/changes/archive/2026-12-01-historic-${String(item).padStart(3, '0')}`;
      openArtifacts(root, base, replacement);
    }
  }
}

function archived(root, tool) {
  const archive = tool === 'hasw' ? 'docs/changes/archive' : 'openspec/changes/archive';
  return readdirSync(join(root, archive)).some((name) => name.replace(/\.md$/, '').endsWith(`-${id}`));
}

function cycle(root, tool) {
  const cli = tool === 'hasw' ? hasw : openspec;
  const native = tool === 'hasw';
  const created = native ? ok(cli, root, 'new', id, '--route', 'delivery') : ok(cli, root, 'new', 'change', id);
  if (native) {
    const card = created.stdout.trim();
    const header = read(root, card).split('## Continuation')[0];
    write(root, card, `${header}## Continuation\n\n${next}\n\n## Goal and scope\n\nHandle a short downstream outage.\n\n` +
      '## Acceptance criteria\n\n- [x] Verify transient retries.\n- [x] Verify permanent failures and the retry limit.\n\n' +
      `## Checks\n\n${evidence}\n`);
    stageHasw(root, replacement);
  } else {
    openArtifacts(root, change, replacement);
  }

  const handoff = native ? ok(cli, root, 'context', id, '--resume', '--json') :
    ok(cli, root, 'instructions', 'apply', '--change', id, '--json');
  const handoffData = JSON.parse(handoff.stdout);
  const handoffDocs = native ? [] : Object.values(handoffData.contextFiles).flat().filter((path) => typeof path === 'string');
  const docs = handoffDocs.map((path) => readFileSync(resolve(root, path), 'utf8')).join('');
  assert.match(handoff.stdout + docs, /targeted suite passed all three scenarios/);
  const validation = native ? ok(cli, root, 'check', id, '--json') : ok(cli, root, 'validate', id, '--strict', '--json');
  const archive = native ? ok(cli, root, 'archive', id, '--json') : ok(cli, root, 'archive', id, '--yes', '--json');
  assert.ok(archived(root, tool));
  const text = read(root, specPath[tool]);
  assert.equal(text.trimEnd(), (baseline + requirement + replacement).trimEnd());
  return { newMs: created.ms, resumeMs: handoff.ms, checkMs: validation.ms, archiveMs: archive.ms,
    totalMs: created.ms + handoff.ms + validation.ms + archive.ms, jsonBytes: Buffer.byteLength(handoff.stdout),
    listedDocs: handoffDocs.length, bytesWithListedDocs: Buffer.byteLength(handoff.stdout + docs), contract: text };
}

function omission(root, tool) {
  const native = tool === 'hasw';
  const cli = native ? hasw : openspec;
  if (native) {
    ok(cli, root, 'new', id, '--route', 'delivery');
    ok(cli, root, 'update', id, '--section', 'acceptance', '--text=- [x] Checked.');
    stageHasw(root, omitted);
  } else {
    ok(cli, root, 'new', 'change', id);
    openArtifacts(root, change, omitted);
  }
  const validation = run(cli, root, native ? ['check', id, '--json'] : ['validate', id, '--strict', '--json']);
  const archive = run(cli, root, native ? ['archive', id, '--json'] : ['archive', id, '--yes', '--json']);
  const text = read(root, specPath[tool]);
  assert.equal(archive.status === 0, archived(root, tool));
  return { checkStatus: validation.status, archiveStatus: archive.status, scenarioSurvives: text.includes(permanent),
    specUnchanged: text === before, archiveMessage: (archive.stdout + archive.stderr).trim() };
}

function medians(samples) {
  const median = (numbers) => {
    const sorted = numbers.toSorted((a, b) => a - b);
    return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
  };
  return Object.fromEntries(Object.keys(samples[0]).filter((key) => key !== 'contract').map((key) =>
    [key, Number(median(samples.map((sample) => sample[key])).toFixed(1))]));
}

const versions = { node: process.version, hasw: ok(hasw, here, '--version').stdout.trim(),
  openspec: ok(openspec, here, '--version').stdout.trim() };
const suites = [];
for (const history of [0, archivedTasks]) {
  const tools = ['hasw', 'openspec'];
  const seeds = Object.fromEntries(tools.map((tool) => [tool, join(output, `${tool}-seed-${history}`)]));
  const samples = { hasw: [], openspec: [] };
  for (const tool of tools) seed(seeds[tool], tool, history);
  for (let run = 0; run < repetitions; run++) {
    for (const tool of (run % 2 ? tools.toReversed() : tools)) {
      const root = join(output, `${tool}-${history}-${run + 1}`);
      cpSync(seeds[tool], root, { recursive: true });
      if (tool === 'hasw' && history) ok(hasw, root, 'index');
      samples[tool].push(cycle(root, tool));
    }
    assert.equal(samples.hasw[run].contract.trimEnd(), samples.openspec[run].contract.trimEnd());
  }
  const faults = Object.fromEntries(tools.map((tool) => {
    const root = join(output, `${tool}-${history}-omission`);
    cpSync(seeds[tool], root, { recursive: true });
    return [tool, omission(root, tool)];
  }));
  suites.push({ history, medians: Object.fromEntries(tools.map((tool) => [tool, medians(samples[tool])])), faults,
    samples: Object.fromEntries(tools.map((tool) => [tool, samples[tool].map(({ contract, ...sample }) => sample)])) });
}

const report = { versions, repetitions, suites };
const path = join(output, 'report.json');
writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
console.log(path);
console.log(JSON.stringify({ versions, repetitions, suites: suites.map(({ samples, ...suite }) => suite) }, null, 2));
