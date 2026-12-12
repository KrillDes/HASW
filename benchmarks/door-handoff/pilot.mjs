import { spawnSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { appendFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';

const benchmark = dirname(fileURLToPath(import.meta.url));
const isw = resolve(benchmark, '../../dist/cli.js');
const receipt = 'handoff-read.jsonl';
const changeId = 'multi-pointer-door';
const [action, ...args] = process.argv.slice(2);

const env = {
  ...process.env,
  DOTNET_CLI_HOME: join(benchmark, 'runs', 'dotnet-state'),
  DOTNET_CLI_TELEMETRY_OPTOUT: '1',
  DOTNET_NOLOGO: '1',
  OPENSPEC_TELEMETRY: '0',
};
function run(bin, args, cwd, options = {}) {
  const result = spawnSync(bin, args, { cwd, encoding: 'utf8', env, ...options });
  if (result.error) throw result.error;
  return result;
}

function checked(bin, args, cwd) {
  const result = run(bin, args, cwd);
  if (result.status !== 0) throw new Error(`${bin} ${args.join(' ')}\n${result.stdout}${result.stderr}`);
  return result.stdout;
}

function prepare(name, openspec, python) {
  if (!/^[a-z0-9-]+$/.test(name ?? '') || !openspec) throw new Error('Use prepare <run-name> <OpenSpec entry point>.');
  const openspecBin = resolve(openspec);
  const fixture = python ? resolve(benchmark, '../python-outbox') : benchmark;
  const parent = join(fixture, 'runs');
  const trial = join(parent, name);
  mkdirSync(parent, { recursive: true });
  mkdirSync(trial);
  const base = join(trial, 'base');
  cpSync(join(fixture, 'fixture'), base, { recursive: true });
  checked('git', ['init', '--quiet', '--initial-branch=main'], base);
  checked('git', ['-c', 'core.autocrlf=false', 'add', '.'], base);
  checked('git', [
    '-c', 'user.name=ISW Pilot', '-c', 'user.email=pilot@example.com',
    '-c', 'commit.gpgSign=false', 'commit', '--quiet', '-m', 'Initial benchmark fixture',
  ], base);

  for (const framework of ['isw', 'openspec']) {
    const root = join(trial, framework);
    cpSync(base, root, { recursive: true });
    const pythonBin = python ? resolve(python) : undefined;
    writeFileSync(join(root, 'pilot.json'), JSON.stringify({ framework, openspecBin, pythonBin }, null, 2) + '\n');
    writeFileSync(join(root, '.gitignore'), 'bin/\nobj/\n.isw.lock\nhandoff-read.jsonl\n');
    if (framework === 'isw') {
      const routes = python ? {
        'delivery-outbox': {
          title: 'Durable delivery and retry policy',
          rules: 'docs/outbox.md#delivery-policy',
          architecture: 'docs/outbox.md#architecture',
          entry: 'outbox/worker.py',
          check: 'acceptance.py',
          command: 'python -B acceptance.py',
        },
      } : {
        'door-interaction': {
          title: 'Door and multiple input devices',
          rules: 'docs/interaction.md#pointer-input',
          architecture: 'docs/interaction.md#architecture',
          entry: 'src/DoorInteraction.cs',
          check: 'Acceptance.cs',
          command: 'dotnet run --project DoorPilot.csproj',
        },
      };
      mkdirSync(join(root, '.hasw'));
      writeFileSync(join(root, '.hasw/config.yaml'), stringify({ version: 1, routes }));
      checked(process.execPath, [isw, 'init'], root);
    } else {
      checked(process.execPath, [openspecBin, 'init', '--tools', 'none', '--scope', 'project'], root);
    }
  }
  console.log(trial);
  console.log(checked('git', ['rev-parse', 'HEAD'], base).trim());
}

function measured(root, kind, files, started, output) {
  const event = { kind, files, started, finished: Date.now(), bytes: Buffer.byteLength(output) };
  appendFileSync(join(root, receipt), JSON.stringify(event) + '\n');
  process.stdout.write(output);
}

function within(root, path) {
  const target = resolve(root, path);
  const fromRoot = relative(root, target);
  if (isAbsolute(fromRoot) || fromRoot === '..' || fromRoot.startsWith(`..${sep}`)) {
    throw new Error(`Read path leaves the pilot checkout: ${path}`);
  }
  return target;
}

function main() {
  if (action === 'prepare') return prepare(...args);
  const root = process.cwd();
  const meta = JSON.parse(readFileSync(join(root, 'pilot.json'), 'utf8'));
  const started = Date.now();
  switch (action) {
    case 'workflow': {
      const cli = meta.framework === 'isw' ? isw : meta.openspecBin;
      const rulesPath = meta.fullCycleRules && args[0] === 'archive' ? within(root, meta.fullCycleRules) : undefined;
      const rulesBefore = rulesPath ? hash('sha256', readFileSync(rulesPath), 'hex') : undefined;
      const result = run(process.execPath, [cli, ...args], root, { stdio: 'inherit' });
      if (meta.fullCycleRules) {
        const rulesAfter = rulesPath ? hash('sha256', readFileSync(rulesPath), 'hex') : undefined;
        appendFileSync(join(root, receipt), JSON.stringify({
          kind: 'workflow', started, finished: Date.now(), args, status: result.status, rulesBefore, rulesAfter,
        }) + '\n');
      }
      process.exitCode = result.status ?? 1;
      return;
    }
    case 'cycle-start':
    case 'cycle-end':
      if (!meta.fullCycleRules || args.length) throw new Error('Use the cycle timer in a full-cycle checkout.');
      appendFileSync(join(root, receipt), JSON.stringify({ kind: action, started }) + '\n');
      return;
    case 'context': {
      const [id, mode] = args;
      const validMode = args.length === 1 || (args.length === 2 && meta.framework === 'isw' && mode === '--resume');
      if (id !== changeId || !validMode) throw new Error('Provide the pilot change ID, optionally with --resume for ISW.');
      const contextArgs = mode === undefined && meta.contextMode === 'resume' ? [id, '--resume'] : args;
      const cmd = meta.framework === 'isw'
        ? [isw, 'context', ...contextArgs]
        : [meta.openspecBin, 'instructions', 'apply', '--change', id, '--json'];
      return measured(root, 'context', [], started, checked(process.execPath, cmd, root));
    }
    case 'read': {
      if (args.length === 0) throw new Error('Provide paths to read.');
      const output = args.map((path) => `--- ${path}\n${readFileSync(within(root, path), 'utf8')}`).join('\n');
      return measured(root, 'read', args, started, output);
    }
    case 'ready':
      if (args.length === 0) throw new Error('Record the first concrete next action.');
      appendFileSync(join(root, receipt), JSON.stringify({ kind: 'ready', started, next: args.join(' ') }) + '\n');
      return;
    case 'test': {
      const result = meta.pythonBin
        ? run(meta.pythonBin, ['-B', 'acceptance.py'], root)
        : run('dotnet', ['run', '--disable-build-servers', '--project', 'DoorPilot.csproj'], root);
      const [passed, total] = result.stdout.match(/(\d+)\/(\d+) acceptance scenarios passed/)?.slice(1).map(Number) ?? [];
      appendFileSync(join(root, receipt), JSON.stringify({
        kind: 'test', started, finished: Date.now(), status: result.status, passed, total,
      }) + '\n');
      process.stdout.write(result.stdout);
      process.stderr.write(result.stderr);
      process.exitCode = result.status ?? 1;
      return;
    }
    default:
      throw new Error('Use prepare, workflow, context, read, ready, test, cycle-start, or cycle-end.');
  }
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
