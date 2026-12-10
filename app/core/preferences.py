from __future__ import annotations

import sqlite3
from contextlib import closing
import time
from pathlib import Path
from typing import Any

from .settings import DATABASE_PATH, ONLINE_THRESHOLD_SECONDS, REFRESH_SECONDS

DEFAULT_BACKUP_RETENTION = 20


def _connect() -> sqlite3.Connection:
    Path(DATABASE_PATH).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DATABASE_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def init_preferences() -> None:
    with closing(_connect()) as conn, conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )
            """
        )


def _get(key: str, default: str) -> str:
    init_preferences()
    with closing(_connect()) as conn, conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key=?", (key,)).fetchone()
    return str(row["value"]) if row else default


def _set(key: str, value: str) -> None:
    init_preferences()
    with closing(_connect()) as conn, conn:
        conn.execute(
            """
            INSERT INTO app_settings(key,value,updated_at) VALUES(?,?,?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
            """,
            (key, value, int(time.time())),
        )


def get_preferences() -> dict[str, Any]:
    # Fetch all three values in one transaction instead of three schema checks
    # and three separate SELECTs on every snapshot request.
    try:
        with closing(_connect()) as conn, conn:
            rows = conn.execute("SELECT key, value FROM app_settings WHERE key IN ('refresh_seconds','online_threshold_seconds','backup_retention')").fetchall()
    except sqlite3.OperationalError as exc:
        if "no such table" not in str(exc):
            raise
        init_preferences()
        with closing(_connect()) as conn, conn:
            rows = conn.execute("SELECT key, value FROM app_settings WHERE key IN ('refresh_seconds','online_threshold_seconds','backup_retention')").fetchall()
    values = {row["key"]: row["value"] for row in rows}
    refresh = int(values.get("refresh_seconds", REFRESH_SECONDS))
    threshold = int(values.get("online_threshold_seconds", ONLINE_THRESHOLD_SECONDS))
    retention = int(values.get("backup_retention", DEFAULT_BACKUP_RETENTION))
    return {
        "refresh_seconds": max(2, min(refresh, 60)),
        "online_threshold_seconds": max(30, min(threshold, 3600)),
        "backup_retention": max(1, min(retention, 200)),
    }


def update_preferences(*, refresh_seconds: int, online_threshold_seconds: int, backup_retention: int) -> dict[str, Any]:
    if not 2 <= int(refresh_seconds) <= 60:
        raise ValueError("Refresh interval must be between 2 and 60 seconds")
    if not 30 <= int(online_threshold_seconds) <= 3600:
        raise ValueError("Online threshold must be between 30 and 3600 seconds")
    if not 1 <= int(backup_retention) <= 200:
        raise ValueError("Backup retention must be between 1 and 200")
    _set("refresh_seconds", str(int(refresh_seconds)))
    _set("online_threshold_seconds", str(int(online_threshold_seconds)))
    _set("backup_retention", str(int(backup_retention)))
    return get_preferences()
