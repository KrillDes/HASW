import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pilot = join(here, 'pilot.mjs');
const change = 'multi-pointer-door';
const next = 'In src/DoorInteraction.cs, replace the first-pointer guard in DoorInteraction.Tick. Match the door target and the press on the same pointer event, and request the configured destination at most once per tick.';
const baseline = 'The baseline acceptance run exited 1 with 5/6 scenarios passing. The secondary-pointer press expected one load of next-level and got zero.';
const pending = 'Implement the guard, rerun all six acceptance scenarios, record the result, and archive the change.';
const criteria = [
  'A press on the door by any pointer requests the configured destination once.',
  'Simultaneous presses on the same door request one transition per tick.',
  'Hover, presses elsewhere, split target and press across devices, and an empty frame do not request a transition.',
];
const [name, openspec] = process.argv.slice(2);
if (!/^[a-z0-9-]+$/.test(name ?? '') || !openspec) {
  throw new Error('Use compare.mjs <suite-name> <OpenSpec entry point>.');
}

const trial = join(here, 'runs', name);
function run(cwd, ...args) {
  const result = spawnSync(process.execPath, [pilot, ...args], { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
  return result.stdout.trim();
}

function write(root, path, text) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

run(here, 'prepare', name, resolve(openspec));
for (const flow of ['isw', 'openspec']) {
  const root = join(trial, flow);
  const checklist = criteria.map((item) => `- [ ] ${item}`).join('\n');
  if (flow === 'isw') {
    const metadata = JSON.parse(readFileSync(join(root, 'pilot.json'), 'utf8'));
    write(root, 'pilot.json', JSON.stringify({ ...metadata, contextMode: 'resume' }) + '\n');
    const card = run(root, 'workflow', 'new', change, '--detailed', '--route', 'door-interaction', '--title', 'Handle multiple door pointers');
    const header = readFileSync(join(root, card), 'utf8').split('## Continuation')[0];
    write(root, card, `${header}## Continuation

- Next: ${next}
- Last verified: ${baseline}
- Pending: ${pending}

## Goal and scope

Fix pointer selection in the [door interaction](../../src/DoorInteraction.cs) with the existing scene loader.

## Requirements

${criteria.map((item) => `- ${item}`).join('\n')}

## Design

Keep scene selection in Tick. Inspect qualifying events with one search and keep a single load inside the guard.

## Implementation plan

Correct the guard, run the existing acceptance scenarios, and record verification.

## Acceptance criteria

${checklist}

## Checks

- ${baseline}
`);
    run(root, 'workflow', 'check');
  } else {
    run(root, 'workflow', 'new', 'change', change);
    const dir = `openspec/changes/${change}`;
    write(root, `${dir}/proposal.md`, `# Proposal

## Why

The door ignores a qualifying press if its pointer appears after another device in the same frame.

## What Changes

${criteria.map((item) => `- ${item}`).join('\n')}

## Capabilities

### New Capabilities

- \`door-interaction\` controls when pointer input requests a scene transition.

### Modified Capabilities

## Impact

The behavior lives in src/DoorInteraction.cs. Project rules and architecture are in docs/interaction.md, with the targeted runner in Acceptance.cs.
`);
    write(root, `${dir}/design.md`, `# Design

## Context

Pointer frames supply a target and a press state per event. The current guard uses the first pointer only.

## Decisions

Keep scene selection in Tick. Inspect qualifying events with one search and keep a single load inside the guard.
`);
    write(root, `${dir}/specs/door-interaction/spec.md`, `# Door interaction

## Purpose

Specify when a frame of pointer input can request the configured scene transition for a door.

## ADDED Requirements

### Requirement: Door activation by any pointer

During a tick, the door SHALL request its configured destination once if at least one pointer event targets the door and reports a press. Otherwise, it SHALL make zero requests.

#### Scenario: Later pointer presses the door

- **WHEN** a non-qualifying event is followed by a pointer press on the door
- **THEN** the door requests the configured destination once

#### Scenario: Multiple presses

- **WHEN** multiple pointers press the door in one tick
- **THEN** the door requests one transition

#### Scenario: No qualifying event

- **WHEN** all events hover, press elsewhere, or the frame is empty
- **THEN** the door makes zero requests
`);
    write(root, `${dir}/tasks.md`, `# Tasks

## Last verified

${baseline}

## 1. Implementation and verification

- [ ] 1.1 ${next}
- [ ] 1.2 ${pending}

## Acceptance criteria

${criteria.map((item) => `- ${item}`).join('\n')}
`);
    run(root, 'workflow', 'validate', change, '--strict');
  }
}
for (let pair = 1; pair <= 3; pair++) {
  for (const flow of ['isw', 'openspec']) {
    cpSync(join(trial, flow), join(trial, `${flow}-${pair}`), { recursive: true });
  }
}
console.log(trial);
