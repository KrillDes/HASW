import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from outbox.store import OutboxStore
from outbox.worker import DeliveryWorker, PermanentDeliveryError, TransientDeliveryError


class DeliveryAcceptance(unittest.TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.database = Path(self.directory.name) / "outbox.sqlite"
        self.store = self.open_store()
        self.sent = []

    def open_store(self):
        store = OutboxStore(self.database)
        self.addCleanup(store.close)
        return store

    def state(self, job_id="a", store=None):
        item = (store or self.store).get(job_id)
        return item.status, item.attempts, item.due_at, item.payload

    @staticmethod
    def transient(_):
        raise TransientDeliveryError()

    @staticmethod
    def permanent(_):
        raise PermanentDeliveryError()

    def test_success_is_terminal_and_counts_once(self):
        self.store.enqueue("a", "first", 100)
        worker = DeliveryWorker(self.store, self.sent.append)
        self.assertEqual(worker.run_once(100), 1)
        self.assertEqual(worker.run_once(1000), 0)
        self.assertEqual(self.sent, ["first"])
        self.assertEqual(self.state(), ("sent", 1, 100, "first"))

    def test_duplicate_keeps_payload_and_original_time(self):
        self.assertTrue(self.store.enqueue("a", "first", 100))
        self.assertFalse(self.store.enqueue("a", "second", 25))
        self.assertEqual(self.state(), ("pending", 0, 100, "first"))

    def test_transient_failure_can_succeed_on_retry(self):
        self.store.enqueue("a", "first", 100)
        self.assertEqual(DeliveryWorker(self.store, self.transient).run_once(100), 1)
        self.assertEqual(self.state(), ("pending", 1, 110, "first"))
        retry = DeliveryWorker(self.store, self.sent.append)
        self.assertEqual(retry.run_once(109), 0)
        self.assertEqual(retry.run_once(110), 1)
        self.assertEqual(self.state(), ("sent", 2, 110, "first"))

    def test_third_transient_failure_is_terminal(self):
        self.store.enqueue("a", "first", 100)
        worker = DeliveryWorker(self.store, self.transient)
        self.assertEqual(worker.run_once(100), 1)
        self.assertEqual(worker.run_once(110), 1)
        self.assertEqual(self.state(), ("pending", 2, 130, "first"))
        self.assertEqual(worker.run_once(130), 1)
        self.assertEqual(worker.run_once(1000), 0)
        self.assertEqual(self.state()[:2], ("dead", 3))

    def test_permanent_failure_is_terminal(self):
        self.store.enqueue("a", "first", 100)
        worker = DeliveryWorker(self.store, self.permanent)
        self.assertEqual(worker.run_once(100), 1)
        self.assertEqual(worker.run_once(1000), 0)
        self.assertEqual(self.state(), ("dead", 1, 100, "first"))

    def test_retry_state_survives_reopening_sqlite(self):
        self.store.enqueue("a", "first", 100)
        DeliveryWorker(self.store, self.transient).run_once(100)
        restarted = self.open_store()
        self.assertEqual(self.state(store=restarted), ("pending", 1, 110, "first"))
        self.assertEqual(DeliveryWorker(restarted, self.sent.append).run_once(110), 1)
        self.assertEqual(self.sent, ["first"])

    def test_duplicate_does_not_revive_terminal_delivery(self):
        self.store.enqueue("a", "original", 100)
        DeliveryWorker(self.store, self.permanent).run_once(100)
        restarted = self.open_store()
        self.assertFalse(restarted.enqueue("a", "duplicate", 110))
        self.assertEqual(self.state(store=restarted), ("dead", 1, 100, "original"))
        self.assertEqual(DeliveryWorker(restarted, self.sent.append).run_once(110), 0)

    def test_batch_orders_due_rows_and_honors_limit(self):
        for identifier, time in (("b", 10), ("a", 10), ("z", 5), ("future", 11)):
            self.store.enqueue(identifier, identifier, time)
        worker = DeliveryWorker(self.store, self.sent.append)
        self.assertEqual(worker.run_once(10, limit=2), 2)
        self.assertEqual(self.sent, ["z", "a"])
        self.assertEqual(worker.run_once(10), 1)
        self.assertEqual(self.sent, ["z", "a", "b"])

    def test_retry_does_not_prevent_other_due_delivery(self):
        self.store.enqueue("a", "retry", 100)
        self.store.enqueue("b", "send", 100)

        def send(payload):
            if payload == "retry":
                self.transient(payload)
            self.sent.append(payload)

        self.assertEqual(DeliveryWorker(self.store, send).run_once(100), 2)
        self.assertEqual(self.sent, ["send"])
        self.assertEqual(self.state("a")[:3], ("pending", 1, 110))
        self.assertEqual(self.state("b")[:2], ("sent", 1))

    def test_unexpected_failure_propagates_without_recording_an_attempt(self):
        self.store.enqueue("a", "first", 100)

        def send(_):
            raise RuntimeError("unexpected")

        with self.assertRaisesRegex(RuntimeError, "unexpected"):
            DeliveryWorker(self.store, send).run_once(100)
        self.assertEqual(self.state(), ("pending", 0, 100, "first"))


if __name__ == "__main__":
    result = unittest.TextTestRunner(verbosity=2).run(
        unittest.defaultTestLoader.loadTestsFromTestCase(DeliveryAcceptance)
    )
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} acceptance scenarios passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)
