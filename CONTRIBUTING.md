# Contributing to HASW

Use Node.js 22.20.0 or later in the 22.x series, or Node.js 24 or later. Run these commands from the repository root.

```sh
npm install
npm test
```

`src/` contains the TypeScript sources. The build writes the runnable CLI to `dist/`. The workflow tests use temporary projects, and `examples/` contains small Android and Angular fixtures. Put cross-project behavior in the CLI and keep project-specific paths and checks in YAML routes.

For a workflow bug, include the command, expected result and a small fixture or reproduction. Run the relevant CLI commands against the fixture and update the workflow reference when public behavior changes.

## Packaging

```sh
npm test
npm pack
```

Run `npm install -g ./human-ai-spec-workflow-<version>.tgz` with the tarball printed by `npm pack`. Try `hasw --version` and `hasw init` in a temporary project. Check the package contents before attaching it to a GitHub release or publishing it through the authorized npm account. [npm publishing guide](https://docs.npmjs.com/creating-and-publishing-unscoped-public-packages/)
