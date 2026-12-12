from collections.abc import Callable

from outbox.store import OutboxStore


class TransientDeliveryError(Exception):
    pass


class PermanentDeliveryError(Exception):
    pass


class DeliveryWorker:
    def __init__(self, store: OutboxStore, send: Callable[[str], None]):
        self.store = store
        self.send = send

    def run_once(self, now: int, limit: int = 100) -> int:
        processed = 0
        for item in self.store.due(now, limit):
            try:
                self.send(item.payload)
            except (TransientDeliveryError, PermanentDeliveryError):
                self.store.finish(item.job_id, "dead")
            else:
                self.store.finish(item.job_id, "sent")
            processed += 1
        return processed
