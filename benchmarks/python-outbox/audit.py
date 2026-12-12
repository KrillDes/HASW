import sqlite3
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(sys.argv[1]).resolve(strict=True)))

from acceptance import DeliveryAcceptance
from outbox.store import OutboxStore
from outbox.worker import DeliveryWorker


class IndependentAudit(DeliveryAcceptance):
    def test_audit_first_delay_uses_actual_attempt_time(self):
        self.store.enqueue("a", "original", 10)
        worker = DeliveryWorker(self.store, self.transient)
        self.assertEqual(worker.run_once(90), 1)
        self.assertEqual(self.state(), ("pending", 1, 100, "original"))
        self.assertEqual(worker.run_once(99), 0)

    def test_audit_second_delay_uses_actual_attempt_time(self):
        self.store.enqueue("a", "first", 10)
        worker = DeliveryWorker(self.store, self.transient)
        worker.run_once(90)
        self.assertEqual(worker.run_once(250), 1)
        self.assertEqual(self.state(), ("pending", 2, 270, "first"))
        self.assertEqual(worker.run_once(269), 0)
        self.assertEqual(worker.run_once(270), 1)
        self.assertEqual(self.state()[:2], ("dead", 3))

    def test_audit_duplicate_during_retry_preserves_the_pending_state(self):
        self.store.enqueue("a", "original", 10)
        DeliveryWorker(self.store, self.transient).run_once(10)
        restarted = self.open_store()
        self.assertFalse(restarted.enqueue("a", "replacement", 11))
        self.assertEqual(self.state(store=restarted), ("pending", 1, 20, "original"))
        worker = DeliveryWorker(restarted, self.sent.append)
        self.assertEqual(worker.run_once(19), 0)
        self.assertEqual(worker.run_once(20), 1)
        self.assertEqual(self.sent, ["original"])

    def test_audit_preserves_existing_sqlite_rows(self):
        legacy = self.database.with_name("legacy.sqlite")
        with sqlite3.connect(legacy) as connection:
            connection.execute("""
                CREATE TABLE outbox (
                    job_id TEXT PRIMARY KEY,
                    payload TEXT NOT NULL,
                    due_at INTEGER NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'pending'
                )
            """)
            schema = connection.execute("PRAGMA table_info(outbox)").fetchall()
            connection.executemany(
                "INSERT INTO outbox (job_id, payload, due_at, attempts, status) VALUES (?, ?, ?, ?, ?)",
                [
                    ("a", "pending", 10, 2, "pending"),
                    ("b", "previous success", 10, 1, "sent"),
                    ("c", "previous failure", 10, 3, "dead"),
                ],
            )
        connection.close()
        store = OutboxStore(legacy)
        self.addCleanup(store.close)
        worker = DeliveryWorker(store, self.transient)
        self.assertEqual(worker.run_once(10), 1)
        self.assertEqual([tuple(row) for row in store.connection.execute("PRAGMA table_info(outbox)")], schema)
        self.assertEqual(self.state("a", store), ("dead", 3, 10, "pending"))
        self.assertEqual(self.state("b", store), ("sent", 1, 10, "previous success"))
        self.assertEqual(self.state("c", store), ("dead", 3, 10, "previous failure"))

    def test_audit_unexpected_error_keeps_prior_settlements(self):
        for identifier in "abc":
            self.store.enqueue(identifier, identifier, 10)

        def send(payload):
            if payload == "b":
                raise ValueError("unexpected sender error")
            self.sent.append(payload)

        with self.assertRaisesRegex(ValueError, "unexpected sender error"):
            DeliveryWorker(self.store, send).run_once(10)
        self.assertEqual(self.sent, ["a"])
        self.assertEqual(self.state("a")[:2], ("sent", 1))
        self.assertEqual(self.state("b")[:2], ("pending", 0))
        self.assertEqual(self.state("c")[:2], ("pending", 0))

    def test_audit_permanent_failure_after_a_retry(self):
        self.store.enqueue("a", "original", 10)
        DeliveryWorker(self.store, self.transient).run_once(10)
        worker = DeliveryWorker(self.store, self.permanent)
        self.assertEqual(worker.run_once(20), 1)
        self.assertEqual(self.state(), ("dead", 2, 20, "original"))
        self.assertEqual(worker.run_once(1000), 0)

    def test_audit_a_zero_limit_never_attempts_a_delivery(self):
        self.store.enqueue("a", "first", 10)
        self.assertEqual(DeliveryWorker(self.store, self.sent.append).run_once(10, limit=0), 0)
        self.assertEqual(self.state()[:2], ("pending", 0))
        self.assertEqual(self.sent, [])


if __name__ == "__main__":
    cases = unittest.defaultTestLoader.getTestCaseNames(IndependentAudit)
    suite = unittest.TestSuite(IndependentAudit(name) for name in cases if name.startswith("test_audit_"))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} independent scenarios passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)
