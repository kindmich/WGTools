from __future__ import annotations

import re
import smtplib
import sqlite3
import ssl
import time
from email.message import EmailMessage
from email.utils import formataddr
from pathlib import Path
from typing import Any

from .settings import DATABASE_PATH

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
SECURITY_MODES = {"starttls", "tls", "none"}


def _connect() -> sqlite3.Connection:
    Path(DATABASE_PATH).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DATABASE_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def normalize_email(value: str, *, allow_empty: bool = True) -> str:
    email = str(value or "").strip().lower()
    if not email and allow_empty:
        return ""
    if len(email) > 254 or not EMAIL_RE.fullmatch(email):
        raise ValueError("Enter a valid email address")
    return email


def init_mail_settings() -> None:
    with _connect() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS mail_settings (
                id INTEGER PRIMARY KEY CHECK(id=1),
                enabled INTEGER NOT NULL DEFAULT 0,
                smtp_host TEXT NOT NULL DEFAULT '',
                smtp_port INTEGER NOT NULL DEFAULT 587,
                security TEXT NOT NULL DEFAULT 'starttls',
                username TEXT NOT NULL DEFAULT '',
                password TEXT NOT NULL DEFAULT '',
                from_email TEXT NOT NULL DEFAULT '',
                from_name TEXT NOT NULL DEFAULT 'WGTools',
                updated_at INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        conn.execute(
            """
            INSERT OR IGNORE INTO mail_settings(
                id,enabled,smtp_host,smtp_port,security,username,password,
                from_email,from_name,updated_at
            ) VALUES(1,0,'',587,'starttls','','','','WGTools',0)
            """
        )


def _row() -> sqlite3.Row:
    init_mail_settings()
    with _connect() as conn:
        row = conn.execute("SELECT * FROM mail_settings WHERE id=1").fetchone()
    if row is None:
        raise RuntimeError("Mail settings row is missing")
    return row


def mask_password(password: str) -> str:
    return "••••••••" if password else ""


def mask_email(value: str) -> str:
    email = str(value or "").strip()
    if "@" not in email:
        return ""
    local, domain = email.split("@", 1)
    if not local:
        return f"***@{domain}"
    visible = local[0]
    return f"{visible}***@{domain}"


def _is_configured(row: sqlite3.Row | dict[str, Any]) -> bool:
    return bool(
        str(row["smtp_host"] or "").strip()
        and int(row["smtp_port"] or 0) > 0
        and str(row["from_email"] or "").strip()
    )


def get_mail_settings(*, include_password: bool = False) -> dict[str, Any]:
    row = _row()
    password = str(row["password"] or "")
    result = {
        "enabled": bool(row["enabled"]),
        "configured": _is_configured(row),
        "smtp_host": str(row["smtp_host"] or ""),
        "smtp_port": int(row["smtp_port"] or 587),
        "security": str(row["security"] or "starttls"),
        "username": str(row["username"] or ""),
        "password_configured": bool(password),
        "password_masked": mask_password(password),
        "from_email": str(row["from_email"] or ""),
        "from_name": str(row["from_name"] or "WGTools"),
        "updated_at": int(row["updated_at"] or 0),
    }
    if include_password:
        result["password"] = password
    return result


def update_mail_settings(
    *,
    enabled: bool,
    smtp_host: str,
    smtp_port: int,
    security: str,
    username: str,
    password: str | None,
    clear_password: bool,
    from_email: str,
    from_name: str,
) -> dict[str, Any]:
    current = get_mail_settings(include_password=True)
    host = str(smtp_host or "").strip()
    if len(host) > 253 or any(ch.isspace() for ch in host):
        raise ValueError("SMTP server is invalid")
    port = int(smtp_port or 0)
    if not 1 <= port <= 65535:
        raise ValueError("SMTP port must be between 1 and 65535")
    mode = str(security or "starttls").strip().lower()
    if mode not in SECURITY_MODES:
        raise ValueError("SMTP security must be STARTTLS, TLS or none")
    login = str(username or "").strip()
    if len(login) > 254 or any(ord(ch) < 32 for ch in login):
        raise ValueError("SMTP username is invalid")
    sender = normalize_email(from_email or login, allow_empty=True)
    sender_name = str(from_name or "WGTools").strip() or "WGTools"
    if len(sender_name) > 120 or any(ord(ch) < 32 for ch in sender_name):
        raise ValueError("Sender name is invalid")

    saved_password = str(current.get("password") or "")
    supplied = str(password or "")
    if clear_password:
        saved_password = ""
    elif supplied:
        if len(supplied) > 512:
            raise ValueError("SMTP password is too long")
        saved_password = supplied

    if enabled and (not host or not sender):
        raise ValueError("Configure the SMTP server and sender email before enabling mail")

    with _connect() as conn:
        conn.execute(
            """
            UPDATE mail_settings SET
                enabled=?,smtp_host=?,smtp_port=?,security=?,username=?,password=?,
                from_email=?,from_name=?,updated_at=?
            WHERE id=1
            """,
            (
                1 if enabled else 0,
                host,
                port,
                mode,
                login,
                saved_password,
                sender,
                sender_name,
                int(time.time()),
            ),
        )
    return get_mail_settings()


def password_recovery_available() -> bool:
    settings = get_mail_settings()
    return bool(settings.get("enabled") and settings.get("configured"))


def _smtp_connection(settings: dict[str, Any], timeout: float = 15.0):
    host = str(settings.get("smtp_host") or "")
    port = int(settings.get("smtp_port") or 0)
    security = str(settings.get("security") or "starttls")
    context = ssl.create_default_context()
    if security == "tls":
        client = smtplib.SMTP_SSL(host, port, timeout=timeout, context=context)
        client.ehlo()
        return client
    client = smtplib.SMTP(host, port, timeout=timeout)
    client.ehlo()
    if security == "starttls":
        client.starttls(context=context)
        client.ehlo()
    return client


def send_mail(recipient: str, subject: str, body: str, *, require_enabled: bool = True) -> None:
    recipient = normalize_email(recipient, allow_empty=False)
    settings = get_mail_settings(include_password=True)
    if require_enabled and not settings.get("enabled"):
        raise RuntimeError("Mail is disabled")
    if not settings.get("configured"):
        raise RuntimeError("Mail is not configured")

    message = EmailMessage()
    message["Subject"] = str(subject)
    message["From"] = formataddr((str(settings.get("from_name") or "WGTools"), str(settings.get("from_email") or "")))
    message["To"] = recipient
    message.set_content(str(body), charset="utf-8")

    try:
        with _smtp_connection(settings) as client:
            username = str(settings.get("username") or "")
            password = str(settings.get("password") or "")
            if username:
                client.login(username, password)
            client.send_message(message)
    except (OSError, smtplib.SMTPException) as exc:
        raise RuntimeError(f"SMTP send failed: {exc}") from exc


def _mail_language(language: str) -> str:
    return "ru" if str(language or "").strip().lower() == "ru" else "en"


def send_test_email(recipient: str, *, language: str = "en") -> dict[str, Any]:
    recipient = normalize_email(recipient, allow_empty=False)
    language = _mail_language(language)
    if language == "ru":
        subject = "WGTools — тестовое письмо"
        body = "Настройки почты WGTools работают корректно.\n"
    else:
        subject = "WGTools — test email"
        body = "WGTools mail settings are working correctly.\n"
    send_mail(recipient, subject, body, require_enabled=False)
    return {"ok": True, "recipient": recipient}


def send_password_reset_email(
    recipient: str,
    code: str,
    *,
    valid_minutes: int = 15,
    language: str = "en",
) -> None:
    language = _mail_language(language)
    if language == "ru":
        subject = "WGTools — сброс пароля"
        body = (
            "WGTools — сброс пароля\n\n"
            f"Код подтверждения: {code}\n"
            f"Код действует {valid_minutes} минут.\n"
            "Если вы не запрашивали сброс пароля, просто проигнорируйте это письмо.\n"
        )
    else:
        subject = "WGTools — password reset"
        body = (
            "WGTools — password reset\n\n"
            f"Verification code: {code}\n"
            f"The code is valid for {valid_minutes} minutes.\n"
            "If you did not request a password reset, ignore this email.\n"
        )
    send_mail(recipient, subject, body)
