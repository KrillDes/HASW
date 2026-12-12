# HASW workflow reference

Start with the [repository quickstart](../README.md) to install the CLI.

## Work in a project

```sh
hasw init
```

Run `hasw route` to see routes found by `init`. Add or refine project-specific routes in `.hasw/config.yaml` using the example below.

```sh
hasw route
hasw route basket-total
hasw hspec basket-total
hasw new preserve-basket-total --route basket-total --title "Preserve the basket total"
hasw status preserve-basket-total
hasw verify preserve-basket-total
hasw check
```

For a local fix, use the route to open the code and its targeted check. For a substantial change, record the scope, decisions, and observable acceptance criteria in one card. As you work, keep **Continuation** current with the next action, last verified result, and any blocker. Before running `hasw archive preserve-basket-total`, update the relevant project rules, record the checks and their outcomes, and tick every required checkbox. Put optional follow-ups in prose.

### Work with both specification layers

Put HSpec and Spec in separate Markdown files. Link an HSpec area to one or more technical headings on a `Spec:` line. Give a route an optional `hspec` path or section, and open it with `hasw hspec <route-id>` when the change needs human review. Technical handoff skips HSpec contents. Spec-only changes can leave HSpec alone, while changes to behavior or a significant trade-off can update both layers in one archive preview. [HSpec format and example](HSPEC.md)

### Use existing project documentation

`hasw init` looks for Markdown in `adr` or `adrs`, `decisions`, `architecture-decisions`, `spec` or `specs`, and `changes` directories. It checks the project root, common documentation directories such as `docs`, and layouts such as `docs/architecture/adr` and `openspec/specs`. ADRs and specifications become documentation routes. Existing change folders and notes, including material under `changes/archive`, become history routes. All links point to the original locations. History routes appear in `hasw route` and their source files stay outside the HASW card lifecycle. A project can link other directories explicitly in its routes.

Run `hasw init` again after adding documents. It adds routes for newly discovered paths and preserves configured routes. Discovery uses folder and file names and Markdown titles. To add precise code entry points or checks, specify those paths on the route for the task. An automatically discovered specification links to its file. Set `rules` to the specific heading before staging an update to that section.

On first setup, if another workflow occupies `docs/changes`, HASW chooses a separate directory such as `.hasw/changes` for its new cards. Projects with a configured card directory keep that directory.

### Upgrade an ISW project

Convert the old JSON configuration to `.hasw/config.yaml` by keeping the same fields and repository-relative paths. Update any Markdown links that pointed to the old configuration, then run `hasw init` at the existing project root. HASW can read existing handoff and rules metadata and legacy indexes. The card IDs, directories, and archive paths carry over. The package includes `isw` as a compatibility command for scripts that resolve it on PATH. Scripts pinned to an older tarball need to select the HASW package explicitly.

`hasw init --tools opencode,codex` refreshes agent instructions. Generated HASW commands use the `/hasw-*` names. The internal lock and recovery names and the existing JSON discriminator `source: "isw"` retain their compatibility meaning.

### Run an OpenSpec change in place

```sh
hasw context export-receipt --resume
hasw context export-receipt --resume --json
hasw update export-receipt --section plan --from completed-tasks.md
hasw check export-receipt
hasw archive export-receipt --preview
hasw archive export-receipt
```

Run these commands in a local OpenSpec project using the standard `spec-driven` schema. They work before `hasw init` and use the existing change ID and files. Resume shows the first unchecked item and compares affected requirements with the current specs. Proposal and design are available by section. If the project configures HASW routes, resume includes routes whose ID or rules file matches the change. JSON gives paths and reasons in `sources`.

`update --section plan` writes `tasks.md`. Use `scope` or `design` to edit the corresponding artifacts, or record a handoff and test results with `continuation` and `checks`. Edit spec deltas in the change's `specs` folder. `check <id>` validates that checklist and its deltas against the specifications they affect. It reports an unfinished checklist separately from invalid spec edits. Other changes and unrelated specs stay outside the lookup. Preview shows the exact spec changes before applying them.

Archive requires a completed checklist and applies OpenSpec `ADDED`, `MODIFIED`, `REMOVED`, and `RENAMED` requirements in `openspec/specs`. The original change folder moves to `openspec/changes/archive/YYYY-MM-DD-<id>/` as part of the same recoverable operation. `skip_specs: true` supports a task with no spec edits, and `retire_capabilities: true` permits an explicit removal of a capability's last requirement. The same ID still opens the archived artifacts. This workflow targets standard local layouts and scalar configuration, with custom schemas and external stores handled by OpenSpec.

To hand off a change, give the next assistant its ID. `hasw context <id> --resume` returns Continuation, acceptance criteria, and the linked route's rules, architecture, entry point, and targeted check. Link an existing card by adding `Route: <route-id>` to its metadata above the first section. The field works in both card locales. Active cards with a route must reference an ID in `.hasw/config.yaml`. Archived cards keep their route ID for historical reference even if that route is removed later.

The **Closure** block in `--resume` reads the card, linked context, and its staged rules targets. It lists unchecked items with their text and `path:line`, along with any other local blockers. When resuming an OpenSpec change, HASW shows the first open task in the handoff and lists any other open tasks below it. Card readiness means the card is ready for archive preview. Use `hasw archive <id> --preview` or `hasw check` for repository-wide validation. Acceptance test results come from the checks recorded for the task.

Saving Continuation with `hasw update` records fingerprints of the linked route's regular files in the card. On a later `--resume`, HASW reports which of those files have changed and whether the route targets or verification command changed. Review the affected files and update the handoff after verifying the new state. The comparison covers files directly named by the route in the working copy, including uncommitted edits.

### Document the work as it happens

```sh
hasw update preserve-basket-total --section decisions --append --text "Use the existing total calculation for both screens."
hasw update preserve-basket-total --section checks --append --text "BasketTotalTest passed after the shared calculation change."
hasw update preserve-basket-total --section continuation --text "Next, verify the display formatting. BasketTotalTest passed."
hasw update preserve-basket-total --section acceptance --text "- [ ] Verify the display formatting."
```

Replace Continuation as the next action changes and append decisions and verification when they happen. For Markdown text in an argument, quote the whole value, including a leading list marker. For a file or standard input, use `--from <file>` or `--from -`. Write card links relative to the card. The CLI updates the card's date on a change.

### Apply an agreed rules update at archive

If the linked route points to a Markdown heading such as `docs/basket.md#money`, save the agreed replacement body in the card.

```sh
hasw update preserve-basket-total --section rules --text "Keep totals in minor currency units. Use a single currency per basket."
hasw archive preserve-basket-total --preview
hasw archive preserve-basket-total
```

Include the full new section body and write links relative to the rules document. The target heading stays in place. Use `--from` for a longer body. HASW saves the proposal in the card and applies it together with the archive. If the target section or route changed since staging, review the changes and save the agreed body again. Edits in other sections of the rules document can proceed independently. Removing the optional Rules update section from the card discards the proposal.

For an undocumented area, add a short rules heading and link it from the route as part of the task. Normal archival works without a staged update.

Use `--target` to edit specific headings across several Markdown specifications from the same card. The default operation is `replace`, which takes the new section body. `add` takes Markdown starting with a child heading one level below the target. `remove` takes only the target and removes its section and subsections.

```sh
hasw update checkout-rules --section rules --target docs/specs/cart/spec.md#currency --from currency.md
hasw update checkout-rules --section rules --target docs/specs/checkout/spec.md#requirements --operation add --from delivery.md
hasw update checkout-rules --section rules --target docs/specs/checkout/spec.md#fax --operation remove
hasw archive checkout-rules --preview
```

The CLI saves these edits in the same optional Rules update section. Stage a target again to revise its pending edit. You can inspect the pending edits with `hasw context <id> --section rules`. Use `--preview` before closing the checklist to see the specification diff and remaining blockers. At archive, HASW recomputes the plan against the current files and applies the edits, card move, and registry updates together. Changed or overlapping target sections and broken links stop the operation before writes.

A replacement must retain the existing scenario headings in their scope. This includes `Scenario:`, `Scenario Outline:`, and `Сценарий:` headings. A blocked preview names the missing Markdown heading and its anchor. To remove just that scenario, stage `--operation remove` against the scenario heading. If the same edit also replaces its parent section, pass `--remove-scenario` for each intended removal. The CLI records the exact anchors in the existing Rules update section and reports an error if an anchor does not match a removal.

```sh
hasw update checkout-rules --section rules --target 'docs/specs/checkout/spec.md#requirement-stock-availability' --from availability.md --remove-scenario scenario-product-in-stock
hasw archive checkout-rules --preview
```

### Detailed changes

```sh
hasw new checkout-redesign --detailed --title "Redesign checkout"
hasw context checkout-redesign
hasw context checkout-redesign --section design
```

The detailed profile adds **Requirements**, **Design**, and **Implementation plan** inside the same card. Document the expected behavior and edge cases, the architectural decisions and trade-offs, and the steps with their targeted checks. Use checkboxes for work due before archive and prose for the archive step and later verification. Archiving a detailed card requires content in all three sections and a recorded result in **Checks**. The card keeps its ID and remains accessible by section after archiving.

Section keys are `continuation`, `scope`, `requirements`, `design`, `plan`, `decisions`, `acceptance`, `checks`, and `rules`. The keys work with both card locales. The default context stays focused on the handoff as the card accumulates details.

Define a named profile in `.hasw/config.yaml` when a project needs a different review process. For example, `profiles: { review: { required: [decisions, checks] } }` adds a `review` profile. Select it with `hasw new <id> --profile review`. The required sections must contain work or evidence before archive. Valid section names are `requirements`, `design`, `plan`, `decisions`, and `checks`. The built-in `--detailed` profile still works.

### Work across assistants

Use `hasw guide` to give any assistant the same project workflow. `hasw init` adds short HASW instructions to `AGENTS.md` that point to the guide, routes, and the resume command. On repeat runs HASW refreshes its block between `hasw:begin` and `hasw:end` while preserving project instructions outside it.

Run `hasw init --tools opencode,codex` to install the shared HASW skill. OpenCode also gets `/hasw-explore`, `/hasw-propose`, `/hasw-resume`, `/hasw-verify`, and `/hasw-archive`. For example, use `/hasw-resume preserve-basket-total` in a fresh session. The generated files call `hasw instructions` for the selected action. Add optional action-specific guidance in `.hasw/config.yaml`, for example `guidance: { verify: "Run the contract tests before closing." }`. Repeating `init` refreshes managed files and preserves existing commands authored outside HASW.

`hasw verify <id>` gathers checklist items with file and line references, links to the route and relevant artifacts, and recorded verification notes. The agent uses these inputs to review implementation and test evidence against each criterion. Use `hasw check <id>` for targeted structural and link validation, or `hasw check` for the whole project.

Use the route to establish the project stack and architecture, the card to agree on observable acceptance criteria, and the Checks section to carry verification results between assistants. Run the same acceptance checks when comparing implementations. For performance changes, record a baseline and repeat the measurement under comparable conditions. `hasw check` validates the repository's workflow data. Run application tests separately using the project's targeted check.

| Command | Behavior |
| --- | --- |
| `hasw init [--locale en\|ru] [--tools opencode,codex]` | Sets up cards and routes. Add `--store <id> --store-path <dir>` to link a shared store. |
| `hasw new <id> [--route <id>] [--title <text>] [--detailed]` | Creates a card with an optional route and updates the registries. |
| `hasw update <id> --section <key>` | Replaces an active card section or appends to it with `--append`. Supply Markdown with `--text` or `--from`. |
| `hasw context <id> [--resume \| --section <key>]` | Prints the continuation, a handoff with criteria and route, or one selected section. |
| `hasw route [id]` | Lists route names or shows the available links for a topic. |
| `hasw guide` | Prints the common workflow in the project's card language. |
| `hasw hspec <route-id> [--json]` | Opens the selected HSpec and exposes its technical references in JSON. |
| `hasw status <id> [--json]` | Shows the compact handoff and readiness. |
| `hasw list [--archive] [--all] [--json]` | Lists changes from the HASW registries and OpenSpec directories. |
| `hasw instructions <action> [id] [--json]` | Prints the selected workflow and project guidance. |
| `hasw verify <id> [--json]` | Shows criteria, recorded evidence and the targeted check for review. |
| `hasw stores [--json]` | Lists configured local stores. |
| `hasw index` | Regenerates the registries after changes to card titles or states. |
| `hasw check [id]` | Checks the HASW project or validates a selected HASW or OpenSpec change. |
| `hasw archive <id> [<id> ...] [--date YYYY-MM-DD] [--preview] [--json]` | Previews or archives one change or a batch of HASW cards. |
| `hasw recover` | Rolls back an interrupted multi-file HASW write after its process stops. |

### Archive several HASW cards together

Supply the card IDs in the desired order. Preview the batch, then run the same command without `--preview` to apply it.

```sh
hasw archive receipt-update delivery-update --preview
hasw archive receipt-update delivery-update
```

The preview lists each card and its destination and combines staged specification edits into a single diff per file. HASW reports overlapping edits with both card IDs and the affected headings. Disjoint edits within the same document can proceed together. An unfinished card, missing ID, stale edit, conflicting edit, or broken link blocks the batch. Already archived IDs are reported and skipped.

The write rebuilds the plan under one exclusive lock, updates cross-references and both registries once, and records the batch in one recovery journal. Run `hasw recover` after an interrupted write to restore the batch. Batch mode takes native HASW card IDs. Archive an OpenSpec change using a single ID.

For native cards, HASW reuses archive metadata and links from a local cache in `.hasw/cache/`. Preview and archive check archived files against the cache and read changed files and cards whose links need updating. A successful `hasw new`, `hasw index` or archive refreshes the cache. An empty or damaged cache is rebuilt from the Markdown files. Git ignores the cache, and a full `hasw check` reads the project files directly.

Use `--preview --json` to get `ready`, ordered `changes`, `conflicts`, `errors`, and `specChanges`. A blocked preview returns `ready: false`. An attempt to write a blocked batch exits with status 1. In OpenCode, `/hasw-archive receipt-update delivery-update` uses the same flow after refreshing the generated instructions with `hasw init`.

### JSON for OpenCode and other integrations

```sh
hasw context checkout-rules --resume --json
hasw route checkout --json
hasw check --json
hasw archive checkout-rules --preview --json
```

With `--json`, the CLI writes one object to stdout with `version` and `ok`. Failures return exit code 1 and an `errors` array. Resume includes `continuation`, `checks`, `route`, `changedSinceHandoff`, and `closure` with `status`, `ready`, `blockers`, and `openItems`. Each open item contains `path` relative to the repository root, a one-based `line`, and `text`. The JSON field `closure.scope` is `card` for HASW and `external` for OpenSpec.

A successful `context --resume --json` response for an OpenSpec change uses `version: 2` and puts the current and proposed requirements in `specifications[].requirements[]`. In version 1 the OpenSpec response also repeated that text in `acceptance`. Native HASW cards continue to return `acceptance` in version 1. Other JSON responses use version 1, including `context --section requirements --json` for a formatted requirements section. A successful preview can have `ready: false` when it computes a spec diff for a card with open work.

Use `--resume --compact --json` or `status --json` for a session handoff with the route, open items and source paths. Full criteria, spec deltas and evidence remain available by requesting their sections. The compact OpenSpec handoff locates spec files without loading their contents.

### Select another project root

Run `hasw --project <directory> status <id>` to select a checkout explicitly. Add local directories to `.hasw/config.yaml` with `stores: { platform: ../platform-planning }` to use commands such as `hasw --store platform list`. Relative paths are resolved against the repository containing that configuration. Each store uses its own workflow files and locks. A store can be an HASW checkout or a standard local OpenSpec checkout.

### Share changes across repositories

Use one ordinary HASW checkout for shared cards, indexes, contracts and HSpec. Keep the implementations in their own repositories. With sibling `planning`, `frontend`, and `backend` checkouts, run these commands from their parent directory:

```sh
hasw --project ./planning init
hasw --project ./frontend init --store team --store-path ../planning
hasw --project ./backend init --store team --store-path ../planning
```

The link is saved as `store: team` and `stores: { team: ../planning }` in each member's configuration. From either member directory, ordinary change, specification and archive commands now use the same planning checkout. One member can run `hasw new orders-api --route orders`; the other can run `hasw status orders-api`. Both can record evidence, stage contract updates, and preview the same archive. All writes in that checkout use its existing lock and recovery journal.

Define the `orders` route with `rules` and optional `hspec` in planning. Use the same route ID in each member to add local `entry`, `architecture`, `check`, and `command` fields. For example, the frontend can use `src/orders.ts` and the backend `src/Orders.kt`. Shared cards and specs use store-relative links. JSON gives the shared checkout as `root`, the caller as `memberRoot`, and the checkout for each route field as `routeRoots`.

Link each member directly to an initialized planning checkout. `hasw stores` shows the binding. An explicit `--store <id>` or `--project <dir>` selects its target directly; `hasw --project . list` accesses an existing local workflow. Use ordinary Git commits and merges to share the planning repository across machines. The HASW lock coordinates processes using the same checkout.

## Configure routes

Edit `.hasw/config.yaml` in the repository. The paths in the configuration are relative to the repository root.

```yaml
version: 1
locale: en
guidance:
  verify: |
    Run the targeted check.
    Record the result on the card.
routes:
  basket-total:
    title: Basket total
    rules: docs/basket.md#money
    architecture: docs/basket.md#architecture
    entry: app/src/main/java/example/BasketTotal.kt
    hspec: docs/hspec/basket.md#basket-total-policy
    check: app/src/test/java/example/BasketTotalTest.kt
    command: ./gradlew :app:testDebugUnitTest --tests example.BasketTotalTest
```

Routes need a title and at least one project-relative link. Point `rules` at the relevant behavior, `architecture` at decisions or conventions, `entry` at the code, `check` at the targeted verification, and `history` at material from a previous or parallel workflow. The optional `command` is displayed for the developer or agent to run.

- `locale` selects English (`en`, default) or Russian (`ru`) card labels.
- `changes` defaults to `docs/changes`. The working file is `<id>.md` and the archived file is `archive/YYYY-MM-DD-<id>.md` within that directory.
- `linkScope` defaults to `["docs", "README.md", "AGENTS.md"]`. Include other Markdown files or directories if they link to cards. Cards, registries, the template, and route targets are always included in validation.
- Customize `_TEMPLATE.md` with `{{title}}`, `{{id}}`, or `{{date}}` while keeping the required sections and metadata for the chosen locale.

Commit the configuration, cards, and generated registries. Add `hasw check` to CI to catch stale registries and broken local links. The link checker handles Markdown inline links, images, reference definitions, heading anchors, and source line links such as `src/app.ts:42`. It leaves remote URLs and link examples in fenced code alone.

Run `context`, `route`, `check`, and `archive --preview` in separate terminals to read in parallel. HASW writes take exclusive access to the checkout. If a read or write is already holding incompatible access, retry once it finishes.

In a checkout with `openspec/changes`, HASW archive operations and edits to OpenSpec change artifacts use the OpenSpec archive lock at `openspec/changes/archive/.openspec-archive.lock`. A second archive fails before writing when either CLI holds that lock. HASW requests a retry if an OpenSpec archive is active or the archive directory changes during a read.

Before changing several files, HASW saves a local rollback journal. After an interrupted write, run `hasw recover` and retry the original command. Recovery checks the affected files first and stops if it finds a later edit. It clears an abandoned shared archive lock that belongs to HASW after restoring the write. Keep `.isw.lock`, `.isw-journal.json`, `.isw-read-*.lock`, `.isw-recover-*.lock`, and `.openspec-archive.lock` out of commits.

## Examples

The [Android example](../examples/android) includes a complete [HSpec](../examples/android/docs/hspec/basket.md) linked to its [technical rules](../examples/android/docs/basket.md). The [Angular example](../examples/angular) demonstrates adoption with an existing technical layer.

The [door interaction pilot](../benchmarks/door-handoff) records a two-model handoff with the earlier ISW releases and OpenSpec using the same C# acceptance scenarios.
