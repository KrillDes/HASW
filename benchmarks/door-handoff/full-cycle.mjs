import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pilot = join(here, 'pilot.mjs');
const [name, openspec] = process.argv.slice(2);
if (!/^[a-z0-9-]+$/.test(name ?? '') || !openspec) {
  throw new Error('Use full-cycle.mjs <suite-name> <OpenSpec entry point>.');
}

const suite = join(here, 'runs', name);
function run(cwd, ...args) {
  const result = spawnSync(process.execPath, [pilot, ...args], { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
  return result.stdout.trim();
}

const originalRule = 'A door SHALL request its configured destination once in a tick when the first event in that tick targets the door and reports a press. When the first event does not qualify or the frame is empty, it SHALL request zero transitions.';
const revision = run(here, 'prepare', name, resolve(openspec)).split('\n').at(-1);
for (const flow of ['isw', 'openspec']) {
  const root = join(suite, flow);
  const rules = flow === 'isw' ? 'docs/interaction.md' : 'openspec/specs/door-interaction/spec.md';
  const path = join(root, rules);
  if (flow === 'isw') {
    const text = readFileSync(path, 'utf8');
    writeFileSync(path, text.replace('## Architecture', `${originalRule}\n\n## Architecture`));
    run(root, 'workflow', 'check');
  } else {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `# Door Interaction Specification

## Purpose

Define when the door requests its configured scene transition for pointer input.

## Requirements

### Requirement: Door activation by pointer input

${originalRule}

#### Scenario: Primary pointer presses the door

- **WHEN** the first event reports a press on the door
- **THEN** the door requests its configured destination once

#### Scenario: A later pointer presses the door

- **WHEN** the first event does not qualify and a later event reports a press on the door
- **THEN** the door requests zero transitions
`);
    run(root, 'workflow', 'validate', '--all', '--strict');
  }
  const metaPath = join(root, 'pilot.json');
  const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
  writeFileSync(metaPath, JSON.stringify({ ...meta, fullCycleRules: rules }, null, 2) + '\n');
  for (let pair = 1; pair <= 3; pair++) {
    cpSync(root, join(suite, `${flow}-${pair}`), { recursive: true });
  }
}
console.log(suite);
console.log(revision);
