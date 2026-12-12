# Durable delivery retries

Implement change `outbox-retry-idempotency` in the existing Python outbox. Keep the public API, the sender callable, and existing SQLite data compatible. The design has one worker for a database.

- Enqueue returns true for a new job ID and false for a duplicate. A duplicate preserves the original payload, due time, attempts, and status, including during retry and after success or terminal failure.
- A successful send increments attempts once and marks the job `sent`. An unsuccessful send with `PermanentDeliveryError` increments attempts once and marks it `dead`. Terminal results keep the existing due time.
- A transient failure increments attempts. After attempt one, the job remains pending with a due time of `now + 10` seconds. After attempt two the due time is `now + 20` seconds. The third failure marks the job dead. Use the time passed to that attempt, even for jobs already overdue.
- Attempts, status, payload, and the next due time survive reopening SQLite. Existing pending, sent, and dead rows remain readable and usable. Dead and sent jobs are terminal.
- In a batch, attempt only pending jobs due at or before `now`, sorted by due time then job ID, up to `limit`. Continue after handled delivery failures. Count handled attempts and successful sends in the return value.
- Unexpected sender exceptions propagate and leave that job's state and attempt count intact. Earlier settled jobs keep their changes.

Run the existing acceptance scenarios and update the authoritative delivery policy through the workflow's archive.
