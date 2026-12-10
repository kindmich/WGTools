"""Reconcile the optional Telegram systemd service with saved settings."""
from __future__ import annotations

import fcntl
import subprocess
from pathlib import Path

from .telegram_config import get_telegram_settings


def sync_telegram_service():
    # Serialize calls from the settings API, installer and backup restore.
    with Path('/run/wgtools-telegram-state.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        settings = get_telegram_settings()
        enabled = bool(settings['enabled'] and settings['token_configured'])
        action = 'enable' if enabled else 'disable'
        try:
            result = subprocess.run(['systemctl', action, '--now', 'wgtools-telegram.service'],
                                    capture_output=True, text=True, timeout=35, check=False)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise RuntimeError('Telegram service reconciliation failed; settings were saved') from exc
        if result.returncode:
            raise RuntimeError('Telegram service reconciliation failed; settings were saved')
        return enabled


if __name__ == '__main__':
    sync_telegram_service()
