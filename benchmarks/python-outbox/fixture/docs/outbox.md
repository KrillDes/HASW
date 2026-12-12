# Delivery outbox

## Delivery policy

This project queues payloads for a synchronous delivery worker.

## Architecture

`OutboxStore` owns durable SQLite state. `DeliveryWorker.run_once(now, limit)` selects a batch and talks to the sender through a callable. Epoch seconds are supplied by the caller. Only one worker drives a given SQLite outbox at a time.
