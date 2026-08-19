from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app.core import audit
from app import telegram_bot


USER = {"id": 424242, "username": "audit_tester", "language_code": "en"}
CHAT_ID = 1001
PUBLIC_KEY = "test-public-key"


def callback(data: str, user: dict | None = None, message_id: int = 10) -> dict:
    return {
        "callback_query": {
            "id": f"cb-{message_id}",
            "data": data,
            "from": dict(user or USER),
            "message": {
                "message_id": message_id,
                "chat": {"id": CHAT_ID, "type": "private"},
            },
        }
    }


def message(text: str, user: dict | None = None) -> dict:
    return {
        "message": {
            "text": text,
            "from": dict(user or USER),
            "chat": {"id": CHAT_ID, "type": "private"},
        }
    }


class TelegramAuditTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        audit.DATABASE_PATH = str(Path(self.tmp.name) / "wgtools-test.db")
        audit.init_audit_database()
        telegram_bot.PENDING.clear()
        telegram_bot.SELECTED_INTERFACES.clear()
        self.peers: list[dict] = []
        self.settings = {
            "allowed_user_ids": [USER["id"]],
            "language": "en",
            "default_endpoint": "vpn.example.com",
            "default_dns": ["1.1.1.1"],
        }

    def tearDown(self) -> None:
        telegram_bot.PENDING.clear()
        telegram_bot.SELECTED_INTERFACES.clear()
        self.tmp.cleanup()

    def fake_helper(self, action: str, payload: dict | None = None, *, interface: str | None = None):
        iface = interface or "wg0"
        if action == "snapshot":
            return {
                "ok": True,
                "interface": iface,
                "listen_port": 51820,
                "config": {"interface": {"listen_port": 51820}},
                "client_groups": [],
                "peers": [dict(peer) for peer in self.peers],
            }
        if action == "create_client":
            data = payload or {}
            peer = {
                "name": str(data.get("name") or "Peer"),
                "public_key": PUBLIC_KEY,
                "vpn_address": "10.0.0.2/32",
                "managed": True,
            }
            self.peers.append(peer)
            return {"ok": True, **peer}
        if action == "client_config":
            return {"ok": True, "filename": "audit-test.conf", "config": "[Interface]\nPrivateKey = SHOULD_NOT_BE_AUDITED\n"}
        if action == "delete_client":
            key = str((payload or {}).get("public_key") or "")
            self.peers[:] = [peer for peer in self.peers if str(peer.get("public_key") or "") != key]
            return {"ok": True, "name": "telegram-client"}
        if action in {"wireguard_start", "wireguard_stop", "wireguard_restart"}:
            return {"ok": True}
        raise AssertionError(f"Unexpected helper action: {action}")

    def bot_patches(self):
        return patch.multiple(
            telegram_bot,
            run_helper=self.fake_helper,
            send_message=lambda *args, **kwargs: {"message_id": 99},
            edit_message=lambda *args, **kwargs: None,
            edit_or_send=lambda *args, **kwargs: {"message_id": 99},
            answer_callback=lambda *args, **kwargs: None,
            clear_inline_keyboard=lambda *args, **kwargs: None,
            send_client_files=lambda *args, **kwargs: None,
            get_preferences=lambda: {"online_threshold_seconds": 180},
        )

    def test_create_and_delete_client_are_audited_with_telegram_identity(self) -> None:
        with self.bot_patches():
            telegram_bot.handle_update(callback("create", message_id=1), self.settings, "token")
            telegram_bot.handle_update(message("telegram-client"), self.settings, "token")

            telegram_bot.handle_update(callback("delete", message_id=2), self.settings, "token")
            telegram_bot.handle_update(callback(f"delpick:{PUBLIC_KEY}", message_id=3), self.settings, "token")
            telegram_bot.handle_update(callback(f"delyes:{PUBLIC_KEY}", message_id=4), self.settings, "token")

            # Read-only navigation must not create audit noise.
            telegram_bot.handle_update(callback("status", message_id=5), self.settings, "token")
            telegram_bot.handle_update(callback("clients", message_id=6), self.settings, "token")

        items = audit.list_audit(50)
        telegram_items = [item for item in items if item["username"].startswith("Telegram")]
        self.assertEqual([item["action"] for item in reversed(telegram_items)], ["client.created", "client.deleted"])
        for item in telegram_items:
            self.assertEqual(item["username"], "Telegram · @audit_tester · ID 424242")
            details = json.loads(item["details"])
            self.assertEqual(details["source"], "telegram")
            self.assertEqual(details["telegram_user_id"], USER["id"])
            self.assertEqual(details["telegram_username"], USER["username"])
            self.assertEqual(details["interface"], "wg0")
            self.assertNotIn("PrivateKey", item["details"])
            self.assertNotIn("SHOULD_NOT_BE_AUDITED", item["details"])

    def test_wireguard_service_controls_are_audited(self) -> None:
        with self.bot_patches():
            telegram_bot.handle_update(callback("start", message_id=20), self.settings, "token")
            telegram_bot.handle_update(callback("stop", message_id=21), self.settings, "token")
            telegram_bot.handle_update(callback("stop_yes", message_id=22), self.settings, "token")
            telegram_bot.handle_update(callback("restart", message_id=23), self.settings, "token")
            telegram_bot.handle_update(callback("restart_yes", message_id=24), self.settings, "token")

        items = list(reversed(audit.list_audit(20)))
        self.assertEqual(
            [item["action"] for item in items],
            ["wireguard.started", "wireguard.stopped", "wireguard.restarted"],
        )
        self.assertTrue(all(item["username"] == "Telegram · @audit_tester · ID 424242" for item in items))

    def test_denied_state_change_is_audited_but_read_only_denial_is_not(self) -> None:
        denied_settings = {**self.settings, "allowed_user_ids": []}
        with self.bot_patches():
            telegram_bot.handle_update(callback("status", message_id=10), denied_settings, "token")
            telegram_bot.handle_update(callback("start", message_id=11), denied_settings, "token")

        items = audit.list_audit(20)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["action"], "telegram.action_denied")
        self.assertEqual(items[0]["result"], "denied")
        self.assertIn("WireGuard start", items[0]["object"])
        self.assertIn("ID 424242", items[0]["username"])

    def test_failure_text_is_redacted_before_storage(self) -> None:
        secret_key = "A" * 43 + "="
        telegram_bot.telegram_audit_failure(
            USER,
            "Create client",
            RuntimeError(f"PrivateKey={secret_key} bot token 123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef"),
            interface="wg0",
            object="safe-client",
        )
        item = audit.list_audit(1)[0]
        self.assertEqual(item["action"], "telegram.action_failed")
        self.assertNotIn(secret_key, item["result"])
        self.assertNotIn("123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef", item["result"])
        self.assertIn("[redacted]", item["result"])


if __name__ == "__main__":
    unittest.main()
