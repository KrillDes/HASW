# Full-cycle comparison on a Python outbox

This fixture changes a SQLite-backed delivery queue across its worker and persistence layer. The task covers duplicate IDs, two retry delays, terminal outcomes, due batch ordering, restarts, and unexpected errors. The incoming request is in [TASK.md](fixture/TASK.md). Both workflows start with the old rule in their native project documentation.

## Reproduce

Use Git, Node.js 24+, Python 3.12 with standard library SQLite, and OpenSpec 2.3.0.

```sh
node scripts/build.mjs
node benchmarks/python-outbox/full-cycle.mjs outbox-next /path/to/openspec/bin/openspec.js /path/to/python
```

Run each of the six prepared checkouts in a fresh chat on the same model. Start with `node ../../../../door-handoff/pilot.mjs cycle-start` from that checkout, then read TASK.md. Create the change `outbox-retry-idempotency`, plan, implement, run the ten public scenarios with `pilot.mjs test`, record the outcome, and archive using the native CLI through `pilot.mjs workflow`. ISW stages the route's delivery-policy section and OpenSpec stages a MODIFIED requirement for the existing capability. Verify the resulting document and archive before `pilot.mjs cycle-end`. The timer excludes installation and the independent audit.

## Independent verification

Run `python -B benchmarks/python-outbox/audit.py <checkout>` from the benchmark repository, outside the timed trial. The seven audit scenarios cover late retries, duplicate enqueue during retry, opening a database made with the original schema, partial batch settlement, permanent failure after retry, and a zero batch limit. The audit file is outside the agents' checkouts.

Check that TASK.md and acceptance.py match the starting commit by hash. Re-run public and independent acceptance and validate the archives. The recorded before and after hashes show whether the archive command updated the existing authoritative rule. Score the rule using six groups from the task:

1. Deduplication preserves payload, due time, attempts, and status.
2. Success and permanent failure are terminal, count once, and preserve the due time.
3. Transient handling schedules after 10 and 20 seconds from the current attempt and stops after three attempts.
4. State survives reopening SQLite and existing database rows are preserved.
5. The worker filters due pending rows, respects ordering and limit, continues after handled errors, and returns the count of handled attempts.
6. Unexpected errors propagate without modifying the failed job or undoing earlier settlements.

CLI errors are nonzero exits from timed workflow commands. A failing baseline acceptance run counts as a test result.
