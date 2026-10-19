"""Regression checks for Telegram audit navigation and HTML presentation (v0.40.5)."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import telegram_bot as bot
from app.core import audit


class AuditPresentationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.prev_db = audit.DATABASE_PATH
        audit.DATABASE_PATH = str(Path(self.tmp.name) / "audit.db")
        audit.init_audit_database()

    def tearDown(self):
        audit.DATABASE_PATH = self.prev_db
        self.tmp.cleanup()

    def test_menu_label_and_clean_arrows(self):
        menu = bot.main_keyboard("ru", 42)["inline_keyboard"]
        audit_button = next(btn for row in menu for btn in row if btn["callback_data"] == "audit:latest")
        self.assertEqual(audit_button["text"], "🧾 Аудит")
        for i in range(45):
            audit.write_audit("admin", "client.created", object=f"wg0 · test-{i}", result="created")
        newest = audit.list_audit_page(limit=20)
        newest_text, newest_kb = bot.audit_screen("ru", newest)
        self.assertIn("<b>", newest_text)
        self.assertIn("<code>", newest_text)
        self.assertIn("test-44", newest_text)
        self.assertEqual(len(newest["items"]), 20)
        self.assertEqual([b["text"] for row in newest_kb["inline_keyboard"] for b in row], ["➡️", "⬅️ Меню"])
        self.assertTrue(all(b["callback_data"] != "audit:latest" for row in newest_kb["inline_keyboard"] for b in row))
        old = audit.list_audit_page(before_id=newest["items"][-1]["id"])
        old_txt, old_kb = bot.audit_screen("ru", old)
        self.assertEqual([b["text"] for row in old_kb["inline_keyboard"] for b in row], ["⬅️", "➡️", "⬅️ Меню"])
        self.assertEqual(old_kb["inline_keyboard"][0][0]["callback_data"], f"audit:after:{old['items'][0]['id']}")
        self.assertEqual(old_kb["inline_keyboard"][0][1]["callback_data"], f"audit:before:{old['items'][-1]['id']}")
        self.assertLess(len(old_txt), 4096)

    def test_audit_html_escapes_untrusted_text(self):
        audit.write_audit('<admin & "root">', "client.deleted", object="wg0 · a&<b>test</b>", result="<bad>")
        rendered, keyboard = bot.audit_screen("ru", audit.list_audit_page())
        self.assertIn("&lt;admin &amp; &quot;root&quot;&gt;", rendered)
        self.assertIn("a&amp;&lt;b&gt;test&lt;/b&gt;", rendered)
        self.assertIn("&lt;bad&gt;", rendered)
        self.assertNotIn("<bad>", rendered)
        self.assertNotIn("<b>test</b>", rendered)
        self.assertIn("🗑️", rendered)

    def test_long_audit_still_keeps_20_entries_within_telegram_limit(self):
        for i in range(20):
            audit.write_audit("&" * 119, "client.updated", object="&" * 230, result="&" * 230)
        text, _ = bot.audit_screen("ru", audit.list_audit_page())
        self.assertLess(len(text), 4096)
        self.assertEqual(text.count("<code>"), 20)
        self.assertEqual(text.count("✏️"), 20)

    def test_audit_messages_use_html_but_normal_messages_remain_plain(self):
        payloads = []
        with patch.object(bot, "telegram_api_call", side_effect=lambda token, action, payload, **kw: payloads.append((action, payload)) or {"message_id":99}):
            bot.send_message("t", 42, "Plain message")
            bot.send_message("t", 42, "<b>Formatted</b>", parse_mode="HTML")
        self.assertNotIn("parse_mode", payloads[0][1])
        self.assertEqual(payloads[1][1]["parse_mode"], "HTML")


if __name__ == "__main__":
    unittest.main()
