import sqlite3
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Delivery:
    job_id: str
    payload: str
    due_at: int
    attempts: int
    status: str


class OutboxStore:
    def __init__(self, database: str | Path):
        self.connection = sqlite3.connect(database)
        self.connection.row_factory = sqlite3.Row
        with self.connection:
            self.connection.execute("""
                CREATE TABLE IF NOT EXISTS outbox (
                    job_id TEXT PRIMARY KEY,
                    payload TEXT NOT NULL,
                    due_at INTEGER NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'pending'
                )
            """)

    def close(self) -> None:
        self.connection.close()

    def enqueue(self, job_id: str, payload: str, now: int) -> bool:
        with self.connection:
            cursor = self.connection.execute(
                "INSERT OR REPLACE INTO outbox (job_id, payload, due_at) VALUES (?, ?, ?)",
                (job_id, payload, now),
            )
        return cursor.rowcount == 1

    def get(self, job_id: str) -> Delivery | None:
        row = self.connection.execute("SELECT * FROM outbox WHERE job_id = ?", (job_id,)).fetchone()
        return Delivery(**row) if row is not None else None

    def due(self, now: int, limit: int) -> list[Delivery]:
        rows = self.connection.execute("""
            SELECT * FROM outbox
            WHERE status = 'pending' AND due_at <= ?
            ORDER BY due_at, job_id
            LIMIT ?
        """, (now, limit)).fetchall()
        return [Delivery(**row) for row in rows]

    def finish(self, job_id: str, status: str) -> None:
        with self.connection:
            self.connection.execute(
                "UPDATE outbox SET status = ?, attempts = attempts + 1 WHERE job_id = ?",
                (status, job_id),
            )
