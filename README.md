# HASW · Human-AI Spec Workflow

**Keep project decisions, acceptance criteria and verification in Git so any developer or AI agent can pick up a change by ID.**

HASW is a Node.js CLI for spec-driven development. Project routes point to the relevant specification, code and targeted check. Markdown change cards record what was agreed, what was verified and what to do next. A separate Human Specification (HSpec) can capture business rules and outcomes in language the team can review together.

[Quickstart in Russian](docs/QUICKSTART.ru.md) · [Workflow and CLI reference](docs/WORKFLOW.md) · [Benchmarks](docs/BENCHMARKS.md)

## Install

Use Node.js 24 or later. Build a package from this checkout and install it locally.

```sh
npm install
npm pack
npm install -g ./human-ai-spec-workflow-0.5.2.tgz
hasw --version
```

`npm pack` builds the CLI. For local development, use `npm run build` and run `node dist/cli.js` directly.

## Try one change

In an existing project, initialize HASW. Add a route when a change needs links to project rules, implementation and checks.

```sh
hasw init --tools opencode,codex
hasw route
hasw new improve-checkout --title "Improve checkout"
hasw context improve-checkout --resume
```

Open the Markdown card printed by `hasw new`. Fill in **Goal and scope** and **Acceptance criteria**, run the targeted tests and record their results in **Checks**. Keep **Continuation** up to date so someone can resume from the same ID. Tick the completed items before archiving.

```sh
hasw check improve-checkout
hasw archive improve-checkout --preview
hasw archive improve-checkout
```

The archive retains the ID, applies staged specification edits and updates links and registries. Use `hasw recover` if a write is interrupted. For the whole repository, run `hasw check`.

## Point a change at the right files

Routes and settings live in `.hasw/config.yaml`. For example, a route for the checkout area could look like this when the project uses these paths.

```yaml
version: 1
routes:
  checkout:
    title: Checkout
    rules: docs/specs/checkout.md#payment
    entry: src/checkout.ts
    check: test/checkout.test.ts
    command: npm run test:checkout
```

Select it with `hasw new improve-checkout --route checkout`. For integrations, `hasw context improve-checkout --resume --json` returns readiness, next steps and relevant source paths. In OpenCode, `/hasw-resume improve-checkout` uses the same project instructions. For Russian cards, start with `hasw init --locale ru`.

## Share a task between frontend and backend

With adjacent `planning`, `frontend` and `backend` checkouts, run these commands from their parent directory.

```sh
hasw --project ./planning init
hasw --project ./frontend init --store team --store-path ../planning
hasw --project ./backend init --store team --store-path ../planning
```

Run daily HASW commands from the frontend or backend directory. Both use the same change IDs and specifications from `planning`. Matching route IDs can provide separate code and test paths in each implementation repository. [Shared storage and local routes](docs/WORKFLOW.md#share-changes-across-repositories)

## Documentation and examples

- [Workflow and CLI reference](docs/WORKFLOW.md) covers profiles, YAML, staging specification changes, batch archive, recovery and JSON output.
- [Using an existing OpenSpec change](docs/WORKFLOW.md#run-an-openspec-change-in-place) covers continuing, checking and archiving a standard local `spec-driven` change by the same ID.
- [HSpec format](docs/HSPEC.md) explains linking human and technical specifications.
- [Android example](examples/android) and [Angular example](examples/angular) show routes for different stacks.
- [Benchmark results and reproduction](docs/BENCHMARKS.md) covers the comparison with OpenSpec and the archive index at 1,000 tasks.
- [Contributor guide](CONTRIBUTING.md) covers building, testing and packaging.

## Verify a checkout

```sh
npm install
npm test
```

The tests cover the CLI, including repository links, shared storage, archival validation, batching, and recovery after an interrupted write.

## License

[MIT](LICENSE)
