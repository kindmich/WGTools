from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import telegram_bot
from app.core import audit


class Release405Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self._db = audit.DATABASE_PATH
        audit.DATABASE_PATH = str(Path(self.tmp.name) / "audit.db")
        audit.init_audit_database()
        telegram_bot.PENDING.clear()

    def tearDown(self):
        audit.DATABASE_PATH = self._db
        telegram_bot.PENDING.clear()
        self.tmp.cleanup()

    def test_audit_cursors_and_actor_across_admins(self):
        for i in range(45):
            audit.write_audit("admin" if i % 2 else "Telegram · @ops · ID 123", "client.created", object=f"wg0 · peer-{i}", result="created")
        recent = audit.list_audit_page(limit=20)
        self.assertEqual(len(recent["items"]), 20)
        self.assertEqual(recent["items"][0]["object"], "wg0 · peer-44")
        self.assertTrue(recent["has_older"])
        self.assertFalse(recent["has_newer"])
        older = audit.list_audit_page(before_id=recent["items"][-1]["id"])
        self.assertEqual(len(older["items"]), 20)
        self.assertTrue(older["has_newer"])
        oldest = audit.list_audit_page(before_id=older["items"][-1]["id"])
        self.assertEqual(len(oldest["items"]), 5)
        self.assertFalse(oldest["has_older"])
        newer = audit.list_audit_page(after_id=oldest["items"][0]["id"])
        self.assertEqual([x["id"] for x in newer["items"]], [x["id"] for x in older["items"]])
        self.assertNotIn("details", older["items"][0])
        text, keyboard = telegram_bot.audit_screen("ru", recent)
        self.assertIn("аудита", text)
        self.assertIn("peer-44", text)
        self.assertTrue(any(btn.get("callback_data", "").startswith("audit:before") for row in keyboard["inline_keyboard"] for btn in row))

    def test_bot_appends_screens_and_confirmation_requires_fresh_prompt(self):
        messages = []
        def fake_send(token, chat_id, text, markup=None):
            messages.append(text)
            return {"message_id": 100 + len(messages)}
        telegram_bot.PENDING[42] = {"step": "confirm_stop", "message_id": 17, "chat_id": 42}
        with patch.object(telegram_bot, "send_message", fake_send), patch.object(telegram_bot, "edit_message") as edited:
            telegram_bot.edit_or_send("token", 42, 17, "new screen", telegram_bot.back_keyboard("en"))
            self.assertEqual(telegram_bot.PENDING[42]["message_id"], 101)
            self.assertEqual(messages, ["new screen"])
            edited.assert_not_called()

    def test_stale_telegram_confirmation_cannot_restart_interface(self):
        user = {"id": 42, "language_code": "en"}
        def cb(data, mid):
            return {"callback_query": {"id": "cb", "data": data, "from": user,
                "message": {"message_id": mid, "chat": {"id": 42, "type": "private"}}}}
        actions = []
        issued = []
        def fake_send(token, chat, text, markup=None):
            issued.append((text, markup))
            return {"message_id": 300 + len(issued)}
        with patch.object(telegram_bot, "send_message", fake_send), \
             patch.object(telegram_bot, "run_helper", side_effect=lambda action, *args, **kwargs: actions.append(action) or {"ok":True}), \
             patch.object(telegram_bot, "answer_callback"), \
             patch.object(telegram_bot, "clear_inline_keyboard"):
            settings={"language":"en", "allowed_user_ids":[42]}
            telegram_bot.handle_update(cb("stop", 9), settings, "token")
            self.assertEqual(len(issued), 1)
            confirmation_id=301
            telegram_bot.handle_update(cb("stop_yes", 9), settings, "token")
            self.assertNotIn("wireguard_stop", actions)
            telegram_bot.handle_update(cb("stop_yes", confirmation_id), settings, "token")
            # The current confirmation works once; an earlier button cannot act.
            self.assertEqual(actions.count("wireguard_stop"), 1)
            telegram_bot.handle_update(cb("stop_yes", confirmation_id), settings, "token")
            self.assertEqual(actions.count("wireguard_stop"), 1)

    def test_audit_permission_gate(self):
        event = {"callback_query": {"id": "x", "data": "audit:latest", "from": {"id": 33, "language_code": "en"}, "message": {"message_id": 2, "chat": {"id": 33, "type": "private"}}}}
        sent = []
        with patch.object(telegram_bot, "send_message", lambda *a, **kw: sent.append(a[2])), patch.object(telegram_bot,"answer_callback"):
            telegram_bot.handle_update(event, {"language":"en", "allowed_user_ids":[]}, "token")
        self.assertEqual(len(sent), 1)
        self.assertIn("Access denied", sent[0])

    def test_theme_and_audit_global_modal(self):
        root = Path(__file__).resolve().parents[1]
        base = (root / "app/templates/base.html").read_text()
        settings = (root / "app/templates/settings.html").read_text()
        js = (root / "app/static/js/app.js").read_text()
        self.assertIn('id="topbar-audit-button"',base)
        self.assertIn('id="audit-modal"',base)
        self.assertNotIn('id="audit-modal"',settings)
        self.assertNotIn('id="sidebar-update-notice"',base)
        self.assertIn('id="sidebar-collapse-button"',base)
        self.assertIn("button.dataset.tooltip=label;button.removeAttribute('title')",js)
        self.assertNotIn("if(page!=='settings'||!body)return",js)

if __name__ == "__main__":
    unittest.main()
