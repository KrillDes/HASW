#!/usr/bin/env node
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { cardPaths, sectionKeys } from './cards.js';
import { actions, agentTools, findConfig, validateId, type AgentTool } from './config.js';
import { actionInstructions } from './agent.js';
import { initRoot, Repository } from './files.js';
import { guide } from './guide.js';
import { findOpenSpecRoot, openSpecChange, openSpecContext } from './openspec.js';
import { archiveOpenSpec, checkOpenSpec, updateOpenSpec } from './openspec-lifecycle.js';
import { ruleOperations } from './rules.js';
import { listChanges } from './report.js';
import { storeProject, type StoreMember } from './shared-store.js';
import { init, Workflow } from './workflow.js';

const help = `Usage: hasw [--project <directory> | --store <id>] <command>

  init [--locale en|ru] [--tools opencode,codex] [--store <id> [--store-path <dir>]]
                            Set up HASW and add optional agent commands.
  new <id> [--route <id>] [--title <text>] [--detailed | --profile <id>] [--json]
                            Create a change card and update the indexes.
  update <id> --section <key> (--text <markdown> | --from <file>) [--append]
                            Update one section of an active card. Use --from - for stdin.
  update <id> --section rules --target <file.md#heading> [--operation add|replace|remove]
                            Stage a spec edit. Supply Markdown for add or replace.
                            For a replacement, use --remove-scenario <anchor> for each intended removal.
  context <id> [--resume [--compact] | --section <key>] [--json]
                            Show continuation, a resume summary, or one section.
  route [id] [--json]       List routes or show their available project links.
  hspec <route-id> [--json] Show the linked Human Specification on demand.
  guide                     Print the HASW workflow for any developer or agent.
  instructions <action> [id ...] [--json]
                            Show instructions for ${actions.join(', ')}.
  verify <id> [--json]       Show acceptance criteria, evidence, and the targeted check.
  status <id> [--json]       Show the compact handoff and readiness.
  list [--archive | --all] [--json]
                            Find HASW and OpenSpec changes by ID.
  stores [--json]            Show project stores available through --store.
  index                     Regenerate both change indexes.
  check [id] [--json]       Validate the project or one selected change.
  archive <id> [<id> ...] [--date YYYY-MM-DD] [--preview] [--json]
                            Close changes or preview their combined specification diff.
  recover                   Restore an interrupted HASW write.

Section keys: ${sectionKeys.join(', ')}`;

function run(args: string[], cwd: string, exact: boolean) {
  const [command, ...rest] = args;
  if (args.length === 0 || command === '--help' || command === '-h') return help;
  if (command === '--version' && !rest.length) {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string;
  }
  const usage = () => { throw new Error(`Invalid arguments.\n\n${help}`); };
  if (command === 'init') {
    const { values } = parseArgs({ args: rest, options: { locale: { type: 'string' }, tools: { type: 'string' },
      store: { type: 'string' }, 'store-path': { type: 'string' } } });
    const { locale } = values;
    if (locale !== undefined && locale !== 'en' && locale !== 'ru') throw new Error('Use --locale en or --locale ru.');
    const tools = values.tools?.split(',').map((tool) => tool.trim());
    if (tools?.some((tool) => !agentTools.includes(tool as AgentTool))) {
      throw new Error(`Use --tools ${agentTools.join(',')} or select one supported tool.`);
    }
    const path = values['store-path'];
    if (path !== undefined && (values.store === undefined || !path.trim() || /[\u0000\r\n]/.test(path))) {
      throw new Error('Provide --store <id> with a nonempty --store-path <directory>.');
    }
    if (values.store !== undefined) validateId(values.store);
    return init(new Repository(exact ? cwd : initRoot(cwd)), locale, tools as AgentTool[] | undefined,
      values.store === undefined ? undefined : { id: values.store, path });
  }
  if (command === 'recover') {
    if (rest.length) return usage();
    const local = new Repository(exact ? cwd : initRoot(cwd));
    if (!exact && !local.hasPendingWrite()) {
      let found;
      try { found = findConfig(cwd); } catch { /* A damaged local config can be recovered without parsing it. */ }
      if (found?.config.store) {
        const target = storeProject(found.root, found.config, found.config.store);
        return `Shared store ${found.config.store}: ${target.root}\n${new Repository(target.root).recover()}`;
      }
    }
    return local.recover();
  }
  const configFile = findConfig(cwd, exact);
  const openSpecRoot = findOpenSpecRoot(cwd, exact ? cwd : configFile?.root);
  const local = configFile && (!openSpecRoot || configFile.root === openSpecRoot) ? configFile : undefined;
  const storeId = !exact && !['stores', 'guide', 'instructions'].includes(command) ? local?.config.store : undefined;
  const member: StoreMember | undefined = storeId && local ? { ...local, root: realpathSync(local.root), id: storeId } : undefined;
  const found = member ? storeProject(member.root, member.config, member.id) : local;
  const projectRoot = found?.root ?? openSpecRoot;
  if (!projectRoot) throw new Error('No HASW or OpenSpec project found. Run hasw init at the project root.');
  const repo = new Repository(projectRoot);
  const workflow = found ? new Workflow(repo, found.config, found.text, found.name, member) : undefined;
  const output = runProject(command, rest, repo, workflow, found, usage);
  if (!member) return output;
  return typeof output === 'string' ? `Shared store ${member.id}: ${repo.root}\n${output}` :
    { ...output, root: repo.root, memberRoot: member.root, store: member.id };
}

function runProject(command: string, rest: string[], repo: Repository, workflow: Workflow | undefined,
  found: ReturnType<typeof findConfig>, usage: () => never) {
  const native = () => {
    if (!workflow) throw new Error('No HASW configuration found. Run hasw init at the project root for native HASW cards.');
    return workflow;
  };
  const isOpenSpec = (changeId: string) => {
    if (!workflow) return true;
    validateId(changeId);
    const paths = cardPaths(repo, workflow.project, changeId);
    const external = openSpecChange(repo, changeId, paths.length === 0);
    if (external && paths.length) throw new Error(`Change "${changeId}" exists in both HASW and OpenSpec.`);
    return Boolean(external);
  };
  if (command === 'context' || command === 'verify' || command === 'status') {
    const { positionals, values } = parseArgs({
      args: rest, allowPositionals: true,
      options: { resume: { type: 'boolean' }, compact: { type: 'boolean' }, section: { type: 'string' }, json: { type: 'boolean' } },
    });
    if (positionals.length !== 1) return usage();
    if (command !== 'context' && (values.resume || values.section !== undefined || values.compact)) return usage();
    if (values.resume && values.section !== undefined) throw new Error('Use either --resume or --section.');
    if (values.compact && !values.resume) throw new Error('--compact requires --resume.');
    const section = sectionKeys.find((key) => key === (values.section ?? 'continuation'));
    if (!section) throw new Error(`Unknown section "${values.section}". Use ${sectionKeys.join(', ')}.`);
    const changeId = positionals[0];
    const verifying = command === 'verify';
    const options = { section, resume: values.resume || command !== 'context',
      compact: values.compact || command === 'status', verify: verifying, json: values.json };
    if (workflow) return workflow.context(changeId, options);
    return repo.readLocked(() => {
      const change = openSpecChange(repo, changeId);
      if (!change) throw new Error(`OpenSpec change "${changeId}" was not found.`);
      return openSpecContext(repo, changeId, change, options);
    });
  }
  switch (command) {
    case 'new': {
      const { positionals, values } = parseArgs({
        args: rest, allowPositionals: true,
        options: { route: { type: 'string' }, title: { type: 'string' }, detailed: { type: 'boolean' },
          profile: { type: 'string' }, json: { type: 'boolean' } },
      });
      if (positionals.length === 1) {
        if (values.detailed && values.profile !== undefined) throw new Error('Use either --detailed or --profile.');
        const id = positionals[0];
        const path = native().newCard(id, { ...values, profile: values.detailed ? 'detailed' : values.profile });
        return values.json ? { ok: true, id, path } : path;
      }
      break;
    }
    case 'update': {
      const args = [...rest];
      for (let i = 0; i + 1 < args.length && args[i] !== '--'; i++) {
        const value = args[i + 1];
        // A Markdown list passed as one argument can start with a dash.
        if (args[i] === '--text' && value.startsWith('-') && (/\s/.test(value) || /^-{3,}$/.test(value))) {
          args.splice(i, 2, `--text=${value}`);
        }
      }
      const { positionals, values } = parseArgs({
        args, allowPositionals: true,
        options: {
          section: { type: 'string' }, text: { type: 'string' }, from: { type: 'string' }, append: { type: 'boolean' },
          target: { type: 'string' }, operation: { type: 'string' },
          'remove-scenario': { type: 'string', multiple: true },
        },
      });
      if (positionals.length !== 1) return usage();
      const section = sectionKeys.find((key) => key === values.section);
      if (!section) throw new Error(`Provide --section with one of ${sectionKeys.join(', ')}.`);
      const { text, from } = values;
      const operation = ruleOperations.find((key) => key === (values.operation ?? 'replace'));
      if (!operation) throw new Error(`Provide --operation with one of ${ruleOperations.join(', ')}.`);
      if ((values.target !== undefined || values.operation !== undefined) && (section !== 'rules' || !values.target)) {
        throw new Error('--target and --operation require --section rules and a file.md#heading target.');
      }
      const removeScenarios = values['remove-scenario']?.map((anchor) => anchor.replace(/^#/, ''));
      if (removeScenarios && (section !== 'rules' || operation !== 'replace')) {
        throw new Error('--remove-scenario applies to a replacement staged with --section rules.');
      }
      const rules = values.target || removeScenarios ? {
        target: values.target, operation: values.target ? operation : undefined, removeScenarios,
      } : undefined;
      const changeId = positionals[0];
      const external = isOpenSpec(changeId);
      if (external && rules) throw new Error('Stage OpenSpec rule edits in the change folder’s spec delta files.');
      if (operation === 'remove') {
        if (text !== undefined || from !== undefined) throw new Error('Removal takes no --text or --from.');
        return native().updateCard(changeId, section, '', values.append, rules);
      }
      if ((text === undefined) === (from === undefined)) throw new Error('Use either --text or --from.');
      const body = text ?? readFileSync(from === '-' ? 0 : from!, 'utf8');
      return external ? updateOpenSpec(repo, changeId, section, body, values.append) :
        native().updateCard(changeId, section, body, values.append, rules);
    }
    case 'route': {
      const { positionals, values } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' } } });
      if (positionals.length <= 1) return native().route(positionals[0], values.json);
      break;
    }
    case 'hspec': {
      const { positionals, values } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' } } });
      if (positionals.length === 1) return native().humanSpec(positionals[0], values.json);
      break;
    }
    case 'guide':
      if (!rest.length) return guide(found?.config.locale ?? 'en').trimEnd();
      break;
    case 'instructions': {
      const { positionals, values } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' } } });
      const [requested, ...ids] = positionals;
      const action = actions.find((item) => item === requested);
      if (!action || (action !== 'archive' && ids.length > 1)) return usage();
      for (const id of ids) validateId(id);
      return actionInstructions(action, found?.config, ids, values.json);
    }
    case 'list': {
      const { values } = parseArgs({ args: rest, options: { archive: { type: 'boolean' }, all: { type: 'boolean' }, json: { type: 'boolean' } } });
      if (values.archive && values.all) return usage();
      const scope = values.archive ? 'archive' : values.all ? 'all' : 'active';
      return workflow ? workflow.list(scope, values.json) : repo.readLocked(() => listChanges(repo, undefined, scope, values.json));
    }
    case 'stores': {
      const { values } = parseArgs({ args: rest, options: { json: { type: 'boolean' } } });
      const stores = Object.entries(found?.config.stores ?? {}).map(([id, path]) => ({ id, path }));
      const linked = found?.config.store;
      return values.json ? { ok: true, stores, ...(linked ? { linked } : {}) } :
        stores.map(({ id, path }) => `${id} | ${path}${id === linked ? ' (linked)' : ''}`).join('\n') || 'No configured stores.';
    }
    case 'index':
      if (!rest.length) return native().index();
      break;
    case 'check': {
      const { positionals, values } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' } } });
      if (positionals.length > 1) return usage();
      const [id] = positionals;
      if (!workflow || (id !== undefined && isOpenSpec(id))) return checkOpenSpec(repo, id, values.json);
      return id === undefined ? workflow.check(values.json) : workflow.checkChange(id, values.json);
    }
    case 'archive': {
      const { positionals, values } = parseArgs({
        args: rest, allowPositionals: true,
        options: { date: { type: 'string' }, preview: { type: 'boolean' }, json: { type: 'boolean' } },
      });
      if (positionals.length === 1) return isOpenSpec(positionals[0]) ?
        archiveOpenSpec(repo, positionals[0], values.date, values.preview, values.json) :
        native().archive(positionals[0], values.date, values.preview, values.json);
      if (positionals.length > 1) return native().archiveBatch(positionals, values.date, values.preview, values.json);
      break;
    }
  }
  return usage();
}

const allArgs = process.argv.slice(2);
const [selector, selection] = allArgs;
const selected = selector === '--project' || selector === '--store';
const args = selected ? allArgs.slice(2) : allArgs;
try {
  let cwd = process.cwd();
  if (selected) {
    if (!selection || !args.length) throw new Error(`${selector} requires a value and a command.`);
    if (selector === '--store') {
      const local = findConfig(cwd);
      if (!local?.config.stores || !Object.hasOwn(local.config.stores, selection)) {
        throw new Error(`Unknown store "${selection}". Run hasw stores.`);
      }
      cwd = resolve(local.root, local.config.stores[selection]);
    } else cwd = resolve(cwd, selection);
    if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Project directory does not exist: ${cwd}.`);
    cwd = realpathSync(cwd);
  }
  const output = run(args, cwd, selected);
  if (typeof output === 'string') console.log(output);
  else {
    console.log(JSON.stringify({ version: 1, ...output }, null, 2));
    if (!output.ok) process.exitCode = 1;
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (['new', 'context', 'status', 'route', 'hspec', 'check', 'archive', 'list', 'stores', 'instructions', 'verify'].includes(args[0]) && args.includes('--json')) {
    console.log(JSON.stringify({ version: 1, ok: false, errors: message.split('\n') }, null, 2));
  } else console.error(`hasw: ${message}`);
  process.exitCode = 1;
}
