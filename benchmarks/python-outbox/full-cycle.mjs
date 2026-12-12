import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pilot = resolve(here, '../door-handoff/pilot.mjs');
const [name, openspec, python] = process.argv.slice(2);
if (!/^[a-z0-9-]+$/.test(name ?? '') || !openspec || !python) {
  throw new Error('Use full-cycle.mjs <suite-name> <OpenSpec entry point> <Python executable>.');
}

function run(cwd, ...args) {
  const result = spawnSync(process.execPath, [pilot, ...args], { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
  return result.stdout.trim();
}

const suite = join(here, 'runs', name);
const originalRule = 'Enqueue SHALL create or replace a pending delivery by job ID. The worker SHALL attempt pending due deliveries in order. Success SHALL mark the delivery sent. A transient or permanent delivery failure SHALL mark it dead after its first attempt.';
const revision = run(here, 'prepare', name, resolve(openspec), resolve(python)).split('\n').at(-1);
for (const flow of ['isw', 'openspec']) {
  const root = join(suite, flow);
  const rules = flow === 'isw' ? 'docs/outbox.md' : 'openspec/specs/delivery-outbox/spec.md';
  const path = join(root, rules);
  if (flow === 'isw') {
    const text = readFileSync(path, 'utf8');
    writeFileSync(path, text.replace('This project queues payloads for a synchronous delivery worker.', originalRule));
    run(root, 'workflow', 'check');
  } else {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `# Delivery outbox specification

## Purpose

Define how the outbox persists jobs and delivers their payloads to a sender.

## Requirements

### Requirement: Delivery attempts and idempotency

${originalRule}

#### Scenario: Transient failure ends delivery

- **WHEN** a pending delivery raises a transient delivery error
- **THEN** the delivery is marked dead after one attempt
`);
    run(root, 'workflow', 'validate', '--all', '--strict');
  }
  const metadata = join(root, 'pilot.json');
  const meta = JSON.parse(readFileSync(metadata, 'utf8'));
  writeFileSync(metadata, JSON.stringify({ ...meta, fullCycleRules: rules }, null, 2) + '\n');
  for (let pair = 1; pair <= 3; pair++) {
    cpSync(root, join(suite, `${flow}-${pair}`), { recursive: true });
  }
}
console.log(suite);
console.log(revision);
