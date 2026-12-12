# CLI benchmark

The fixture updates a TypeScript delivery contract and keeps both the transient-response and permanent-response scenarios. Both CLIs use a prepared change and the same acceptance checks. Each also tries to archive a change that accidentally omits an existing scenario.

## HASW 0.5.2 and OpenSpec 2.4.0

Medians of five paired runs on Windows with Node.js 24.24.0. Each pair starts from a fresh copy of the fixture. The archived-task run prebuilds the local HASW index. Timings include CLI startup and exclude setup, preparation of change artifacts and model work.

| Measure | HASW 0.5.2 | OpenSpec 2.4.0 |
| --- | ---: | ---: |
| Archive, no historical tasks | 0.69 s | 1.68 s |
| Archive, 1,000 historical tasks | 1.36 s | 2.12 s |
| Create, resume, validate and archive, 1,000 historical tasks | 4.00 s | 8.50 s |

Both tools produced the same contract and blocked the missing-scenario case before editing the specification. In a separate read trace with 1,000 historical tasks, both tools opened zero historical cards with HASW's index already built. HASW opened eight unique Markdown files in total and OpenSpec opened four. In the cold trace HASW read all 1,000 historical cards to build the index. When one historical card linked to the active task, HASW read and updated that historical card. These figures describe the fixture and tool calls. Model latency and token use are outside the measurement.

## Reproduce

Install the repository dependencies. Run the comparison with a local OpenSpec installation's Node.js entry point.

```sh
npm install
npm run build
node benchmarks/door-handoff/cli-comparison.mjs /path/to/openspec/bin/openspec.js 5 1000
```

The JSON report under `benchmarks/door-handoff/runs/` contains timings for individual trials, handoff sizes and validation results. The script runs the fixture with empty and populated archives and verifies the final contracts. [Fixture and earlier benchmarks](../benchmarks/door-handoff/README.md)
