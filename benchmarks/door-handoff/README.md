# Door interaction handoff pilot

The fixture models a door transition with multiple pointer devices. It keeps the transition decision in C# and verifies it through a console runner. The runner uses a fake scene loader and can run outside the Unity Editor.

## Task

A press on the configured door requests a transition regardless of the pointer's position in the input frame. At most one transition may be requested per frame. A hover or a press elsewhere must leave the scene unchanged. Keep the destination, input contract, and scene adapter boundary intact.

The starting revision passes five of the six scenarios. It misses the press when a different pointer appears first.

## Reproduce

Use Git, Node.js 24+, the .NET 10 SDK or a newer SDK with the .NET 10 target and runtime installed, and a local installation of OpenSpec 2.3.0. Prepare two isolated copies from one Git commit.

```sh
node scripts/build.mjs
node benchmarks/door-handoff/pilot.mjs prepare trial-next /path/to/openspec/bin/openspec.js
```

From either checkout under `runs/trial-next/`, run `node ../../../pilot.mjs workflow ...` to invoke the corresponding CLI and `node ../../../pilot.mjs test` to run the common acceptance scenarios.

1. Give independent author chats the same task and the change ID `multi-pointer-door`. Have them reproduce the failure and leave a handoff in the existing workflow. Keep the application and test sources at the starting revision.
2. Start fresh chats on a different model. Give each only the change ID, its checkout, and the mechanics of the measurement. Before implementing, have the chat call `node ../../../pilot.mjs context <id>` and read any additional files via `node ../../../pilot.mjs read <paths>`. Once the next action and the last verification are clear, record them with `node ../../../pilot.mjs ready "<summary>"`.
3. Have the second chats implement the change and run the six scenarios. Independently rerun acceptance and compare the files against the original commit.

The initial lookup uses `isw context <id>` or `openspec instructions apply --change <id> --json`. The local OpenSpec setup uses its standard schema and initializes only the project files. Each `handoff-read.jsonl` records the output sent to the second chat through the measurement helper until its first actionable summary. Count the raw UTF-8 bytes, any additional file reads, and elapsed time from the first instrumented call. These measurements describe the handoff phase. Model input tokens, authoring time, and total implementation time require separate measurements.

## Trial results on 2026-12-09

Both author chats used GPT‑6.2 Sol. Fresh GPT‑6.1 Sol chats resumed with the same prompt apart from their checkout path. Both checkouts started at commit `a5608c759f95c75188e3cad7cd0b126af47eac52` and used the same six acceptance scenarios.

| Measurement | ISW 0.1.0 | OpenSpec 2.3.0 |
| --- | ---: | ---: |
| Initial lookup output | 747 bytes | 2,507 bytes |
| Additional files read before the actionable summary | 4 | 5 |
| Total measured text before the actionable summary | 7,106 bytes | 8,082 bytes |
| Elapsed time to the actionable summary | 15.089 s | 11.417 s |
| Acceptance before the change | 5/6 | 5/6 |
| Acceptance after the change | 6/6 | 6/6 |
| Workflow validation and archive | Passed | Passed |

Both second chats identified the first-pointer guard, proposed matching the door and the press on the same event, kept one scene-load call, and recovered the failed baseline check. Both implemented that predicate. The acceptance runner and project file matched the starting revision.

The ISW chat read the full card, source, project rules, and agent guide after the initial lookup. The OpenSpec chat read the proposal, spec, design, tasks, and source. ISW delivered less text in this trial, and the OpenSpec chat arrived at its actionable summary sooner. The elapsed time includes model and tool scheduling. This was one paired trial, and the measured phase exposed the initial native lookup and file reads. It did not exercise ISW's selective section lookup or OpenSpec's chat integration.

For a repeat with the linked-route handoff, use `workflow new multi-pointer-door --route door-interaction --detailed` to create the ISW card and `context multi-pointer-door --resume` for the first measured lookup. The helper records this mode's output in the same format.

A CLI smoke test on one fresh door card reproduced the failing baseline at 5/6. The three individual lookups for the continuation, acceptance criteria, and route returned 826 bytes combined. The resume summary returned the same inputs in one call and 792 bytes. This measures CLI output on the same card. It is separate from the two-model trial above.

## Repeated comparison with the resume summary

```sh
node scripts/build.mjs
node benchmarks/door-handoff/compare.mjs paired-next /path/to/openspec/bin/openspec.js
```

The setup freezes equivalent handoff facts in an ISW card and a standard OpenSpec change, then prepares three pairs of clean checkouts from one commit. The same model resumes each checkout in a fresh chat with the change ID and the measurement commands. ISW starts with `context --resume` and OpenSpec starts with `instructions apply`. The timer starts at the initial lookup. The test wrapper uses the same .NET command for both workflows with persistent build servers disabled.

Score the first recorded plan on five facts covering the affected code and first-pointer guard, matching the target and press on the same event, keeping one configured scene load per tick, the baseline result and failed secondary-pointer case, and the pending rerun. Record time from the initial lookup to that plan and to the first 6/6 acceptance result. Independently rerun acceptance, verify the original test and project files by hash, and check the archive.

### Results

The six GPT‑6.1 Sol chats started from commit `27a04e5ad4196a402d82347aa0a77ac630cb72fc`. All started at 5/6 acceptance scenarios. Each row gives elapsed seconds from the first context call.

| Pair | ISW plan | OpenSpec plan | ISW first passing run | OpenSpec first passing run |
| --- | ---: | ---: | ---: | ---: |
| 1 | 8.986 | 14.961 | 19.881 | 24.933 |
| 2 | 12.345 | 14.034 | 24.583 | 25.596 |
| 3 | 12.059 | 14.634 | 24.043 | 26.996 |
| Median | 12.059 | 14.634 | 24.043 | 25.596 |

ISW delivered 4,041 measured bytes and three additional files before the plan in each run. OpenSpec delivered 6,016 bytes and six additional files. Both recovered all 15 scored facts, passed all 18 acceptance checks across three runs, and archived every change. Independent verification reran the tests and checked each archive, and the test source and project file matched the starting revision byte for byte.

OpenSpec's strict validator flagged the placeholder Purpose section in the archived capability's main spec. The comparison setup had omitted Purpose from the initial delta, so this warning was excluded from scoring. The setup now includes a concrete Purpose for future runs. The recorded timings are from the original run.

For this scenario, ISW reached the correct plan in about 18% less median time and the first passing run in about 6% less median time. Measured text was about 33% smaller. The run measures resumption and implementation on a repeated local task using one model and the CLI interfaces. Planning from scratch, other tasks, chat integrations, and token usage are outside these measurements.

The timing and bytes above describe the resume output before the closure preview was added.

## Full cycle from a new change to updated rules

```sh
node scripts/build.mjs
node benchmarks/door-handoff/full-cycle.mjs full-cycle-next /path/to/openspec/bin/openspec.js
```

The setup creates three pairs of checkouts with identical application and test code and no active change. Each workflow starts with the same existing first-pointer rule in its native documentation. ISW uses the Pointer input section in `docs/interaction.md`. OpenSpec uses the current requirement in `openspec/specs/door-interaction/spec.md`.

Give each fresh chat the same task and have it start with `node ../../../pilot.mjs cycle-start`. It creates and plans the change, implements it, runs the shared tests, and records the results. ISW stages the replacement with `workflow update <id> --section rules`. OpenSpec stages a MODIFIED requirement in the change's delta. Both run the native archive, verify the archive and current rules, and finish with `node ../../../pilot.mjs cycle-end`. The helper records exit status and whether the archive command changed the rules file. Tool setup and the independent audit are outside the elapsed time.

Score the resulting code on the six original acceptance scenarios. Score the resulting rules on four facts covering any-pointer activation, the target and press belonging to the same event, one request per tick to the configured destination, and zero requests without a qualifying event. Check that the rules file changed during archive, the old first-pointer constraint was replaced, and the original test and project files are still identical.

### Full-cycle results on 2026-12-10

Six fresh GPT‑6.1 Sol chats used the same instructions, starting with application commit `e3a35ec6c026be92f476a126d9911ae3e72352b0`. ISW 0.1.0 and OpenSpec 2.3.0 used their native CLI workflows. The first interval starts at the successful creation command and ends when archive finishes updating the rules. The second starts with the first timed command and ends after the agent verifies the archive and published rule.

| Pair | ISW creation to archive | OpenSpec creation to archive | ISW start to verified close | OpenSpec start to verified close |
| --- | ---: | ---: | ---: | ---: |
| 1 | 70.298 s | 78.479 s | 92.256 s | 107.939 s |
| 2 | 50.656 s | 66.021 s | 71.688 s | 89.787 s |
| 3 | 56.000 s | 65.095 s | 77.673 s | 95.540 s |
| Median | 56.000 s | 66.021 s | 77.673 s | 95.540 s |

Each workflow passed all 18 acceptance checks and preserved all 12 scored facts in the updated rules across its three runs. The audit independently reran the tests, validated six archives, verified their before-and-after rules hashes, and confirmed intact test and project files. ISW preserved the Architecture section and OpenSpec preserved Purpose. The shared starting application was independently verified at 5/6. Five of the six timed chats also ran the failing baseline before completing the fix.

ISW used about 15% less median time from creation to archive and 19% less from start to verified close. Its timed runs included five unsuccessful checklist-update calls and one blocked archive attempt with an open item. All were resolved inside the measured interval. OpenSpec recorded zero unsuccessful workflow CLI calls. These results cover one local task with both workflows' default documentation methods and include agent reasoning, auxiliary calls, and test execution.

After the CLI fix, all five original checklist-update argument lists succeeded when replayed. The blocked archive replay now reports the exact open item and points to the closure preview. The table keeps the timings from before the fix. The OpenSpec creation intervals were recomputed at retest using the successful `new change multi-pointer-door` invocation. The earlier calculation included `new --help` in those intervals.

### Retest after the CLI fixes

Six fresh GPT‑6.1 Sol chats ran the same prompt, with OpenSpec 2.3.0 as the control. The starting application tree was identical to the previous suite, and the two initial rules documents matched their previous versions byte for byte. Both intervals use the same event boundaries as the corrected table above.

| Pair | ISW creation to archive | OpenSpec creation to archive | ISW start to verified close | OpenSpec start to verified close |
| --- | ---: | ---: | ---: | ---: |
| 1 | 55.985 s | 59.488 s | 76.313 s | 83.169 s |
| 2 | 63.375 s | 73.299 s | 94.104 s | 103.792 s |
| 3 | 50.609 s | 65.783 s | 73.032 s | 92.785 s |
| Median | 55.985 s | 65.783 s | 76.313 s | 92.785 s |

Both workflows recorded zero unsuccessful CLI calls in the measured intervals. ISW successfully accepted twelve updates passed as a separate quoted `--text` argument starting with a Markdown list marker. It recorded zero blocked archive attempts, compared with one in the previous suite. Expected failures of the starting acceptance scenario are test results and are counted separately from CLI errors.

ISW reached archive sooner in all three pairs and used about 15% less median time for that interval and 18% less from start to verified close. Each workflow passed 18/18 acceptance scenarios and preserved 12/12 scored facts in the updated rules. The independent audit verified that each archive command changed the correct rules file and that the original test and project files remained byte-identical.
## Compare CLI timings

Build HASW, then run the benchmark with the entry point of an installed OpenSpec release.

```sh
node scripts/build.mjs
node benchmarks/door-handoff/cli-comparison.mjs /path/to/openspec/bin/openspec.js 5 1000
```

The benchmark starts from fresh copies of the same TypeScript delivery fixture. It checks the sample implementation, times creating a change, requesting its handoff, validating it and archiving it, and compares the resulting contract. The last argument selects the number of unrelated archived tasks for the second suite. An extra test attempts to archive a change that accidentally drops an existing scenario. The JSON report in `runs/` contains the individual timings, handoff sizes and validation outcomes. The measurement starts after setup, including indexing the archive, and excludes preparing the change artifacts. Output sizes describe the tool responses and, where reported, the OpenSpec context files requested by the workflow.
