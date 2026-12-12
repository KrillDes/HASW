import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const active = 'docs/changes/targeted-fix.md';
const closed = 'docs/changes/archive/2026-12-09-targeted-fix.md';

function project(t, example) {
  const parent = resolve(tmpdir());
  const root = mkdtempSync(join(parent, 'isw-test-'));
  t.after(() => {
    assert.equal(dirname(root), parent);
    rmSync(root, { recursive: true, force: true });
  });
  if (example) cpSync(new URL(`../examples/${example}/`, import.meta.url), root, { recursive: true });
  const read = (path) => readFileSync(join(root, path), 'utf8');
  const write = (path, value) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), value);
  };
  const run = (...args) => {
    const child = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
    if (child.error) throw child.error;
    return child;
  };
  const ok = (...args) => {
    const { status, stdout, stderr } = run(...args);
    assert.equal(status, 0, stderr);
    assert.equal(stderr, '');
    return stdout.trim();
  };
  const fail = (pattern, ...args) => {
    const { status, stderr } = run(...args);
    assert.equal(status, 1);
    assert.match(stderr, pattern);
  };
  const snapshot = () => Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((item) => item.isFile()).map((item) => {
      const path = join(item.parentPath, item.name);
      return [path, readFileSync(path, 'utf8')];
    }));
  return { root, read, write, run, ok, fail, snapshot };
}

for (const [example, routeId, rules] of [
  ['android', 'basket-total', 'docs/basket.md#money'],
  ['angular', 'filter-field', 'docs/catalog.md#filter-events'],
]) {
  test(`${example} completes the CLI workflow`, (t) => {
    const { root, read, write, ok, fail, snapshot } = project(t, example);
    const projectGuide = '# Existing project guide\n';
    write('AGENTS.md', projectGuide);
    const beforeInit = snapshot();
    ok('init');
    for (const [path, content] of Object.entries(beforeInit)) {
      if (path !== join(root, 'AGENTS.md')) assert.equal(snapshot()[path], content);
    }
    assert.ok(read('AGENTS.md').startsWith(projectGuide));
    assert.match(read('AGENTS.md'), /<!-- hasw:begin -->[\s\S]*hasw guide[\s\S]*<!-- hasw:end -->/);
    const afterInit = snapshot();
    ok('init');
    assert.deepEqual(snapshot(), afterInit);

    assert.match(ok('route'), new RegExp(routeId));
    assert.ok(ok('route', routeId).includes(rules));
    assert.match(ok('route', routeId), /^Architecture: docs\/.+#architecture$/m);
    assert.equal(ok('new', 'targeted-fix', '--title', 'Targeted fix | [v1]'), active);
    const [rulesPath, anchor] = rules.split('#');
    write(active, read(active)
      .replace('Record the next action, last verified result, and any blocker.',
        'Next: review acceptance. Last check: focused test passed. Blocker: none.')
      .replace('Describe the change and link to the relevant rules, code, and check.',
        `[Rules](../${rulesPath.split('/').at(-1)}#${anchor}) and [this card](targeted-fix.md#checks).\n\n` +
        '`[inline example](missing.md)`\n\n```md\n[example](missing.md)\n- [ ] example\n```'));
    write(rulesPath, read(rulesPath) + '\n[Change][change]\n\n[change]: changes/targeted-fix.md#checks\n');
    write('README.md', '# Example\n\n[Handoff](docs/changes/targeted-fix.md#continuation "Card")\n');
    const context = ok('context', 'targeted-fix');
    assert.match(context, /targeted-fix \| In progress \| \d{4}-\d{2}-\d{2}/);
    assert.match(context, /Next: review acceptance\. Last check: focused test passed\. Blocker: none\.$/);
    assert.doesNotMatch(context, /Goal and scope|Acceptance criteria|Rules/);
    assert.match(ok('check'), /Checked 1 change/);

    const pending = snapshot();
    fail(/unchecked items/, 'archive', 'targeted-fix');
    assert.deepEqual(snapshot(), pending);
    write(active, read(active).replace('- [ ] Record', '- [x] Record'));
    assert.equal(ok('archive', 'targeted-fix', '--date', '2026-12-09'), `Archived: ${closed}`);
    assert.ok(read(closed).includes(`../../${rulesPath.split('/').at(-1)}#${anchor}`));
    assert.ok(read(closed).includes('2026-12-09-targeted-fix.md#checks'));
    assert.ok(read(rulesPath).includes('[change]: changes/archive/2026-12-09-targeted-fix.md#checks'));
    assert.ok(read('README.md').includes(`(${closed}#continuation "Card")`));
    assert.match(ok('context', 'targeted-fix'), /^targeted-fix \| Completed \| 2026-12-09/);
    assert.ok(!read('docs/changes/INDEX.md').includes('targeted-fix'));
    assert.ok(read('docs/changes/archive/INDEX.md').includes('Targeted fix &#124; &#91;v1&#93;'));
    assert.match(ok('check'), /Checked 1 change/);
    const archived = snapshot();
    ok('index');
    ok('archive', 'targeted-fix', '--date', '2026-12-10');
    fail(/already exists/, 'new', 'targeted-fix');
    assert.deepEqual(snapshot(), archived);
  });
}

test('HSpec is indexed on demand and both layers can be checked and archived together', (t) => {
  const { root, ok, fail, read, write, snapshot } = project(t);
  const spec = 'docs/specs/basket.md';
  const human = 'docs/hspec/basket.md';
  const anchor = (id, heading) => '<a id="' + id + '"></a>\n\n## ' + heading + '\n\n';
  const refs = 'Spec: [Calculation](../specs/basket.md#calculate) · [Errors](../specs/basket.md#errors)';
  write(spec, '# Basket details\n\n' + anchor('calculate', 'Renamed calculation') + '\nUse the displayed price.\n\n' +
    anchor('errors', 'Failures') + '\nRetain the previous amount on errors.\n');
  write(human, '# Basket\n\n' + anchor('basket-total', 'Visible total') + 'Show the basket total.\n\n' + refs +
    '\n\n## Other area\n\nSeparate business context.\n');
  ok('init');
  const config = parseYaml(read('.hasw/config.yaml'));
  assert.equal(config.routes['hspec-basket'].hspec, human);
  config.routes['hspec-basket'].hspec = human + '#basket-total';
  config.routes['spec-basket'].rules = spec + '#calculate';
  write('.hasw/config.yaml', stringifyYaml(config));
  ok('check');
  const section = JSON.parse(ok('hspec', 'hspec-basket', '--json'));
  assert.deepEqual(section.specifications.map((item) => [item.path, item.anchor]), [[spec, 'calculate'], [spec, 'errors']]);
  assert.doesNotMatch(section.body, /Separate business context/);
  ok('new', 'targeted-fix', '--route', 'hspec-basket');
  ok('update', 'targeted-fix', '--section', 'continuation', '--text', 'Review the outcome and validate the calculation.');
  write('deny-hspec.mjs', [
    "import fs from 'node:fs';",
    "import { syncBuiltinESMExports } from 'node:module';",
    'const read = fs.readFileSync;',
    'fs.readFileSync = function (path, ...args) {',
    "  if (String(path).replaceAll('\\\\', '/').endsWith('/docs/hspec/basket.md')) throw new Error('HSpec was read');",
    '  return read.call(this, path, ...args);',
    '};',
    'syncBuiltinESMExports();',
  ].join('\n'));
  const compact = spawnSync(process.execPath, ['--import', './deny-hspec.mjs', cli, 'status', 'targeted-fix', '--json'],
    { cwd: root, encoding: 'utf8' });
  assert.equal(compact.status, 0, compact.stderr);
  const context = JSON.parse(compact.stdout);
  assert.equal(context.route.hspec, human + '#basket-total');
  assert.equal(context.sources.some(({ path }) => path === human), false);

  const beforeHuman = read(human);
  const beforeSpec = read(spec);
  write(human, beforeHuman.replace('#errors', '#nonexistent'));
  fail(/Spec heading not found/, 'check');
  write(human, beforeHuman.replace('## Other area', anchor('basket-total', 'Other area')));
  fail(/Ambiguous section anchor/, 'check');
  write(human, beforeHuman);
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Agreed and verified.');
  ok('update', 'targeted-fix', '--section', 'rules', '--target', spec + '#calculate',
    '--text=Use the visible unit price and respect the selected currency.');
  ok('update', 'targeted-fix', '--section', 'rules', '--target', human + '#basket-total',
    '--text=Show the total in the selected currency.\n\n' + refs);
  const before = snapshot();
  const preview = JSON.parse(ok('archive', 'targeted-fix', '--preview', '--json'));
  assert.deepEqual(preview.specChanges.map(({ path }) => path), [human, spec]);
  assert.deepEqual(snapshot(), before);
  ok('archive', 'targeted-fix');
  assert.match(read(human), /selected currency/);
  assert.match(read(spec), /selected currency/);
  assert.ok(read(spec).includes(anchor('errors', 'Failures')));
  ok('check');

  ok('new', 'technical-only');
  ok('update', 'technical-only', '--section', 'acceptance', '--text=- [x] Verified.');
  ok('update', 'technical-only', '--section', 'rules', '--target', spec + '#errors',
    '--text=Retain the previous amount on errors and record the response code.');
  const unchangedHuman = read(human);
  ok('archive', 'technical-only');
  assert.equal(read(human), unchangedHuman);
  assert.notEqual(read(spec), beforeSpec);
  ok('check');
});

test('agent setup is repeatable and preserves custom command files', (t) => {
  const { ok, read, write, snapshot } = project(t);
  const override = '.opencode/commands/hasw-archive.md';
  write(override, 'Local archive command.\n');
  assert.match(ok('init', '--locale', 'ru', '--tools', 'opencode,codex'), /Kept existing agent file/);
  assert.match(read('.agents/skills/hasw-workflow/SKILL.md'), /^---\nname: hasw-workflow\n/);
  assert.match(read('.opencode/commands/hasw-resume.md'), /\$ARGUMENTS/);
  assert.equal(read(override), 'Local archive command.\n');
  const config = { ...parseYaml(read('.hasw/config.yaml')), guidance: { verify: 'Run the contract tests before closing.' } };
  assert.deepEqual(config.tools, ['opencode', 'codex']);
  write('.hasw/config.yaml', stringifyYaml(config));
  const instructions = JSON.parse(ok('instructions', 'verify', 'fixture', '--json'));
  assert.equal(instructions.guidance, config.guidance.verify);
  assert.match(instructions.instructions.join('\n'), /hasw verify fixture --json/);
  const before = snapshot();
  ok('init');
  assert.deepEqual(snapshot(), before);
});

test('two linked repositories share the card and specs while keeping their own routes', (t) => {
  const { root, ok, read, write, snapshot } = project(t);
  const runIn = (name, ...args) => {
    const child = spawnSync(process.execPath, [cli, ...args], { cwd: join(root, name), encoding: 'utf8' });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr || child.stdout);
    return child.stdout.trim();
  };
  const json = (from, ...args) => JSON.parse(runIn(from, ...args, '--json'));
  write('planning/.hasw/config.yaml', stringifyYaml({ version: 1, routes: {
    contract: { title: 'Orders contract', rules: 'docs/specs/orders.md#order-id', hspec: 'docs/hspec/orders.md#order-lookup' },
  } }));
  write('planning/docs/specs/orders.md', '# Orders\n\n## Order ID\n\nUse a numeric ID.\n');
  write('planning/docs/hspec/orders.md', '# Orders\n\n## Order lookup\n\nAn order has an ID.\n\nSpec: [Order ID](../specs/orders.md#order-id)\n');
  ok('--project', 'planning', 'init');
  for (const [member, extension] of [['frontend', 'ts'], ['backend', 'kt']]) {
    write(`${member}/.hasw/config.yaml`, stringifyYaml({ version: 1, routes: {
      contract: { title: 'Local implementation', entry: `src/order.${extension}`,
        check: `tests/order.${extension}`, command: `test-${member}` },
    } }));
    write(`${member}/src/order.${extension}`, 'Implementation\n');
    write(`${member}/tests/order.${extension}`, 'Test\n');
    runIn(member, 'init', '--store', 'team', '--store-path', '../planning');
    assert.equal(existsSync(join(root, member, 'docs', 'changes')), false);
    assert.equal(json(member, 'stores').linked, 'team');
  }
  const created = json('frontend', 'new', 'order-contract', '--route', 'contract');
  assert.equal(created.root, join(root, 'planning'));
  assert.equal(created.store, 'team');
  write('planning/.isw.lock', '1234\n');
  const competing = spawnSync(process.execPath, [cli, 'archive', 'order-contract', '--preview'],
    { cwd: join(root, 'backend'), encoding: 'utf8' });
  assert.equal(competing.status, 1);
  assert.match(competing.stderr, /\.isw\.lock exists/);
  rmSync(join(root, 'planning', '.isw.lock'));
  for (const [member, extension] of [['frontend', 'ts'], ['backend', 'kt']]) {
    const context = json(member, 'status', 'order-contract');
    assert.equal(context.memberRoot, join(root, member));
    assert.equal(context.route.entry, `src/order.${extension}`);
    assert.equal(context.route.check, `tests/order.${extension}`);
    assert.equal(context.routeRoots.command, join(root, member));
    assert.equal(context.routeRoots.rules, join(root, 'planning'));
    assert.equal(context.sources.find(({ reason }) => reason === 'route-entry').root, join(root, member));
    assert.equal(json(member, 'hspec', 'contract').path, 'docs/hspec/orders.md');
  }
  runIn('frontend', 'update', 'order-contract', '--section', 'checks', '--text', 'Frontend contract tests passed.');
  runIn('backend', 'update', 'order-contract', '--section', 'checks', '--append', '--text', 'Backend contract tests passed.');
  assert.match(json('backend', 'verify', 'order-contract').checks, /Frontend[\s\S]*Backend/);
  write('backend/contract.md', 'Use an opaque order ID.\n');
  runIn('backend', 'update', 'order-contract', '--section', 'rules', '--from', 'contract.md');
  runIn('frontend', 'update', 'order-contract', '--section', 'acceptance', '--text=- [x] Both clients verified.');
  const before = snapshot();
  const preview = json('frontend', 'archive', 'order-contract', '--preview');
  assert.equal(preview.ready, true);
  assert.match(preview.specChanges[0].diff, /\+Use an opaque order ID\./);
  assert.deepEqual(snapshot(), before);
  json('backend', 'archive', 'order-contract', '--date', '2026-12-12');
  assert.equal(json('frontend', 'status', 'order-contract').archived, true);
  assert.match(read('planning/docs/specs/orders.md'), /opaque order ID/);
  assert.equal(json('backend', 'list', '--archive').changes[0].id, 'order-contract');
  assert.equal(json('frontend', 'check').checkedCards, 1);
  rmSync(join(root, 'frontend', 'tests', 'order.ts'));
  const invalid = spawnSync(process.execPath, [cli, 'check', 'order-contract', '--json'],
    { cwd: join(root, 'frontend'), encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.match(JSON.parse(invalid.stdout).errors.join('\n'), /frontend.*target missing: tests\/order\.ts/);
  assert.equal(json('backend', 'check').checkedCards, 1);
  assert.equal(existsSync(join(root, 'backend', 'docs', 'changes')), false);
});

test('a linked store fails closed when unavailable or pointing to another member', (t) => {
  const { root, ok, write, snapshot } = project(t);
  const runIn = (name, ...args) => spawnSync(process.execPath, [cli, ...args], { cwd: join(root, name), encoding: 'utf8' });
  write('first/.hasw/config.yaml', stringifyYaml({ version: 1, routes: {}, store: 'team', stores: { team: '../second' } }));
  const before = snapshot();
  const unavailable = runIn('first', 'new', 'missing-store');
  assert.equal(unavailable.status, 1);
  assert.match(unavailable.stderr, /directory does not exist/);
  assert.deepEqual(snapshot(), before);
  write('second/.hasw/config.yaml', stringifyYaml({ version: 1, routes: {}, store: 'team', stores: { team: '../first' } }));
  const chained = runIn('first', 'list');
  assert.equal(chained.status, 1);
  assert.match(chained.stderr, /points to another member/);
  ok('init');
  assert.equal(JSON.parse(ok('list', '--json')).changes.length, 0);
});

test('configured profiles, listing, verification and stores share the same lifecycle', (t) => {
  const { root, ok, fail, read, write } = project(t);
  mkdirSync(join(root, 'shared'));
  ok('--project', 'shared', 'init');
  write('.hasw/config.yaml', stringifyYaml({ version: 1, routes: {}, stores: { shared: 'shared', missing: 'absent' },
    profiles: { review: { required: ['decisions', 'checks'] } }, linkScope: [] }));
  ok('init');
  assert.equal(JSON.parse(ok('stores', '--json')).stores[0].id, 'shared');
  fail(/does not exist/, '--store', 'missing', 'list');
  fail(/exactly|No HASW or OpenSpec project found/, '--project', 'docs', 'list');
  assert.equal(JSON.parse(ok('--store', 'shared', 'new', 'shared-change', '--json')).id, 'shared-change');
  assert.match(ok('--store', 'shared', 'status', 'shared-change'), /shared-change/);
  assert.equal(JSON.parse(ok('list', '--json')).changes.length, 0);
  ok('new', 'targeted-fix', '--profile', 'review');
  write('openspec/changes/external-change/tasks.md', '- [ ] Check external change.\n');
  assert.deepEqual(JSON.parse(ok('list', '--json')).changes.map(({ id, source }) => [id, source]), [
    ['targeted-fix', 'isw'], ['external-change', 'openspec'],
  ]);
  assert.match(read(active), /^Profile: review$/m);
  assert.match(read(active), /^## Decisions$/m);
  assert.doesNotMatch(read(active), /^## Design$/m);
  const first = JSON.parse(ok('verify', 'targeted-fix', '--json'));
  assert.equal(first.criteria[0].checked, false);
  assert.equal(read(active).split('\n')[first.criteria[0].line - 1], `- [ ] ${first.criteria[0].text}`);
  assert.equal(first.evidencePath, null);
  assert.match(JSON.parse(ok('check', 'targeted-fix', '--json')).closure.blockers.join('\n'), /fill in "Decisions"/);
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Run the contract test.');
  fail(/fill in "Decisions"/, 'archive', 'targeted-fix');
  ok('update', 'targeted-fix', '--section', 'decisions', '--text', 'Keep the existing contract.');
  ok('update', 'targeted-fix', '--section', 'checks', '--text', 'Contract test passed.');
  const compact = JSON.parse(ok('status', 'targeted-fix', '--json'));
  assert.equal(compact.compact, true);
  assert.equal(compact.closure.ready, true);
  assert.equal(Object.hasOwn(compact, 'checks'), false);
  assert.equal(JSON.parse(ok('verify', 'targeted-fix', '--json')).checks, 'Contract test passed.');
  ok('archive', 'targeted-fix', '--date', '2026-12-09');
  assert.deepEqual(JSON.parse(ok('list', '--archive', '--json')).changes.map(({ id, state }) => [id, state]), [['targeted-fix', 'completed']]);
});

test('validation failures leave all files unchanged', (t) => {
  const { read, write, ok, fail, snapshot } = project(t);
  ok('init');
  ok('new', 'targeted-fix');
  write(active, read(active).replace('- [ ]', '- [x]'));
  const index = 'docs/changes/INDEX.md';
  write(index, '# Out of date\n');
  fail(/stale index/, 'check');
  ok('index');
  write('README.md', '[broken](docs/changes/targeted-fix.md#absent)\n');
  const broken = snapshot();
  fail(/README.md:1: anchor missing/, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), broken);
  write('README.md', '[broken](nonexistent.md)\n');
  const missing = snapshot();
  fail(/target missing/, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), missing);
  write('README.md', '[fixed](docs/changes/targeted-fix.md#checks)\n');
  write(closed, read(active).replace('State: In progress', 'State: Completed'));
  const duplicate = snapshot();
  fail(/Duplicate change ID/, 'context', 'targeted-fix');
  fail(/Duplicate change ID/, 'archive', 'targeted-fix');
  fail(/Duplicate change ID/, 'index');
  assert.deepEqual(snapshot(), duplicate);
});

test('init discovers ADRs, specifications and historical changes in place', (t) => {
  const { read, write, ok, snapshot } = project(t);
  write('docs/architecture/adr/0001-checkout.md', '# Checkout boundary\n');
  write('openspec/specs/checkout/spec.md', '# Checkout behavior\n');
  write('openspec/changes/add-notes/proposal.md', '# Add customer notes\n');
  write('openspec/changes/add-notes/tasks.md', '- [ ] Accept a note\n');
  write('openspec/changes/add-notes/specs/checkout/spec.md', '## ADDED Requirements\n');
  write('openspec/changes/archive/2026-12-09-old-cart/design.md', '# Old cart design\n');
  write('openspec/changes/archive/2026-12-09-old-cart/README.md', '# Old cart handoff\n');
  write('docs/changes/INDEX.md', '# Existing change registry\n');
  write('docs/changes/old report.md', '# Backfill report\n');
  write('docs/changes_old/historic-checkout/spec.md', '# Old checkout specification\n');
  write('node_modules/demo/docs/specs/dependency.md', '# Dependency spec\n');
  const original = snapshot();

  assert.match(ok('init'), /Added 5 documentation route/);
  const initialized = snapshot();
  for (const [path, content] of Object.entries(original)) assert.equal(initialized[path], content, path);
  assert.equal(parseYaml(read('.hasw/config.yaml')).changes, '.hasw/changes');
  assert.match(ok('route'), /^change-add-notes  Add customer notes$/m);
  assert.match(ok('route'), /^change-2026-12-09-old-cart  Old cart handoff$/m);
  assert.match(ok('route', 'adr-0001-checkout'), /^Architecture: docs\/architecture\/adr\/0001-checkout.md$/m);
  assert.match(ok('route', 'change-add-notes'), /^History: openspec\/changes\/add-notes$/m);
  assert.match(ok('route', 'change-2026-12-09-old-cart'), /^History: openspec\/changes\/archive\/2026-12-09-old-cart$/m);
  assert.match(ok('route', 'change-old-report'), /^History: docs\/changes\/old%20report.md$/m);
  assert.doesNotMatch(read('.hasw/config.yaml'), /changes_old/);
  assert.doesNotMatch(ok('route'), /^spec-checkout-2 /m);
  assert.match(ok('check'), /Checked 0 change/);
  assert.equal(ok('init'), 'HASW is already initialized.');
  assert.deepEqual(snapshot(), initialized);

  const card = ok('new', 'checkout-fix', '--route', 'spec-checkout');
  assert.equal(card, '.hasw/changes/checkout-fix.md');
  const context = ok('context', 'checkout-fix', '--resume');
  assert.match(context, /^Rules: openspec\/specs\/checkout\/spec.md$/m);
  assert.doesNotMatch(context, /^Entry:|^Check:/m);
  write(card, read(card).replace('- [ ]', '- [x]'));
  assert.equal(ok('archive', 'checkout-fix', '--date', '2026-12-09'),
    'Archived: .hasw/changes/archive/2026-12-09-checkout-fix.md');
  assert.match(ok('check'), /Checked 1 change/);
  const archived = snapshot();
  for (const [path, content] of Object.entries(original)) assert.equal(archived[path], content, path);
});

test('check validates source line links and archive keeps their line references', (t) => {
  const { read, write, ok, fail, snapshot } = project(t);
  write('src/app/app.config.ts', 'export const config = {\r\n};\r\n');
  write('main.ts', 'export {};\n');
  write('README.md', '[Config](src/app/app.config.ts:2) · [Main](main.ts:1) · [Call](tel:42)\n');
  ok('init');
  ok('new', 'targeted-fix');
  write(active, read(active).replace('- [ ]', '- [x]') + '\n[Config](../../src/app/app.config.ts:2 "Config")\n');
  ok('check');
  const goodReadme = read('README.md');
  write('README.md', goodReadme + '[Beyond the file](src/app/app.config.ts:99)\n[Zero](main.ts:0)\n');
  const broken = snapshot();
  fail(/line out of range: src\/app\/app.config.ts:99[\s\S]*line out of range: main.ts:0/, 'check');
  fail(/line out of range/, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), broken);
  write('README.md', goodReadme);
  ok('archive', 'targeted-fix', '--date', '2026-12-09');
  assert.match(read(closed), /\(\.\.\/\.\.\/\.\.\/src\/app\/app.config.ts:2 "Config"\)/);
  ok('check');
});

test('repeat init adds new documentation routes and keeps existing configuration and cards', (t) => {
  const { read, write, ok, snapshot } = project(t);
  write('docs/specs/cart/spec.md', '# Cart\n\n## Totals\n');
  const original = {
    version: 1, locale: 'ru', custom: 'preserve me', routes: {
      'cart-total': { title: 'Cart totals', rules: 'docs/specs/cart/spec.md#totals', entry: 'cart.js', check: 'cart.test.js' },
      'spec-checkout': { title: 'Manual route', rules: 'docs/specs/manual.md' },
    },
  };
  write('docs/specs/manual.md', '# Manual\n');
  write('cart.js', '');
  write('cart.test.js', '');
  write('.hasw/config.yaml', '# Project workflow\n' + stringifyYaml(original).replace('locale: ru', 'locale: ru # Card language') +
    'guidance:\n  verify: |\n    Check the cart totals.\n    Record the result.\n');
  ok('init');
  const card = ok('new', 'cart-fix', '--route', 'cart-total');
  const beforeCard = read(card);
  write('docs/changes/older-task/proposal.md', '# Earlier plan\n');
  write('openspec/specs/checkout/spec.md', '# Checkout\n');
  assert.match(ok('init'), /Added 2 documentation route/);
  const configured = parseYaml(read('.hasw/config.yaml'));
  assert.match(read('.hasw/config.yaml'), /# Project workflow\n[\s\S]*locale: ru # Card language/);
  assert.match(read('.hasw/config.yaml'), /verify: \|\n    Check the cart totals\.\n    Record the result\./);
  assert.deepEqual(configured, {
    ...original, guidance: { verify: 'Check the cart totals.\nRecord the result.\n' }, routes: {
      ...original.routes,
      'change-older-task': { title: 'Earlier plan', history: 'docs/changes/older-task' },
      'spec-checkout-2': { title: 'Checkout', rules: 'openspec/specs/checkout/spec.md' },
    },
  });
  assert.equal(read(card), beforeCard);
  assert.match(ok('check'), /Checked 1 change/);
  const initialized = snapshot();
  ok('init');
  assert.deepEqual(snapshot(), initialized);
});

test('init rejects duplicate YAML keys and asks for manual conversion of old JSON config', (t) => {
  const { write, fail, snapshot } = project(t);
  write('.hasw.json', JSON.stringify({ version: 1, routes: {} }));
  const before = snapshot();
  fail(/Convert your project configuration to \.hasw\/config\.yaml/, 'init');
  assert.deepEqual(snapshot(), before);
  write('.hasw/config.yaml', 'version: 1\nroutes: {}\nroutes: {}\n');
  const invalid = snapshot();
  fail(/Map keys must be unique/, 'init');
  assert.deepEqual(snapshot(), invalid);
});

test('archive rebases paths with spaces, escaped delimiters, CRLF and route links', (t) => {
  const { write, read, ok, fail } = project(t);
  ok('init');
  ok('new', 'targeted-fix');
  write('docs/My rules (local).md', 'Rules\n=====\n');
  write(active, read(active).replace('- [ ]', '- [X]').replace(
    'Describe the change and link to the relevant rules, code, and check.',
    '[rules](<../My rules (local).md#rules>)\n[rules](../My%20rules%20\\(local\\).md?view=1#rules)\n[local](#checks)',
  ).replace(/\n/g, '\r\n'));
  const config = parseYaml(read('.hasw/config.yaml'));
  config.routes.example = {
    title: 'Example', rules: `${active}#checks`, entry: active, check: active, architecture: 'missing.md',
  };
  write('.hasw/config.yaml', stringifyYaml(config));
  fail(/routes.example.architecture: target missing/, 'check');
  config.routes.example.architecture = `${active}#goal-and-scope`;
  write('.hasw/config.yaml', '# Routes for reviewers\n' + stringifyYaml(config).replace('    title: Example', '    title: Example # Display name'));
  ok('check');
  ok('archive', 'targeted-fix', '--date', '2026-12-09');
  const card = read(closed);
  assert.ok(card.includes('[rules](<../../My%20rules%20%28local%29.md#rules>)\r\n'));
  assert.ok(card.includes('[rules](../../My%20rules%20%28local%29.md?view=1#rules)\r\n'));
  assert.ok(card.includes('[local](#checks)\r\n'));
  assert.doesNotMatch(card, /(?<!\r)\n/);
  assert.ok(ok('route', 'example').includes(`${closed}#checks`));
  assert.ok(ok('route', 'example').includes(`Architecture: ${closed}#goal-and-scope`));
  assert.match(read('.hasw/config.yaml'), /^# Routes for reviewers\n[\s\S]*title: Example # Display name/);
  ok('check');
});

test('archive reindexes backlinks after preview and preserves untouched Markdown', (t) => {
  const { write, read, ok, fail, snapshot } = project(t);
  ok('init');
  ok('new', 'targeted-fix');
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Verified.');
  const flags = ['archive', 'targeted-fix', '--date', '2026-12-09'];
  ok(...flags, '--preview');

  const doc = 'docs/late-note.md';
  const stale = '[Missing](changes/targeted-fix.md#unknown)\r\n';
  write(doc, stale);
  const invalid = snapshot();
  fail(/docs\/late-note.md:1: anchor missing/, ...flags);
  assert.deepEqual(snapshot(), invalid);

  const note = '[Direct](changes/targeted-fix.md#checks) and [source](changes/targeted-fix.md:2).\r\n' +
    '\n[Reference][active]\n\n[active]: <changes/targeted-fix.md#continuation>\r\n';
  write(doc, note);
  const untouched = '# Note\n\n`[example](changes/targeted-fix.md)`\r\n';
  write('docs/untouched.md', untouched);
  ok(...flags);
  assert.equal(read(doc), note.replaceAll('changes/targeted-fix.md', 'changes/archive/2026-12-09-targeted-fix.md'));
  assert.equal(read('docs/untouched.md'), untouched);
  ok('check');
});

test('the persistent archive index skips unchanged history and refreshes edited backlinks', (t) => {
  const { root, write, read, ok, fail, snapshot } = project(t);
  const date = '2026-12-09';
  const archive = 'docs/changes/archive';
  const index = '.hasw/cache/archive-index';
  const linked = `${archive}/${date}-linked.md`;
  const untouched = `${archive}/${date}-untouched.md`;
  ok('init');
  for (const id of ['linked', 'untouched']) {
    ok('new', id);
    ok('update', id, '--section', 'acceptance', '--text=- [x] Verified.');
    ok('archive', id, '--date', date);
  }
  ok('new', 'targeted-fix');
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Verified.');
  const link = '\n[Follow-up](../targeted-fix.md#checks)\n';
  const good = read(linked) + link;
  write(linked, good);
  const fixedTime = new Date('2026-12-01T12:00:00Z');
  utimesSync(join(root, linked), fixedTime, fixedTime);
  ok('index');
  const flags = ['archive', 'targeted-fix', '--date', date];
  const warm = snapshot();
  ok(...flags, '--preview');
  assert.deepEqual(snapshot(), warm);

  write(linked, good.replace('#checks)', '#absent)'));
  utimesSync(join(root, linked), fixedTime, fixedTime);
  const invalid = snapshot();
  fail(/anchor missing: \.\.\/targeted-fix\.md#absent/, ...flags);
  assert.deepEqual(snapshot(), invalid);

  write(index, 'corrupt cache');
  write(linked, good);
  ok('index');
  assert.match(read(index), /^[a-f0-9]{64}\n/);
  write('reject-history-read.mjs', `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const read = fs.readFileSync;
fs.readFileSync = function (path, ...options) {
  if (String(path).replaceAll('\\\\', '/').endsWith('/${untouched}')) throw new Error('Unchanged archived card opened');
  return read.call(this, path, ...options);
};
syncBuiltinESMExports();
`);
  const command = spawnSync(process.execPath, ['--import', './reject-history-read.mjs', cli, ...flags], { cwd: root, encoding: 'utf8' });
  assert.ifError(command.error);
  assert.equal(command.status, 0, command.stderr);
  assert.match(read(linked), /\(2026-12-09-targeted-fix\.md#checks\)/);
  ok('check');
});

test('concurrent workflow commands respect the project lock', (t) => {
  const { ok, write, fail, snapshot } = project(t);
  ok('init');
  write('.isw.lock', '1234\n');
  const locked = snapshot();
  fail(/Another HASW command/, 'new', 'targeted-fix');
  assert.deepEqual(snapshot(), locked);
});

test('checks, context and preview can read together and block writes until finished', async (t) => {
  const { root, ok, fail, write } = project(t);
  ok('init');
  ok('new', 'targeted-fix');
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Verified.');
  write('README.md', '# Project\n');
  write('hold-read.mjs', String.raw`
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const read = fs.readFileSync;
const wait = new Int32Array(new SharedArrayBuffer(4));
fs.readFileSync = function(path, ...args) {
  if (typeof path === 'string' && path.replaceAll('\\', '/').endsWith('/README.md')) {
    fs.writeFileSync('reader-ready', 'ready');
    const deadline = Date.now() + 8000;
    while (!fs.existsSync('reader-release') && Date.now() < deadline) Atomics.wait(wait, 0, 0, 10);
    if (!fs.existsSync('reader-release')) throw new Error('Reader was not released');
  }
  return read.call(this, path, ...args);
};
syncBuiltinESMExports();
`);
  const child = spawn(process.execPath, ['--import', './hold-read.mjs', cli, 'check'], { cwd: root });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  try {
    for (let i = 0; i < 400 && !existsSync(join(root, 'reader-ready')); i++) await delay(10);
    assert.ok(existsSync(join(root, 'reader-ready')), stderr);
    assert.equal(readdirSync(root).filter((file) => file.startsWith('.isw-read-')).length, 1);
    assert.match(ok('check'), /Checked 1 change/);
    assert.match(ok('context', 'targeted-fix', '--resume'), /Ready for archive preview/);
    assert.match(ok('archive', 'targeted-fix', '--preview'), /Archive preview/);
    fail(/An HASW read or check is running/, 'archive', 'targeted-fix');
    fail(/An HASW read or check is running/, 'new', 'another-change');
  } finally {
    write('reader-release', 'done');
    assert.equal(await exited, 0, stderr);
  }
  assert.ok(!readdirSync(root).some((file) => file.startsWith('.isw-read-')));
  ok('archive', 'targeted-fix', '--date', '2026-12-09');
});

test('Russian cards work in a custom change directory', (t) => {
  const { ok, read, write, fail } = project(t);
  write('.hasw/config.yaml', stringifyYaml({ version: 1, locale: 'ru', changes: 'workflow/cards', routes: {} }));
  ok('init');
  const template = 'workflow/cards/_TEMPLATE.md';
  write(template, read(template).replace('{{title}}', 'Название изменения').replace('{{date}}', 'ГГГГ-ММ-ДД'));
  const path = ok('new', 'change', '--title', 'Исправление');
  assert.match(read(path), /^# Исправление/);
  write('workflow/cards/other.md', '# Incomplete card');
  assert.match(ok('context', 'change'), /change \| В работе/);
  fail(/other.md/, 'check');
  write('workflow/cards/other.md', read(path).replace('Исправление', 'Отдельная задача'));
  write(path, read(path).replace('- [ ]', '- [x]'));
  ok('archive', 'change', '--date', '2026-12-09');
  assert.match(ok('context', 'change'), /change \| Завершено/);
  assert.match(ok('check'), /Checked 2 change/);
});

test('detailed changes keep the default handoff short and require design and evidence before archiving', (t) => {
  const { ok, read, write, fail, snapshot } = project(t, 'android');
  ok('init');
  assert.match(read('AGENTS.md'), /run `hasw guide`/);
  assert.match(ok('guide'), /architectural boundaries/);
  assert.match(ok('guide'), /baseline and measure/);
  assert.equal(ok('new', 'targeted-fix', '--detailed', '--title', 'Targeted fix'), active);
  assert.match(read(active), /^Profile: detailed$/m);
  assert.match(ok('check'), /Checked 1 change/);
  assert.match(ok('context', 'targeted-fix'), /last verified result/);
  assert.doesNotMatch(ok('context', 'targeted-fix'), /architecture|edge cases|dependency order/);
  assert.match(ok('context', 'targeted-fix', '--section', 'design'), /architecture and entry point/);
  assert.doesNotMatch(ok('context', 'targeted-fix', '--section', 'design'), /last verified result/);
  fail(/Unknown section/, 'context', 'targeted-fix', '--section', 'unknown');

  const accepted = read(active).replace('- [ ] Record', '- [x] Record');
  write(active, accepted);
  const incomplete = snapshot();
  fail(/docs\/changes\/targeted-fix\.md: fill in "Requirements" before archiving/, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), incomplete);

  const design = 'Reuse the basket total function and add a quantity edge case to the existing check.';
  write(active, accepted
    .replace('## Requirements\n', '## Requirements\n\nAn empty basket totals zero.\n')
    .replace('## Design\n', `## Design\n\n${design}\n`)
    .replace('## Implementation plan\n', '## Implementation plan\n\nCover the empty basket in BasketTotalTest.\n'));
  const unverified = snapshot();
  fail(/record verification results/, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), unverified);
  write(active, read(active).replace(
    '- Record the command or scenario and its outcome or reason for skipping it.',
    '- BasketTotalTest confirmed that an empty basket totals zero.',
  ));
  ok('archive', 'targeted-fix', '--date', '2026-12-09');
  assert.match(ok('context', 'targeted-fix', '--section', 'checks'), /BasketTotalTest confirmed/);
  assert.ok(ok('context', 'targeted-fix', '--section', 'design').endsWith(design));
  assert.match(ok('check'), /Checked 1 change/);
});

test('localized detailed headings are available by stable section keys', (t) => {
  const { ok, fail, read } = project(t);
  ok('init', '--locale', 'ru');
  const path = ok('new', 'design', '--detailed');
  assert.match(read(path), /## Требования\n/);
  assert.match(read('AGENTS.md'), /Для работы с HASW начни с `hasw guide`/);
  assert.match(ok('guide'), /Для существенного изменения/);
  assert.match(ok('context', 'design', '--section', 'design'), /архитектуру/);
  ok('new', 'short');
  fail(/Проектирование/, 'context', 'short', '--section', 'design');
  assert.match(ok('check'), /Checked 2 change/);
});

test('resume returns one handoff with acceptance and the linked route', (t) => {
  const { ok, fail, read, write } = project(t, 'android');
  const config = parseYaml(read('.hasw/config.yaml'));
  write('.hasw/config.yaml', stringifyYaml({ ...config, locale: 'ru' }));
  ok('init');
  const path = ok('new', 'targeted-fix', '--route', 'basket-total', '--detailed');
  assert.match(read(path), /^Route: basket-total$/m);
  const handoff = read(path).replace(
    'Укажи следующее действие, последний подтверждённый результат и блокер, если он есть.',
    'Дальше — проверить пустую корзину. Последняя проверка — суммы для двух позиций совпали.',
  );
  write(path, handoff);
  const brief = ok('context', 'targeted-fix');
  assert.match(brief, /проверить пустую корзину/);
  assert.doesNotMatch(brief, /basket-total|Критерии приёмки/);

  const resume = ok('context', 'targeted-fix', '--resume');
  assert.match(resume, /## Продолжение\nДальше — проверить пустую корзину/);
  assert.match(resume, /## Критерии приёмки\n- \[ \]/);
  assert.match(resume, /Route: basket-total\s+Basket total/);
  assert.match(resume, /Rules: docs\/basket.md#money/);
  assert.match(resume, /Architecture: docs\/basket.md#architecture/);
  assert.match(resume, /Entry: app\/src\/main\/java\/example\/BasketTotal.kt/);
  assert.match(resume, /Check: app\/src\/test\/java\/example\/BasketTotalTest.kt/);
  assert.match(resume, /\.\/gradlew :app:testDebugUnitTest/);
  assert.doesNotMatch(resume, /## (Требования|Проектирование|План реализации|Проверки)/);
  assert.equal(ok('context', 'targeted-fix', '--section', 'continuation'), brief);
  fail(/Use either --resume or --section/, 'context', 'targeted-fix', '--resume', '--section', 'scope');
  assert.match(ok('check'), /Checked 1 change/);
});

test('route references are validated for current cards and retained in the archive', (t) => {
  const { ok, fail, read, write, snapshot } = project(t, 'android');
  ok('init');
  const before = snapshot();
  fail(/route "missing" is missing/, 'new', 'targeted-fix', '--route', 'missing');
  fail(/Use a lowercase ID/, 'new', 'targeted-fix', '--route', 'basket-total\nextra');
  assert.deepEqual(snapshot(), before);

  const path = ok('new', 'targeted-fix');
  assert.match(ok('context', 'targeted-fix', '--resume'), /Route: unassigned/);
  const template = 'docs/changes/_TEMPLATE.md';
  write(template, read(template).replace('## Continuation', 'Route: original\n\n## Continuation'));
  const linked = ok('new', 'linked', '--route', 'basket-total');
  const content = read(linked).replace('- [ ] Record', '- [x] Record');
  assert.match(content, /^Route: basket-total$/m);
  assert.doesNotMatch(content, /Route: original/);
  write(linked, content.replace('Route: basket-total', 'Route: basket-total\nRoute: basket-total'));
  fail(/expected a single Route field/, 'check');
  fail(/expected a single Route field/, 'context', 'linked', '--resume');
  write(linked, content.replace('Route: basket-total', 'Route: missing'));
  fail(/route "missing" is missing/, 'check');
  fail(/route "missing" is missing/, 'archive', 'linked');
  write(linked, content);
  ok('archive', 'linked', '--date', '2026-12-09');
  assert.match(ok('context', 'linked', '--resume'), /Route: basket-total/);

  write('.hasw/config.yaml', stringifyYaml({ version: 1, routes: {} }));
  assert.match(ok('context', 'linked', '--resume'), /Archived route: basket-total/);
  assert.match(ok('context', 'targeted-fix', '--resume'), /Route: unassigned/);
  assert.match(ok('check'), /Checked 2 change/);
  assert.equal(read(path).includes('Route:'), false);
});

test('update records decisions and checks during work and preserves the archived record', (t) => {
  const { ok, fail, read, write, snapshot } = project(t, 'android');
  ok('init');
  const path = ok('new', 'targeted-fix', '--route', 'basket-total');
  const index = read('docs/changes/INDEX.md');
  write(path, read(path).replace(/Updated: \d{4}-\d{2}-\d{2}/, 'Updated: 2000-01-01'));
  const next = 'Next: verify formatting. Last verified: the total uses minor units.';
  ok('update', 'targeted-fix', '--section', 'continuation', '--text', next);
  assert.match(read(path), /^Updated: \d{4}-\d{2}-\d{2}$/m);
  assert.doesNotMatch(read(path), /Updated: 2000-01-01/);
  assert.match(ok('context', 'targeted-fix', '--resume'), /Next: verify formatting/);
  assert.match(ok('context', 'targeted-fix', '--section', 'scope'), /Describe the change/);

  const decision = 'Reuse the current rounding rule to keep totals consistent.';
  ok('update', 'targeted-fix', '--section', 'decisions', '--append', '--text', decision);
  let unchanged = snapshot();
  assert.match(ok('update', 'targeted-fix', '--section', 'decisions', '--append', '--text', decision), /Up to date/);
  assert.deepEqual(snapshot(), unchanged);

  write('verification.md', '- BasketTotalTest passed.\n- Empty-basket coverage passed.\n');
  ok('update', 'targeted-fix', '--section', 'checks', '--append', '--from', 'verification.md');
  ok('update', 'targeted-fix', '--section', 'checks', '--append', '--text', 'Formatting verified manually.');
  assert.match(ok('context', 'targeted-fix', '--section', 'checks'), /BasketTotalTest passed[\s\S]*Formatting verified manually/);
  assert.doesNotMatch(ok('context', 'targeted-fix', '--section', 'checks'), /Record the command/);
  assert.equal(read('docs/changes/INDEX.md'), index);
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Empty basket totals zero.');
  assert.match(ok('check'), /Checked 1 change/);
  ok('archive', 'targeted-fix', '--date', '2026-12-09');
  assert.ok(ok('context', 'targeted-fix', '--section', 'decisions').endsWith(decision));
  assert.match(ok('context', 'targeted-fix', '--section', 'checks'), /Empty-basket coverage passed/);
  unchanged = snapshot();
  fail(/archived cards are read-only/, 'update', 'targeted-fix', '--section', 'continuation', '--text', 'Replace history');
  assert.deepEqual(snapshot(), unchanged);
});

test('update accepts localized Markdown from stdin and guards section boundaries', (t) => {
  const { root, ok, fail, read, write, snapshot } = project(t);
  ok('init', '--locale', 'ru');
  const path = ok('new', 'targeted-fix');
  write(path, read(path).replace(/\n/g, '\r\n'));
  const input = 'Сохраняем прежнее правило подсчёта.\n\n```md\n## Пример заголовка внутри кода\n```\n';
  const child = spawnSync(process.execPath, [
    cli, 'update', 'targeted-fix', '--section', 'continuation', '--from', '-',
  ], { cwd: root, encoding: 'utf8', input });
  assert.equal(child.status, 0, child.stderr);
  assert.match(ok('context', 'targeted-fix'), /Сохраняем прежнее правило подсчёта/);
  assert.doesNotMatch(read(path), /(?<!\r)\n/);
  assert.match(read(path), /## Цель и границы\r\n\r\nОпиши/);
  ok('update', 'targeted-fix', '--section', 'decisions', '--text', 'Причина обновления записана.');
  assert.match(read(path), /## Решения\r\n/);
  const unchanged = snapshot();
  fail(/level 3 or deeper/, 'update', 'targeted-fix', '--section', 'continuation', '--text', '## Новая секция');
  fail(/preserve the card headings/, 'update', 'targeted-fix', '--section', 'continuation', '--text', 'Текст\n\n```md\nнезакрытый пример');
  fail(/requires at least one checkbox/, 'update', 'targeted-fix', '--section', 'acceptance', '--text', 'Критерий без флажка');
  fail(/Use either --text or --from/, 'update', 'targeted-fix', '--section', 'checks', '--text', 'Результат', '--from', '-');
  assert.deepEqual(snapshot(), unchanged);
  ok('check');
});

test('resume reports changes to the linked route since Continuation was saved', (t) => {
  const { root, ok, read, write, snapshot } = project(t, 'android');
  ok('init');
  const path = ok('new', 'targeted-fix', '--route', 'basket-total');
  const resume = () => ok('context', 'targeted-fix', '--resume');
  const handoff = 'Next: review the total. Last verified: BasketTotalTest passed.';
  const save = () => ok('update', 'targeted-fix', '--section', 'continuation', '--text', handoff);
  assert.doesNotMatch(resume(), /Changed since the handoff/);
  save();
  assert.match(read(path), /<!-- hasw-handoff /);
  assert.doesNotMatch(resume(), /Changed since the handoff/);
  assert.match(save(), /Up to date/);

  write('README.md', '# Unrelated update\n');
  assert.doesNotMatch(resume(), /Changed since the handoff/);
  write('docs/basket.md', read('docs/basket.md') + '\nUse one currency per basket.\n');
  const checkPath = 'app/src/test/java/example/BasketTotalTest.kt';
  renameSync(join(root, checkPath), join(root, `${checkPath}.parked`));
  const beforeResume = snapshot();
  const changed = resume();
  assert.match(changed, /^## Changed since the handoff$/m);
  assert.equal([...changed.matchAll(/^- docs\/basket\.md$/gm)].length, 1);
  assert.ok(changed.includes(`- ${checkPath} (missing)`));
  assert.doesNotMatch(ok('context', 'targeted-fix'), /Changed since the handoff/);
  assert.deepEqual(snapshot(), beforeResume);

  ok('update', 'targeted-fix', '--section', 'checks', '--append', '--text', 'Recheck planned.');
  assert.match(resume(), /Changed since the handoff/);
  renameSync(join(root, `${checkPath}.parked`), join(root, checkPath));
  const config = parseYaml(read('.hasw/config.yaml'));
  config.routes['basket-total'].rules = 'docs/basket.md#architecture';
  config.routes['basket-total'].command = './gradlew :app:testDebugUnitTest';
  write('.hasw/config.yaml', stringifyYaml(config));
  assert.match(resume(), /Route target changed \(rules\)/);
  assert.match(resume(), /Verification command changed/);
  assert.match(save(), /Updated/);
  assert.doesNotMatch(resume(), /Changed since the handoff/);
  assert.match(ok('check'), /Checked 1 change/);
});

test('handoff skips directories and self references and stays historical in an archive', (t) => {
  const { ok, read, write } = project(t);
  write('.hasw/config.yaml', stringifyYaml({
    version: 1,
    locale: 'ru',
    routes: {
      example: { title: 'Пример', rules: `${active}#цель-и-границы`, entry: 'src', check: 'docs/check.md' },
    },
  }));
  write('src/example.txt', 'initial');
  write('docs/check.md', '# Проверка\n');
  ok('init');
  ok('new', 'targeted-fix', '--route', 'example');
  ok('update', 'targeted-fix', '--section', 'continuation', '--text', 'Дальше — выполнить проверку.');
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Условие выполнено.');
  write('src/example.txt', 'changed');
  const resume = () => ok('context', 'targeted-fix', '--resume');
  assert.doesNotMatch(resume(), /Изменилось после записи сводки/);
  write('docs/check.md', read('docs/check.md') + '\nУточнён сценарий.\n');
  assert.match(resume(), /Изменилось после записи сводки\n- docs\/check.md/);
  ok('archive', 'targeted-fix', '--date', '2026-12-09');
  assert.match(resume(), /^targeted-fix \| Завершено/);
  assert.doesNotMatch(resume(), /Изменилось после записи сводки/);
  assert.match(read(closed), /<!-- hasw-handoff /);
  ok('check');
});

test('archive applies an optional rules update and preserves surrounding documentation', (t) => {
  const { ok, read, write, snapshot } = project(t, 'android');
  const config = parseYaml(read('.hasw/config.yaml'));
  write('.hasw/config.yaml', stringifyYaml({ ...config, linkScope: ['README.md'] }));
  const doc = 'docs/basket.md';
  const original = read(doc).replace(/\r?\n/g, '\r\n');
  write(doc, original);
  ok('init');
  ok('new', 'targeted-fix', '--route', 'basket-total');
  const body = [
    'Use a single currency per basket. See [checks](changes/targeted-fix.md#checks).',
    '', '### Example', '', '~~~md', '## A heading inside an example', '~~~',
    '', 'Follow the [architecture](#architecture).', '',
  ].join('\n');
  write('proposed.md', body);
  ok('update', 'targeted-fix', '--section', 'rules', '--from', 'proposed.md');
  assert.equal(read(doc), original);
  assert.ok(ok('context', 'targeted-fix', '--section', 'rules').endsWith(body.trimEnd()));
  assert.doesNotMatch(ok('context', 'targeted-fix', '--resume'), /Use a single currency/);
  ok('check');
  write(doc, original + '\r\nAn unrelated Architecture edit.\r\n');
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Verified the currency rule.');
  assert.match(ok('archive', 'targeted-fix', '--date', '2026-12-09'), /Updated rules: docs\/basket.md$/);
  const updated = read(doc);
  assert.match(updated, /^# Basket\r\n\r\n## Money\r\n/);
  assert.match(updated, /Use a single currency per basket/);
  assert.doesNotMatch(updated, /Keep prices and totals/);
  assert.match(updated, /\(changes\/archive\/2026-12-09-targeted-fix\.md#checks\)/);
  assert.match(updated, /\(#[aA]rchitecture\)/);
  assert.equal(updated.split('## Architecture')[1], (original + '\r\nAn unrelated Architecture edit.\r\n').split('## Architecture')[1]);
  assert.doesNotMatch(updated, /(?<!\r)\n/);
  assert.ok(ok('context', 'targeted-fix', '--section', 'rules').endsWith(body.trimEnd()));
  ok('check');
  const after = snapshot();
  assert.match(ok('archive', 'targeted-fix'), /Already archived/);
  assert.deepEqual(snapshot(), after);
});

test('rules updates refuse competing changes and invalid Markdown without writing files', (t) => {
  const { ok, fail, read, write, snapshot } = project(t, 'android');
  ok('init');
  ok('new', 'targeted-fix', '--route', 'basket-total');
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Verified.');
  let before = snapshot();
  fail(/complete new rules body/, 'update', 'targeted-fix', '--section', 'rules', '--text', 'More', '--append');
  fail(/headings deeper/, 'update', 'targeted-fix', '--section', 'rules', '--text', '## New heading');
  fail(/change anchors outside/, 'update', 'targeted-fix', '--section', 'rules', '--text', '### Architecture\n\nNew.');
  assert.deepEqual(snapshot(), before);

  const doc = 'docs/basket.md';
  const original = read(doc);
  ok('update', 'targeted-fix', '--section', 'rules', '--text', 'Use a single currency per basket.');
  write(doc, original.replace('Keep prices', 'Store all prices'));
  before = snapshot();
  assert.match(ok('context', 'targeted-fix', '--resume'), /rules changed since the update was saved/);
  fail(/rules changed since/, 'check');
  fail(/rules changed since/, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), before);

  ok('update', 'targeted-fix', '--section', 'rules', '--text', 'See [the rules](missing.md).');
  before = snapshot();
  assert.match(ok('context', 'targeted-fix', '--resume'), /target missing: missing\.md/);
  fail(/docs\/basket\.md:\d+: target missing: missing\.md/, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), before);

  const replacement = 'Use a single currency per basket.';
  ok('update', 'targeted-fix', '--section', 'rules', '--text', replacement);
  const configText = read('.hasw/config.yaml');
  const config = parseYaml(configText);
  config.routes['basket-total'].rules = 'docs/basket.md#architecture';
  write('.hasw/config.yaml', stringifyYaml(config));
  before = snapshot();
  fail(/route's rules target changed/, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), before);

  write('.hasw/config.yaml', configText);
  const manual = read(doc).replace(/^(Store all prices[^\n]+)$/m, replacement);
  write(doc, manual);
  ok('archive', 'targeted-fix');
  assert.equal(read(doc), manual);
  ok('check');
});

test('archive previews and applies several specification edits from one card', (t) => {
  const { ok, read, write, snapshot } = project(t);
  const checkout = 'docs/specs/checkout/spec.md';
  const cart = 'docs/specs/cart/spec.md';
  write(checkout, '# Checkout\n\n## Requirements\n\n### Receipt\n\nSend by email.\n\n### Fax\n\nSend a fax.\n\n## Limits\n\nSeven days.\n');
  write(cart, '# Cart\r\n\r\n## Currency\r\n\r\nUse dollars.\r\n');
  ok('init');
  ok('new', 'targeted-fix');
  const edit = (target, operation, text) => ok('update', 'targeted-fix', '--section', 'rules', '--target', target,
    '--operation', operation, ...(text === undefined ? [] : [`--text=${text}`]));
  edit(`${checkout}#requirements`, 'add', '### Delivery\n\nShow the estimated delivery date.');
  edit(`${checkout}#receipt`, 'replace', 'Send by verified email.');
  edit(`${checkout}#fax`, 'remove');
  edit(`${cart}#currency`, 'replace', 'Use the currency selected at checkout.');
  assert.equal(read(active).match(/^## Rules update$/gm)?.length, 1);
  assert.match(ok('context', 'targeted-fix', '--section', 'rules'), /REMOVE docs\/specs\/checkout\/spec.md#fax/);
  assert.doesNotMatch(read(checkout), /estimated delivery/);

  write(checkout, read(checkout).replace('Seven days.', 'Fourteen days.'));
  const staged = snapshot();
  const pending = JSON.parse(ok('archive', 'targeted-fix', '--date', '2026-12-09', '--preview', '--json'));
  assert.equal(pending.status, 'preview');
  assert.equal(pending.ready, false);
  assert.match(pending.blockers.join('\n'), /unchecked items/);
  assert.deepEqual(snapshot(), staged);
  assert.deepEqual(pending.specChanges.map(({ path }) => path), [cart, checkout]);
  assert.match(pending.specChanges[0].diff, /^-Use dollars\.\n\+Use the currency selected at checkout\.$/m);
  assert.match(pending.specChanges[1].diff, /^-### Fax$/m);
  assert.match(pending.specChanges[1].diff, /^\+### Delivery$/m);
  assert.match(pending.specChanges[1].diff, /^\+Send by verified email\.$/m);

  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Verified.');
  const preview = ok('archive', 'targeted-fix', '--date', '2026-12-09', '--preview');
  for (const { diff } of pending.specChanges) assert.ok(preview.includes(diff));
  assert.doesNotMatch(preview, /unchecked items/);
  const archived = JSON.parse(ok('archive', 'targeted-fix', '--date', '2026-12-09', '--json'));
  assert.equal(archived.destination, closed);
  assert.deepEqual(archived.updatedSpecs, [cart, checkout]);
  assert.match(read(checkout), /### Receipt\n\nSend by verified email\.\n[\s\S]*### Delivery\n\nShow the estimated delivery date\.\n[\s\S]*## Limits\n\nFourteen days\./);
  assert.doesNotMatch(read(checkout), /Fax/);
  assert.match(read(cart), /Use the currency selected at checkout\.\r\n/);
  assert.doesNotMatch(read(cart), /(?<!\r)\n/);
  const done = snapshot();
  assert.equal(JSON.parse(ok('archive', 'targeted-fix', '--preview', '--json')).status, 'archived');
  assert.deepEqual(snapshot(), done);
  ok('check');
});

test('archive batches merge disjoint rules, rebase cross-links, and recover together', (t) => {
  const { root, ok, fail, read, write, snapshot } = project(t);
  const ids = ['receipt-update', 'delivery-update'];
  const spec = 'docs/spec.md';
  const date = '2026-12-10';
  write(spec, '# Checkout\n\n## Receipt\n\nOld receipt.\n\n## Delivery\n\nOld delivery.\n');
  write('.hasw/config.yaml', stringifyYaml({ version: 1, routes: {
    'receipt-audit': { title: 'Receipt audit', history: 'docs/changes/receipt-update.md#checks' },
  } }));
  ok('init');
  for (const [id, other, heading] of [[ids[0], ids[1], 'receipt'], [ids[1], ids[0], 'delivery']]) {
    ok('new', id);
    ok('update', id, '--section', 'continuation', `--text=See [the related change](${other}.md#checks).`);
    ok('update', id, '--section', 'acceptance', '--text=- [x] Confirmed.');
    ok('update', id, '--section', 'rules', '--target', `${spec}#${heading}`, `--text=Updated ${heading}.`);
  }
  write('README.md', '[Receipt](docs/changes/receipt-update.md:2) · [Delivery](docs/changes/delivery-update.md#checks)\n');
  write('interrupt-batch.mjs', String.raw`
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const original = fs.renameSync;
fs.renameSync = function (source, target) {
  original(source, target);
  if (String(target).replaceAll('\\', '/').endsWith('/2026-12-10-receipt-update.md')) process.kill(process.pid, 'SIGKILL');
};
syncBuiltinESMExports();
`);
  const flags = ['archive', ...ids, '--date', date];
  const before = snapshot();
  const preview = JSON.parse(ok(...flags, '--preview', '--json'));
  assert.equal(preview.ready, true);
  assert.deepEqual(preview.changes.map(({ id, status }) => [id, status]), ids.map((id) => [id, 'ready']));
  assert.deepEqual(preview.conflicts, []);
  assert.equal(preview.specChanges.length, 1);
  assert.match(preview.specChanges[0].diff, /\+Updated receipt\.[\s\S]*\+Updated delivery\./);
  assert.deepEqual(snapshot(), before);

  const originalSpec = read(spec);
  write(spec, originalSpec.replace('Old delivery.', 'New baseline after preview.'));
  const edited = snapshot();
  fail(/rules changed since/, ...flags);
  assert.deepEqual(snapshot(), edited);
  write(spec, originalSpec);

  const interrupted = spawnSync(process.execPath, ['--import', './interrupt-batch.mjs', cli, ...flags],
    { cwd: root, encoding: 'utf8' });
  assert.ifError(interrupted.error);
  assert.notEqual(interrupted.status, 0);
  const entries = JSON.parse(read('.isw-journal.json')).entries.map(({ path }) => path);
  assert.ok(ids.every((id) => entries.includes(`docs/changes/archive/${date}-${id}.md`)));
  ok('recover');
  assert.deepEqual(snapshot(), before);

  const archived = JSON.parse(ok(...flags, '--json'));
  assert.deepEqual(archived.changes.map(({ id, status }) => [id, status]), ids.map((id) => [id, 'archived']));
  assert.match(read(spec), /Updated receipt\.[\s\S]*Updated delivery\./);
  assert.match(read('README.md'), /archive\/2026-12-10-receipt-update\.md:2.*archive\/2026-12-10-delivery-update\.md#checks/);
  assert.match(read(`docs/changes/archive/${date}-receipt-update.md`), /\(2026-12-10-delivery-update\.md#checks\)/);
  assert.equal(parseYaml(read('.hasw/config.yaml')).routes['receipt-audit'].history, `docs/changes/archive/${date}-receipt-update.md#checks`);
  const done = snapshot();
  assert.ok(JSON.parse(ok(...flags, '--json')).changes.every(({ alreadyArchived }) => alreadyArchived));
  assert.deepEqual(snapshot(), done);
  ok('check');
});

test('batch preview explains overlapping sections, unfinished cards and missing IDs without writing', (t) => {
  const { ok, run, fail, write, snapshot } = project(t);
  const spec = 'docs/spec.md';
  write(spec, '# Behavior\n\n## Rules\n\n### Receipt\n\nOld receipt.\n');
  ok('init');
  for (const id of ['rule-update', 'receipt-update', 'unfinished']) ok('new', id);
  for (const id of ['rule-update', 'receipt-update']) ok('update', id, '--section', 'acceptance', '--text=- [x] Confirmed.');
  ok('update', 'rule-update', '--section', 'rules', '--target', `${spec}#rules`, '--text=### Receipt\n\nFirst edit.');
  ok('update', 'receipt-update', '--section', 'rules', '--target', `${spec}#receipt`, '--text=Second edit.');
  const ids = ['rule-update', 'receipt-update', 'unfinished', 'missing'];
  const before = snapshot();
  const preview = JSON.parse(ok('archive', ...ids, '--preview', '--json'));
  assert.equal(preview.ready, false);
  assert.deepEqual(preview.conflicts, [{ path: spec, ids: ids.slice(0, 2), targets: [`${spec}#rules`, `${spec}#receipt`] }]);
  assert.match(preview.changes[2].blockers.join('\n'), /unchecked items/);
  assert.match(preview.changes[3].blockers.join('\n'), /was not found/);
  const result = run('archive', ...ids, '--json');
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).status, 'blocked');
  fail(/only once/, 'archive', 'receipt-update', 'receipt-update', '--preview');
  assert.deepEqual(snapshot(), before);
});

test('preview and archive refuse stale, overlapping or externally referenced spec edits', (t) => {
  const { ok, fail, read, write, snapshot } = project(t);
  const doc = 'docs/spec.md';
  write(doc, '# Behavior\n\n## Rules\n\n### Receipt\n\nEmail.\n\n### Fax\n\nUse a fax.\n');
  const original = read(doc);
  ok('init');
  ok('new', 'targeted-fix');
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Verified.');
  const edit = (anchor, operation, text) => ok('update', 'targeted-fix', '--section', 'rules', '--target', `${doc}#${anchor}`,
    '--operation', operation, ...(text === undefined ? [] : [`--text=${text}`]));
  edit('receipt', 'replace', 'Verified email.');
  edit('fax', 'remove');
  write(doc, original.replace('Email.', 'Send a message.'));
  const conflicts = snapshot();
  fail(/rules changed since/, 'archive', 'targeted-fix', '--preview');
  fail(/rules changed since/, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), conflicts);

  edit('receipt', 'replace', 'Send a verified message.');
  write('README.md', '[Old procedure](docs/spec.md#fax)\n');
  const broken = snapshot();
  fail(/anchor missing/, 'archive', 'targeted-fix', '--preview');
  fail(/anchor missing/, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), broken);

  write('README.md', '# Project\n');
  edit('rules', 'replace', 'A competing replacement.');
  const overlap = snapshot();
  fail(/rules updates overlap/, 'archive', 'targeted-fix', '--preview');
  fail(/rules updates overlap/, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), overlap);
});

test('accidental scenario omissions block archive and explicitly named omissions are recorded', (t) => {
  const { ok, fail, read, write, snapshot } = project(t);
  const doc = 'docs/specs/storefront/spec.md';
  const scenario = '#### Scenario: Product in stock\n\nShow it as available.';
  write(doc, '# Storefront\n\n## Requirements\n\n### Requirement: Stock availability\n\nReport stock.\n\n' + scenario + '\n');
  ok('init');
  ok('new', 'targeted-fix');
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Confirmed.');
  const replacement = 'Report stock and show the sold-out label.\n\n#### Scenario: Product sold out\n\nShow the label.';
  const stage = (...flags) => ok('update', 'targeted-fix', '--section', 'rules', '--target', `${doc}#requirement-stock-availability`,
    '--text', replacement, ...flags);
  stage();
  const before = snapshot();
  const error = /would remove scenario.*\(#scenario-product-in-stock\).*--remove-scenario scenario-product-in-stock/;
  assert.match(ok('context', 'targeted-fix', '--resume'), error);
  fail(error, 'check');
  fail(error, 'archive', 'targeted-fix', '--preview');
  fail(error, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), before);

  stage('--remove-scenario', 'scenario-product-in-stock', '--remove-scenario', 'scenario-unrelated');
  fail(/scenario-unrelated does not match a removed scenario/, 'archive', 'targeted-fix', '--preview');
  stage('--remove-scenario', '#scenario-product-in-stock');
  assert.match(ok('context', 'targeted-fix', '--section', 'rules'), /Explicit scenario removals: #scenario-product-in-stock/);
  assert.match(ok('archive', 'targeted-fix', '--preview'), /^-#### Scenario: Product in stock$/m);
  ok('check');
  ok('archive', 'targeted-fix', '--date', '2026-12-09');
  assert.match(ok('context', 'targeted-fix', '--section', 'rules'), /Explicit scenario removals: #scenario-product-in-stock/);
  assert.equal(read(closed).match(/^## Rules update$/gm)?.length, 1);
  assert.doesNotMatch(read(doc), /Product in stock/);
  assert.match(read(doc), /Product sold out/);
});

test('scenario omissions are scoped to their requirements and standalone removal stays explicit', (t) => {
  const { ok, fail, read, write } = project(t);
  const doc = 'docs/specs/catalog.md';
  const first = '### Requirement: Search\n\n#### Сценарий: Совпадение\n\nShow matching products.\n\n~~~md\n#### Scenario: Example only\n~~~';
  const second = '### Requirement: Filtering\n\n#### Сценарий: Совпадение\n\nShow filtered products.';
  write(doc, '# Catalog\n\n## Requirements\n\n' + first + '\n\n' + second + '\n');
  write('.hasw/config.yaml', stringifyYaml({ version: 1, routes: { catalog: { title: 'Catalog', rules: `${doc}#requirements` } } }));
  ok('init');
  ok('new', 'targeted-fix', '--route', 'catalog');
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Confirmed.');
  ok('update', 'targeted-fix', '--section', 'rules', '--text', first + '\n\n### Requirement: Filtering\n\nShow results.');
  fail(/would remove scenario.*#сценарий-совпадение-1/, 'archive', 'targeted-fix', '--preview');
  ok('update', 'targeted-fix', '--section', 'rules', '--text', first.replace(/\n\n~~~md[\s\S]+$/, '') + '\n\n' + second);
  assert.match(ok('archive', 'targeted-fix', '--preview'), /Example only/);
  // Discard the broad staged replacement before staging an independent removal of the second scenario.
  write(active, read(active).split('\n## Rules update\n')[0] + '\n');
  ok('update', 'targeted-fix', '--section', 'rules', '--target', `${doc}#сценарий-совпадение-1`, '--operation', 'remove');
  ok('archive', 'targeted-fix');
  assert.equal(read(doc).match(/^#### Сценарий: Совпадение$/gm)?.length, 1);
  assert.match(read(doc), /Show matching products/);
  assert.doesNotMatch(read(doc), /Show filtered products/);
});

test('JSON provides structured routes, handoffs and validation errors', (t) => {
  const { ok, run, write } = project(t, 'android');
  ok('init');
  ok('new', 'targeted-fix', '--route', 'basket-total');
  ok('update', 'targeted-fix', '--section', 'continuation', '--text', 'Next, review the acceptance test.');
  ok('update', 'targeted-fix', '--section', 'checks', '--text', 'Focused test passed.');
  const routes = JSON.parse(ok('route', '--json'));
  assert.deepEqual(routes.routes.map(({ id }) => id), ['basket-total']);
  const { route } = JSON.parse(ok('route', 'basket-total', '--json'));
  assert.equal(route.rules, 'docs/basket.md#money');
  const context = JSON.parse(ok('context', 'targeted-fix', '--resume', '--json'));
  assert.equal(context.version, 1);
  assert.equal(context.state, 'active');
  assert.equal(context.continuation, 'Next, review the acceptance test.');
  assert.equal(context.checks, 'Focused test passed.');
  assert.deepEqual(context.route, route);
  assert.equal(context.closure.status, 'blocked');
  assert.equal(context.closure.uncheckedAcceptance, 1);
  assert.equal(JSON.parse(ok('context', 'targeted-fix', '--section', 'checks', '--json')).body, context.checks);
  assert.deepEqual(JSON.parse(ok('check', '--json')), { version: 1, ok: true, checkedCards: 1, errors: [] });
  write('README.md', '[Missing](missing.md)\n');
  for (const [args, error] of [[['check'], /target missing/], [['context', 'absent'], /was not found/]]) {
    const result = run(...args, '--json');
    assert.equal(result.status, 1);
    assert.equal(result.stderr, '');
    const data = JSON.parse(result.stdout);
    assert.equal(data.ok, false);
    assert.match(data.errors.join('\n'), error);
  }
});

test('context resumes a standard OpenSpec change in place without VS Code, Git or HASW configuration', (t) => {
  const { root, ok, write, snapshot } = project(t);
  const change = 'openspec/changes/export-receipt';
  write(`${change}/proposal.md`, '## Why\n\nMake completed receipts exportable.\n');
  write(`${change}/design.md`, '## Approach\n\nReuse the existing receipt data.\n');
  write(`${change}/tasks.md`, '## Implementation\n\n- [x] Find the exporter\n- [ ] Add CSV output\n- [ ] Verify headers\n\n```md\n- [ ] Example only\n```\n');
  write(`${change}/specs/receipts/spec.md`, '## MODIFIED Requirements\n\n### Requirement: Receipt export\n\nExport MUST include CSV.\n');
  write('openspec/specs/receipts/spec.md', '# Receipts\n\n## Requirements\n\n### Requirement: Receipt export\n\nExport supports PDF.\n\n### Requirement: Retention\n\nKeep receipts for 90 days.\n');
  write('openspec/specs/unrelated/spec.md', '# Unrelated requirement\n');
  write('openspec/changes/another-change/tasks.md', '- [ ] An unrelated task\n');
  write('deny-reads.mjs', String.raw`
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const original = fs.readFileSync;
fs.readFileSync = function (path, ...args) {
  if (typeof path === 'string' && /(?:unrelated\/spec\.md|another-change\/tasks\.md|export-receipt\/(?:design|proposal)\.md)$/.test(path.replaceAll('\\', '/'))) {
    throw new Error('Unexpected context read: ' + path);
  }
  return original.call(this, path, ...args);
};
syncBuiltinESMExports();
`);
  const original = snapshot();
  const result = spawnSync(process.execPath, ['--import', './deny-reads.mjs', cli, 'context', 'export-receipt', '--resume', '--json'],
    { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const context = JSON.parse(result.stdout);
  assert.equal(context.source, 'openspec');
  assert.equal(context.version, 2);
  assert.deepEqual(context.nextTask, { path: `${change}/tasks.md`, line: 4, text: 'Add CSV output' });
  assert.equal(context.pendingTasks, 2);
  assert.deepEqual(context.closure.openItems, [context.nextTask, { path: `${change}/tasks.md`, line: 5, text: 'Verify headers' }]);
  assert.equal(Object.hasOwn(context, 'acceptance'), false);
  const [receipt] = context.specifications[0].requirements;
  assert.match(receipt.proposed, /Export MUST include CSV/);
  assert.match(receipt.current, /Export supports PDF/);
  assert.equal(result.stdout.match(/Export MUST include CSV/g)?.length, 1);
  assert.equal(result.stdout.match(/Export supports PDF/g)?.length, 1);
  assert.doesNotMatch(result.stdout, /Retention|Unrelated/);
  const originalTexts = /Export MUST include CSV[\s\S]+Export supports PDF/;
  const resume = ok('context', 'export-receipt', '--resume');
  assert.match(resume, originalTexts);
  assert.ok(resume.includes(`- [ ] Verify headers (${change}/tasks.md:5)`));
  const section = JSON.parse(ok('context', 'export-receipt', '--section', 'requirements', '--json'));
  assert.equal(section.version, 1);
  assert.match(section.body, originalTexts);
  assert.ok(context.sources.some(({ path, reason }) => path === 'openspec/specs/receipts/spec.md' && reason === 'current-spec'));
  assert.match(ok('context', 'export-receipt', '--section', 'design'), /Reuse the existing receipt data/);
  assert.deepEqual(snapshot(), original);

  write(`${change}/verification.md`, 'Existing evidence from the prior session.\n');
  write('deny-compact-reads.mjs', String.raw`
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const original = fs.readFileSync;
fs.readFileSync = function (path, ...args) {
  if (typeof path === 'string' && /(?:receipts\/spec\.md|verification\.md)$/.test(path.replaceAll('\\', '/'))) {
    throw new Error('Compact resume read a full artifact: ' + path);
  }
  return original.call(this, path, ...args);
};
syncBuiltinESMExports();
`);
  const lean = spawnSync(process.execPath, ['--import', './deny-compact-reads.mjs', cli, 'status', 'export-receipt', '--json'],
    { cwd: root, encoding: 'utf8' });
  assert.equal(lean.status, 0, lean.stderr);
  const compact = JSON.parse(lean.stdout);
  assert.equal(compact.compact, true);
  assert.deepEqual(compact.closure.openItems, context.closure.openItems);
  assert.equal(Object.hasOwn(compact, 'specifications'), false);
  assert.equal(Object.hasOwn(compact, 'checks'), false);
  assert.ok(compact.sources.some(({ reason }) => reason === 'change-delta'));
  const verification = JSON.parse(ok('verify', 'export-receipt', '--json'));
  assert.equal(verification.checks, 'Existing evidence from the prior session.');
  assert.equal(verification.criteria.length, 3);

  ok('init');
  assert.equal(JSON.parse(ok('context', 'export-receipt', '--resume', '--json')).routes[0].reason, 'changed-spec');
  mkdirSync(join(root, 'openspec/changes/archive'));
  renameSync(join(root, change), join(root, 'openspec/changes/archive/2026-12-09-export-receipt'));
  const archived = JSON.parse(ok('context', 'export-receipt', '--resume', '--json'));
  assert.equal(archived.state, 'completed');
  assert.equal(archived.updated, '2026-12-09');
  assert.equal(archived.specifications[0].specPath, null);
  assert.deepEqual(archived.closure.openItems, []);
  assert.match(ok('route', 'change-export-receipt'), /History: openspec\/changes\/archive\/2026-12-09-export-receipt/);
  ok('check');
});

const externalId = 'stock-label';
const externalChange = `openspec/changes/${externalId}`;
const externalSpec = 'openspec/specs/storefront/spec.md';
const externalDelta = `${externalChange}/specs/storefront/spec.md`;
const sharedArchiveLock = 'openspec/changes/archive/.openspec-archive.lock';
const requirement = (name, description, scenarioName) =>
  `### Requirement: ${name}\n\nThe storefront SHALL ${description}.\n\n#### Scenario: ${scenarioName}\n\n- WHEN this case occurs\n- THEN the storefront follows the requirement\n`;

test('both kinds of HASW archive honor the OpenSpec lock and recovery leaves foreign claims alone', (t) => {
  const { root, ok, fail, read, write, snapshot } = project(t);
  write(`${externalChange}/.openspec.yaml`, 'skip_specs: true\n');
  write(`${externalChange}/tasks.md`, '- [x] Verify the tool update\n');
  ok('init');
  ok('new', 'targeted-fix');
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Verified.');
  const foreign = JSON.stringify({ pid: process.pid, nonce: 'held-by-openspec' });
  write(sharedArchiveLock, foreign);
  const original = snapshot();
  fail(/OpenSpec archive lock is busy/, 'archive', 'targeted-fix');
  fail(/OpenSpec archive lock is busy/, 'archive', externalId);
  fail(/OpenSpec archive lock is busy/, 'check', externalId);
  fail(/OpenSpec archive lock is busy/, 'context', 'targeted-fix', '--resume');
  fail(/OpenSpec archive lock is busy/, 'update', externalId, '--section', 'plan', '--text=- [x] Verified');
  fail(/OpenSpec archive lock is busy/, 'archive', externalId, '--preview');
  assert.equal(ok('recover'), 'No interrupted HASW write.');
  assert.equal(read(sharedArchiveLock), foreign);
  assert.deepEqual(snapshot(), original);

  rmSync(join(root, sharedArchiveLock));
  ok('archive', 'targeted-fix', '--date', '2026-12-09');
  assert.ok(!existsSync(join(root, sharedArchiveLock)));
  ok('archive', externalId, '--date', '2026-12-09');
  assert.ok(!existsSync(join(root, sharedArchiveLock)));
});

test('HASW validates and archives a standard OpenSpec task in native files by the same ID', (t) => {
  const { root, ok, fail, write, read, snapshot } = project(t);
  const availability = requirement('Availability', 'show availability', 'Item in stock');
  const renamed = requirement('Stock shown', 'show live inventory', 'Stock shown');
  const disposable = requirement('Legacy badge', 'show legacy badge', 'Legacy stock');
  const baseline = '# Storefront\n\n## Purpose\n\nExplain the storefront stock display.\n\n## Requirements\n\n' +
    availability + '\n' + renamed + '\n' + disposable + '\n## Background\n\nKeep this reference.\n';
  write(externalSpec, baseline.replace(/\n/g, '\r\n'));
  write('openspec/config.yaml', 'schema: spec-driven\n');
  write(`${externalChange}/tasks.md`, '- [ ] Update storefront\n');
  write(`${externalChange}/proposal.md`, '# Existing proposal\n');
  write(`${externalChange}/design.md`, '# Existing design\n');
  write(`${externalChange}/diagram.bin`, '\0binary artifact');
  write('openspec/specs/other/spec.md', '# Unrelated\n');
  write('openspec/changes/other-change/tasks.md', '- [ ] Other\n');
  write(externalDelta, '## MODIFIED Requirements\n\n' + requirement('Availability', 'show a sold-out label', 'Sold out'));
  const invalid = snapshot();
  fail(/omits scenario.*Item in stock/, 'check', externalId);
  fail(/omits scenario.*Item in stock/, 'archive', externalId, '--preview');
  fail(/omits scenario.*Item in stock/, 'archive', externalId);
  assert.deepEqual(snapshot(), invalid);

  write(externalDelta, [
    '## RENAMED Requirements\n\n- FROM: `### Requirement: Stock shown`\n- TO: `### Requirement: On-hand stock`',
    '## MODIFIED Requirements\n\n' + requirement('On-hand stock', 'show exact quantities', 'Stock shown').trimEnd(),
    '## REMOVED Requirements\n\n- `### Requirement: Legacy badge`',
    '## ADDED Requirements\n\n' + requirement('Restock alert', 'show a restock alert', 'Alert signup').trimEnd(),
  ].join('\n\n') + '\n');
  write(`${externalChange}/specs/cart/spec.md`, '## ADDED Requirements\n\n' + requirement('Waitlist', 'show a waitlist', 'Waiting'));
  const checked = JSON.parse(ok('check', externalId, '--json'));
  assert.equal(checked.results[0].valid, true);
  assert.equal(checked.results[0].ready, false);
  const pending = JSON.parse(ok('archive', externalId, '--preview', '--json'));
  assert.equal(pending.ready, false);
  assert.ok(pending.specChanges.some(({ path, operation }) => path === 'openspec/specs/cart/spec.md' && operation === 'added'));
  fail(/unchecked task/, 'archive', externalId);
  ok('update', externalId, '--section', 'plan', '--text=- [x] Update storefront');
  ok('update', externalId, '--section', 'continuation', '--text=Ready for review.');
  ok('update', externalId, '--section', 'checks', '--text=Storefront tests passed.');
  const handoff = JSON.parse(ok('context', externalId, '--resume', '--json'));
  assert.match(handoff.continuation, /Ready for review/);
  assert.equal(handoff.checks, 'Storefront tests passed.');
  write('deny-unrelated.mjs', String.raw`
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const original = fs.readFileSync;
fs.readFileSync = function (path, ...args) {
  if (typeof path === 'string' && /(?:other\/spec\.md|other-change\/tasks\.md|stock-label\/(?:proposal|design)\.md)$/.test(path.replaceAll('\\', '/'))) {
    throw new Error('Unexpected context read: ' + path);
  }
  return original.call(this, path, ...args);
};
syncBuiltinESMExports();
`);
  const beforeArchive = snapshot();
  for (const args of [['check', externalId], ['archive', externalId, '--preview']]) {
    const check = spawnSync(process.execPath, ['--import', './deny-unrelated.mjs', cli, ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(check.status, 0, check.stderr);
  }
  assert.deepEqual(snapshot(), beforeArchive);

  const { destination } = JSON.parse(ok('archive', externalId, '--date', '2026-12-09', '--json'));
  assert.equal(destination, `openspec/changes/archive/2026-12-09-${externalId}`);
  assert.equal(read(`${destination}/diagram.bin`), '\0binary artifact');
  assert.equal(read(`${destination}/design.md`), '# Existing design\n');
  const published = read(externalSpec);
  assert.doesNotMatch(published, /(?<!\r)\n|Legacy badge|Requirement: Stock shown/);
  assert.ok(published.includes(availability.replace(/\n/g, '\r\n')));
  assert.match(published, /Requirement: On-hand stock[\s\S]+show exact quantities[\s\S]+Requirement: Restock alert[\s\S]+## Background\r\n\r\nKeep this reference/);
  assert.match(read('openspec/specs/cart/spec.md'), /Requirement: Waitlist/);
  assert.equal(JSON.parse(ok('context', externalId, '--resume', '--json')).path, destination);
  assert.equal(JSON.parse(ok('archive', externalId, '--json')).alreadyArchived, true);
  ok('check', externalId);
});

test('OpenSpec retirement needs opt-in and interruption restores both specs and the original folder', (t) => {
  const { root, read, write, ok, fail, snapshot } = project(t);
  write(`${externalChange}/tasks.md`, '- [x] Retire stock display\n');
  write(externalSpec, '# Storefront\n\n## Requirements\n\n' + requirement('Stock display', 'show stock', 'Stock visible'));
  write(externalDelta, '## REMOVED Requirements\n\n### Requirement: Stock display\n');
  fail(/retire_capabilities: true/, 'archive', externalId, '--preview');
  write(`${externalChange}/.openspec.yaml`, 'schema: spec-driven\nretire_capabilities: true\n');
  assert.equal(JSON.parse(ok('archive', externalId, '--preview', '--json')).specChanges[0].operation, 'removed');
  write('interrupt-move.mjs', String.raw`
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const original = fs.unlinkSync;
fs.unlinkSync = function (path) {
  original(path);
  if (String(path).replaceAll('\\', '/').endsWith('/openspec/specs/storefront/spec.md')) process.kill(process.pid, 'SIGKILL');
};
syncBuiltinESMExports();
`);
  const baseline = snapshot();
  const interrupted = spawnSync(process.execPath, ['--import', './interrupt-move.mjs', cli, 'archive', externalId, '--date', '2026-12-09'],
    { cwd: root, encoding: 'utf8' });
  assert.ifError(interrupted.error);
  assert.notEqual(interrupted.status, 0);
  assert.equal(interrupted.stderr, '');
  const journal = JSON.parse(read('.isw-journal.json'));
  assert.ok(journal.move);
  assert.equal(journal.sharedArchive, true);
  const ownClaim = read(sharedArchiveLock);
  assert.equal(JSON.parse(ownClaim).owner, 'isw');
  fail(/Run hasw recover/, 'context', externalId, '--resume');
  write(sharedArchiveLock, JSON.stringify({ pid: process.pid, nonce: 'other-archive' }));
  const foreignActive = snapshot();
  fail(/OpenSpec archive lock is busy/, 'recover');
  assert.deepEqual(snapshot(), foreignActive);
  write(sharedArchiveLock, ownClaim);
  assert.match(ok('recover'), /and the change folder/);
  assert.deepEqual(snapshot(), baseline);
  ok('archive', externalId, '--date', '2026-12-09');
  assert.ok(!Object.keys(snapshot()).includes(join(root, externalSpec)));

  write('openspec/changes/tooling-update/.openspec.yaml', 'skip_specs: true\n');
  write('openspec/changes/tooling-update/tasks.md', '- [x] Verify build tooling\n');
  assert.match(ok('archive', 'tooling-update'), /Archived: openspec\/changes\/archive/);
});

test('a killed archive and a killed recovery can be rolled back without overwriting a later edit', (t) => {
  const { root, ok, fail, read, write, snapshot } = project(t, 'android');
  const doc = 'docs/basket.md';
  ok('init');
  ok('new', 'targeted-fix', '--route', 'basket-total');
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text=- [x] Verified.');
  ok('update', 'targeted-fix', '--section', 'rules', '--text', 'Use a single currency per basket.');
  write('interrupt.mjs', String.raw`
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const original = fs.renameSync;
fs.renameSync = function (source, target) {
  original(source, target);
  if (String(target).replaceAll('\\', '/').endsWith('/docs/basket.md')) process.kill(process.pid, 'SIGKILL');
};
syncBuiltinESMExports();
`);
  const original = snapshot();
  function interrupt(...args) {
    const result = spawnSync(process.execPath, ['--import', './interrupt.mjs', cli, ...args], { cwd: root, encoding: 'utf8' });
    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.equal(result.stderr, '');
  }
  interrupt('archive', 'targeted-fix', '--date', '2026-12-09');
  const changed = read(doc);
  assert.match(changed, /Use a single currency/);
  assert.ok(JSON.parse(read('.isw-journal.json')).entries.some(({ path }) => path === doc));
  fail(/Run hasw recover/, 'check');
  write(doc, `${changed}\nExternal edit.\n`);
  const conflict = snapshot();
  fail(/changed outside the interrupted write/, 'recover');
  assert.deepEqual(snapshot(), conflict);
  write(doc, changed);

  interrupt('recover');
  assert.equal(read(doc), original[join(root, doc)]);
  assert.match(ok('recover'), /Recovered \d+ file/);
  assert.deepEqual(snapshot(), original);
  assert.equal(ok('recover'), 'No interrupted HASW write.');
  ok('archive', 'targeted-fix', '--date', '2026-12-09');
  ok('check');
});

test('resume shows local readiness without reading the documents checked by archive preview', (t) => {
  const { root, ok, fail, read, write, snapshot } = project(t);
  ok('init', '--locale', 'ru');
  ok('new', 'targeted-fix', '--detailed');
  const update = (section, body) => ok('update', 'targeted-fix', '--section', section, `--text=${body}`);
  const resume = () => ok('context', 'targeted-fix', '--resume');
  update('acceptance', '- [ ] Пустая корзина имеет нулевую сумму.\n- [x] Стоимость двух позиций складывается.');
  update('plan', '- [ ] Запустить целевые тесты.\n\n~~~md\n- [ ] Пример флажка в коде\n~~~\n\n<!--\n- [ ] Скрытый пункт\n-->');
  write(active, read(active).replace(/\r?\n/g, '\r\n'));
  write('README.md', '[Недостающий документ](missing.md)\n');

  const before = snapshot();
  const started = resume();
  assert.match(started, /## Закрытие\nДоработать перед архивацией\./);
  assert.match(started, /Незакрытых критериев приёмки — 1/);
  const cardLines = read(active).split('\r\n');
  const expectedOpenItems = ['Пустая корзина имеет нулевую сумму.', 'Запустить целевые тесты.']
    .map((text) => ({ path: active, line: cardLines.indexOf(`- [ ] ${text}`) + 1, text }))
    .sort((a, b) => a.line - b.line);
  const closureBlock = started.split('\n\n').find((block) => block.startsWith('## Закрытие'));
  for (const { path, line, text } of expectedOpenItems) {
    assert.ok(line > 0);
    assert.ok(closureBlock.includes(`- [ ] ${text} (${path}:${line})`));
  }
  const blocked = JSON.parse(ok('context', 'targeted-fix', '--resume', '--json')).closure;
  assert.deepEqual(blocked.openItems, expectedOpenItems);
  assert.ok(blocked.blockers.includes('[ ] Запустить целевые тесты.'));
  assert.match(started, /fill in "Требования"/);
  assert.match(started, /record verification results/);
  assert.doesNotMatch(started, /Пример флажка|Скрытый пункт|missing\.md|Готова к предпросмотру/);
  assert.doesNotMatch(ok('context', 'targeted-fix'), /## Закрытие/);
  assert.deepEqual(snapshot(), before);

  update('requirements', 'Сумма пустой корзины равна нулю.');
  update('design', 'Переиспользуем имеющуюся функцию.');
  update('plan', '- [x] Запустить целевые тесты.');
  update('acceptance', '- [x] Пустая корзина имеет нулевую сумму.');
  update('checks', 'Целевые тесты пройдены.');
  write('deny-readme.mjs', String.raw`
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const original = fs.readFileSync;
fs.readFileSync = function (path, ...args) {
  if (typeof path === 'string' && path.replaceAll('\\', '/').endsWith('/README.md')) throw new Error('README was read');
  return original.call(this, path, ...args);
};
syncBuiltinESMExports();
`);
  const broken = snapshot();
  const local = spawnSync(process.execPath, ['--import', './deny-readme.mjs', cli, 'context', 'targeted-fix', '--resume', '--json'],
    { cwd: root, encoding: 'utf8' });
  assert.equal(local.status, 0, local.stderr);
  const closure = JSON.parse(local.stdout).closure;
  assert.equal(closure.scope, 'card');
  assert.equal(closure.ready, true);
  assert.deepEqual(closure.openItems, []);
  assert.doesNotMatch(resume(), /missing\.md/);
  fail(/target missing: missing\.md/, 'archive', 'targeted-fix', '--preview');
  fail(/target missing: missing\.md/, 'archive', 'targeted-fix');
  assert.deepEqual(snapshot(), broken);

  write('README.md', '# Проект\n');
  const ready = snapshot();
  assert.match(resume(), /## Закрытие\nГотова к предпросмотру архивации\./);
  assert.deepEqual(snapshot(), ready);
  ok('archive', 'targeted-fix', '--date', '2026-12-10');
  assert.match(resume(), /## Закрытие\nВ архиве\./);
  assert.doesNotMatch(resume(), /Готова к предпросмотру/);
});

test('quoted checklist text works and archive names each remaining item', (t) => {
  const { ok, run, fail, snapshot } = project(t);
  ok('init');
  ok('new', 'targeted-fix');
  ok('update', 'targeted-fix', '--section', 'acceptance', '--text', '- [ ] Verify basket totals.');
  ok('update', 'targeted-fix', '--section', 'plan', '--text', '- [x] Reproduce the error.\n- [ ] Run focused tests.');
  assert.match(ok('context', 'targeted-fix', '--section', 'plan'), /- \[ \] Run focused tests/);

  const pending = snapshot();
  const result = run('archive', 'targeted-fix');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /complete all unchecked items/);
  assert.match(result.stderr, /- \[ \] Verify basket totals\./);
  assert.match(result.stderr, /- \[ \] Run focused tests\./);
  assert.doesNotMatch(result.stderr, /Reproduce the error/);
  assert.match(result.stderr, /hasw context targeted-fix --resume/);
  fail(/--text/, 'update', 'targeted-fix', '--section', 'checks', '--text', '--append');
  assert.deepEqual(snapshot(), pending);

  ok('update', 'targeted-fix', '--section', 'acceptance', '--text', '- [x] Verify basket totals.');
  ok('update', 'targeted-fix', '--section', 'plan', '--text', '- [x] Run focused tests.\n\nAfter archive, inspect the updated rules.');
  assert.match(ok('context', 'targeted-fix', '--resume'), /Ready for archive preview/);
  ok('archive', 'targeted-fix');
});

test('init refreshes its AGENTS.md block and preserves project instructions and code examples', (t) => {
  const { ok, read, write, snapshot } = project(t);
  const prior = [
    '# Правила проекта', '', 'Используй текущий стек.', '', '```md',
    '<!-- hasw:begin -->', 'Пример', '<!-- hasw:end -->', '```', '',
  ].join('\r\n');
  write('AGENTS.md', prior);
  ok('init', '--locale', 'ru');
  const initialized = read('AGENTS.md');
  assert.ok(initialized.startsWith(prior + '\r\n'));
  assert.match(initialized, /Для продолжения задачи по ID используй `hasw context <id> --resume`/);
  assert.doesNotMatch(initialized, /(?<!\r)\n/);
  const suffix = '\r\n## Ручная проверка\r\nДополнительное правило.';
  write('AGENTS.md', initialized.replace('Для новой задачи найди маршрут проекта', 'Устаревшая инструкция') + suffix);
  ok('init');
  assert.equal(read('AGENTS.md'), initialized + suffix);
  const unchanged = snapshot();
  assert.equal(ok('init'), 'HASW is already initialized.');
  assert.deepEqual(snapshot(), unchanged);
});

test('init puts its block outside an unclosed code fence and leaves ambiguous markers untouched', (t) => {
  const { ok, read, write, fail, snapshot } = project(t);
  const example = '# Project\n\n```md\n<!-- hasw:begin -->\n';
  write('AGENTS.md', example);
  ok('init');
  assert.match(read('AGENTS.md'), /^<!-- hasw:begin -->[\s\S]*<!-- hasw:end -->\n\n# Project/);
  assert.ok(read('AGENTS.md').endsWith(example));
  const unchanged = snapshot();
  ok('init');
  assert.deepEqual(snapshot(), unchanged);

  write('AGENTS.md', read('AGENTS.md').replace('<!-- hasw:end -->', 'Missing managed boundary'));
  const ambiguous = snapshot();
  fail(/AGENTS\.md has ambiguous HASW markers/, 'init');
  assert.deepEqual(snapshot(), ambiguous);
});
