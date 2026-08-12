from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import sqlite3
import time
from pathlib import Path
from typing import Any

from .settings import DATABASE_PATH, SESSION_KEY_FILE

PBKDF2_ITERATIONS = 390_000


def _connect() -> sqlite3.Connection:
    Path(DATABASE_PATH).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DATABASE_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_database() -> None:
    with _connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL COLLATE NOCASE UNIQUE,
                password_hash TEXT NOT NULL,
                salt TEXT NOT NULL,
                iterations INTEGER NOT NULL,
                created_at INTEGER NOT NULL,
                last_login INTEGER
            );
            """
        )


def load_session_secret() -> str:
    path = Path(SESSION_KEY_FILE)
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(secrets.token_hex(32), encoding="utf-8")
        path.chmod(0o600)
    value = path.read_text(encoding="utf-8").strip()
    if len(value) < 32:
        raise RuntimeError("WGTools session secret is invalid")
    return value


def _normalize_username(username: str) -> str:
    value = username.strip()
    if not (3 <= len(value) <= 64):
        raise ValueError("Username must contain 3 to 64 characters")
    if any(ord(ch) < 32 for ch in value):
        raise ValueError("Username contains invalid characters")
    return value


def _derive_password(password: str, salt: bytes, iterations: int = PBKDF2_ITERATIONS) -> str:
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return base64.b64encode(digest).decode("ascii")


def _hash_password(password: str, salt: bytes, iterations: int = PBKDF2_ITERATIONS) -> str:
    if len(password) < 8:
        raise ValueError("Password must contain at least 8 characters")
    return _derive_password(password, salt, iterations)


def user_count() -> int:
    init_database()
    with _connect() as conn:
        row = conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()
        return int(row["c"])


def create_user(username: str, password: str) -> dict[str, Any]:
    init_database()
    username = _normalize_username(username)
    salt = secrets.token_bytes(18)
    encoded_salt = base64.b64encode(salt).decode("ascii")
    password_hash = _hash_password(password, salt)
    now = int(time.time())
    try:
        with _connect() as conn:
            cur = conn.execute(
                "INSERT INTO users(username,password_hash,salt,iterations,created_at) VALUES(?,?,?,?,?)",
                (username, password_hash, encoded_salt, PBKDF2_ITERATIONS, now),
            )
            user_id = int(cur.lastrowid)
    except sqlite3.IntegrityError as exc:
        raise ValueError("A user with this name already exists") from exc
    return get_user(user_id) or {"id": user_id, "username": username, "created_at": now, "last_login": None}


def get_user(user_id: int) -> dict[str, Any] | None:
    init_database()
    with _connect() as conn:
        row = conn.execute(
            "SELECT id,username,created_at,last_login FROM users WHERE id=?", (int(user_id),)
        ).fetchone()
    return dict(row) if row else None


def list_users() -> list[dict[str, Any]]:
    init_database()
    with _connect() as conn:
        rows = conn.execute(
            "SELECT id,username,created_at,last_login FROM users ORDER BY username COLLATE NOCASE"
        ).fetchall()
    return [dict(row) for row in rows]


def authenticate(username: str, password: str) -> dict[str, Any] | None:
    init_database()
    with _connect() as conn:
        row = conn.execute(
            "SELECT id,username,password_hash,salt,iterations,created_at,last_login FROM users WHERE username=? COLLATE NOCASE",
            (username.strip(),),
        ).fetchone()
        if not row:
            # Keep the code path somewhat similar for unknown users.
            hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), b"wgtools-invalid-user", PBKDF2_ITERATIONS)
            return None
        salt = base64.b64decode(row["salt"])
        candidate = _derive_password(password, salt, int(row["iterations"]))
        if not hmac.compare_digest(candidate, row["password_hash"]):
            return None
        now = int(time.time())
        conn.execute("UPDATE users SET last_login=? WHERE id=?", (now, int(row["id"])))
        return {
            "id": int(row["id"]),
            "username": row["username"],
            "created_at": int(row["created_at"]),
            "last_login": now,
        }


def set_password(user_id: int, password: str) -> None:
    init_database()
    salt = secrets.token_bytes(18)
    encoded_salt = base64.b64encode(salt).decode("ascii")
    password_hash = _hash_password(password, salt)
    with _connect() as conn:
        cur = conn.execute(
            "UPDATE users SET password_hash=?,salt=?,iterations=? WHERE id=?",
            (password_hash, encoded_salt, PBKDF2_ITERATIONS, int(user_id)),
        )
        if cur.rowcount != 1:
            raise ValueError("User not found")


def delete_user(user_id: int) -> None:
    init_database()
    with _connect() as conn:
        count = int(conn.execute("SELECT COUNT(*) FROM users").fetchone()[0])
        if count <= 1:
            raise ValueError("The last user cannot be deleted")
        cur = conn.execute("DELETE FROM users WHERE id=?", (int(user_id),))
        if cur.rowcount != 1:
            raise ValueError("User not found")
