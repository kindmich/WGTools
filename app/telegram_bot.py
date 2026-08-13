from __future__ import annotations

import io
import json
import mimetypes
import os
import re
import sys
import time
import urllib.error
import urllib.request
import uuid
from typing import Any

import qrcode

from app.core.helper import HelperError, run_helper
from app.core.preferences import get_preferences
from app.core.telegram_config import (
    get_telegram_settings,
    init_telegram_settings,
    set_default_endpoint,
    set_update_offset,
    telegram_api_call,
    update_telegram_runtime,
)

PENDING: dict[int, dict[str, Any]] = {}

BOT_TEXT = {
    "en": {
        "welcome": "WGTools Telegram control is ready. Choose an action:",
        "private_only": "For security, WGTools works only in a private chat with the bot.",
        "denied": "Access denied. Your Telegram user ID is: {user_id}\nAdd this ID in WGTools → Settings → Telegram Bot.",
        "menu": "Main menu",
        "status": "📊 Server status",
        "clients": "👥 Clients",
        "create": "➕ Create client",
        "delete": "➖ Delete client",
        "configs": "📄 Configs",
        "choose_config": "Choose a client. 📄 = configuration available, 🔒 = an older peer whose private key is not stored by WGTools.",
        "no_configs": "No clients configured.",
        "legacy_config_unavailable": "🔒 WGTools cannot recreate this older client configuration because the server does not have the client's private key. Only clients created by WGTools can be reissued as .conf/QR.",
        "sending_config": "Preparing configuration for {name}…",
        "config_sent": "✅ Configuration sent: {name}",
        "start": "▶️ Start WG",
        "restart": "🔄 Restart WG",
        "stop": "⏹ Stop WG",
        "cancel": "Cancel",
        "back": "⬅️ Menu",
        "running": "Running",
        "stopped": "Stopped",
        "online": "online",
        "offline": "offline",
        "never": "never",
        "status_body": "🛡 WireGuard: {state}\nInterface: {interface}\nVPN address: {address}\nPort: {port}\nPeers: {online}/{total} online\nCPU: {cpu}%\nRAM: {memory}%\nNetwork: ↓ {rx}/s · ↑ {tx}/s\nUptime: {uptime}",
        "clients_title": "👥 Clients ({total})",
        "no_clients": "No clients configured.",
        "create_name": "Send a name for the new peer. Send /cancel to stop.",
        "create_endpoint": "The public server address/domain is not configured. Send it now (for example vpn.example.com). It will be saved as the default. Send /cancel to stop.",
        "creating": "Creating client…",
        "created": "✅ Client created\nName: {name}\nVPN address: {address}\nRoutes: 0.0.0.0/0\nEndpoint: {endpoint}",
        "config_unavailable": "The peer was created, but a client configuration could not be generated: {error}",
        "choose_delete": "Choose the client to delete:",
        "confirm_delete": "Delete peer “{name}” ({address})? A wg0.conf backup will be created first.",
        "deleted": "✅ Client deleted: {name}",
        "confirm_stop": "Stop WireGuard? Active VPN clients will be disconnected.",
        "confirm_restart": "Restart WireGuard? Active clients will reconnect automatically.",
        "started": "✅ WireGuard started.",
        "stopped_ok": "✅ WireGuard stopped.",
        "restarted": "✅ WireGuard restarted.",
        "yes": "Yes",
        "no": "No",
        "cancelled": "Cancelled.",
        "error": "⚠️ {error}",
        "unknown": "Use the buttons or /menu.",
        "endpoint_saved": "Server address saved: {endpoint}",
        "managed_conf": "Client configuration",
    },
    "ru": {
        "welcome": "WGTools Telegram готов к работе. Выберите действие:",
        "private_only": "Для безопасности WGTools работает только в личном чате с ботом.",
        "denied": "Доступ запрещён. Ваш Telegram user ID: {user_id}\nДобавьте этот ID в WGTools → Настройки → Telegram Bot.",
        "menu": "Главное меню",
        "status": "📊 Состояние сервера",
        "clients": "👥 Клиенты",
        "create": "➕ Создать клиента",
        "delete": "➖ Удалить клиента",
        "configs": "📄 Конфиги",
        "choose_config": "Выберите клиента. 📄 — конфиг доступен, 🔒 — старый peer, приватный ключ которого не хранится в WGTools.",
        "no_configs": "Клиенты не настроены.",
        "legacy_config_unavailable": "🔒 WGTools не может заново собрать конфигурацию этого старого клиента: на сервере нет его приватного ключа. Повторно выдавать .conf/QR можно только для клиентов, созданных WGTools.",
        "sending_config": "Готовлю конфигурацию для {name}…",
        "config_sent": "✅ Конфигурация отправлена: {name}",
        "start": "▶️ Запустить WG",
        "restart": "🔄 Перезапустить WG",
        "stop": "⏹ Остановить WG",
        "cancel": "Отмена",
        "back": "⬅️ Меню",
        "running": "Работает",
        "stopped": "Остановлен",
        "online": "онлайн",
        "offline": "офлайн",
        "never": "никогда",
        "status_body": "🛡 WireGuard: {state}\nИнтерфейс: {interface}\nVPN-адрес: {address}\nПорт: {port}\nКлиенты: {online}/{total} онлайн\nCPU: {cpu}%\nRAM: {memory}%\nСеть: ↓ {rx}/с · ↑ {tx}/с\nUptime: {uptime}",
        "clients_title": "👥 Клиенты ({total})",
        "no_clients": "Клиенты не настроены.",
        "create_name": "Отправьте имя нового peer. Для отмены отправьте /cancel.",
        "create_endpoint": "Публичный адрес/домен сервера не настроен. Отправьте его сейчас (например vpn.example.com). Он будет сохранён как адрес по умолчанию. Для отмены отправьте /cancel.",
        "creating": "Создаю клиента…",
        "created": "✅ Клиент создан\nИмя: {name}\nVPN-адрес: {address}\nМаршруты: 0.0.0.0/0\nEndpoint: {endpoint}",
        "config_unavailable": "Peer создан, но готовый клиентский конфиг получить не удалось: {error}",
        "choose_delete": "Выберите клиента для удаления:",
        "confirm_delete": "Удалить peer «{name}» ({address})? Перед изменением будет создан backup wg0.conf.",
        "deleted": "✅ Клиент удалён: {name}",
        "confirm_stop": "Остановить WireGuard? Активные VPN-клиенты будут отключены.",
        "confirm_restart": "Перезапустить WireGuard? Активные клиенты подключатся снова автоматически.",
        "started": "✅ WireGuard запущен.",
        "stopped_ok": "✅ WireGuard остановлен.",
        "restarted": "✅ WireGuard перезапущен.",
        "yes": "Да",
        "no": "Нет",
        "cancelled": "Отменено.",
        "error": "⚠️ {error}",
        "unknown": "Используйте кнопки или команду /menu.",
        "endpoint_saved": "Адрес сервера сохранён: {endpoint}",
        "managed_conf": "Конфигурация клиента",
    },
}


def lang_for(user: dict[str, Any] | None, settings: dict[str, Any]) -> str:
    configured = str(settings.get("language") or "auto")
    if configured in {"en", "ru"}:
        return configured
    code = str((user or {}).get("language_code") or "").lower()
    return "ru" if code.startswith("ru") else "en"


def tr(lang: str, key: str, **kwargs: Any) -> str:
    text = BOT_TEXT.get(lang, BOT_TEXT["en"]).get(key, BOT_TEXT["en"].get(key, key))
    try:
        return text.format(**kwargs)
    except Exception:
        return text


def fmt_bytes(value: Any) -> str:
    try:
        n = float(value or 0)
    except (TypeError, ValueError):
        n = 0
    units = ["B", "KB", "MB", "GB", "TB"]
    i = 0
    while n >= 1024 and i < len(units) - 1:
        n /= 1024.0
        i += 1
    return f"{n:.1f} {units[i]}" if i else f"{int(n)} B"


def fmt_uptime(value: Any) -> str:
    try:
        seconds = max(0, int(value or 0))
    except (TypeError, ValueError):
        seconds = 0
    days, seconds = divmod(seconds, 86400)
    hours, seconds = divmod(seconds, 3600)
    minutes = seconds // 60
    if days:
        return f"{days}d {hours}h"
    if hours:
        return f"{hours}h {minutes}m"
    return f"{minutes}m"


def main_keyboard(lang: str) -> dict[str, Any]:
    return {
        "inline_keyboard": [
            [{"text": tr(lang, "status"), "callback_data": "status"}, {"text": tr(lang, "clients"), "callback_data": "clients"}],
            [{"text": tr(lang, "create"), "callback_data": "create"}, {"text": tr(lang, "delete"), "callback_data": "delete"}],
            [{"text": tr(lang, "configs"), "callback_data": "configs"}],
            [{"text": "▶️", "callback_data": "start"}, {"text": "🔄", "callback_data": "restart"}, {"text": "⏹️", "callback_data": "stop"}],
        ]
    }


def back_keyboard(lang: str) -> dict[str, Any]:
    return {"inline_keyboard": [[{"text": tr(lang, "back"), "callback_data": "menu"}]]}


def send_message(token: str, chat_id: int, text: str, reply_markup: dict[str, Any] | None = None) -> Any:
    payload: dict[str, Any] = {"chat_id": chat_id, "text": text, "disable_web_page_preview": True}
    if reply_markup is not None:
        payload["reply_markup"] = reply_markup
    return telegram_api_call(token, "sendMessage", payload, timeout=15)


def edit_message(token: str, chat_id: int, message_id: int, text: str, reply_markup: dict[str, Any] | None = None) -> Any:
    payload: dict[str, Any] = {"chat_id": chat_id, "message_id": message_id, "text": text, "disable_web_page_preview": True}
    if reply_markup is not None:
        payload["reply_markup"] = reply_markup
    try:
        return telegram_api_call(token, "editMessageText", payload, timeout=15)
    except Exception as exc:
        if "message is not modified" not in str(exc).lower():
            raise
        return None


def answer_callback(token: str, callback_id: str, text: str = "") -> None:
    payload: dict[str, Any] = {"callback_query_id": callback_id}
    if text:
        payload["text"] = text[:180]
    try:
        telegram_api_call(token, "answerCallbackQuery", payload, timeout=10)
    except Exception:
        pass


def multipart_call(token: str, method: str, fields: dict[str, Any], file_field: str, filename: str, content: bytes, content_type: str) -> Any:
    boundary = f"----WGTools{uuid.uuid4().hex}"
    body = io.BytesIO()
    for key, value in fields.items():
        body.write(f"--{boundary}\r\n".encode())
        body.write(f'Content-Disposition: form-data; name="{key}"\r\n\r\n'.encode())
        if isinstance(value, (dict, list)):
            value = json.dumps(value, ensure_ascii=False)
        body.write(str(value).encode("utf-8"))
        body.write(b"\r\n")
    body.write(f"--{boundary}\r\n".encode())
    body.write(f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'.encode("utf-8"))
    body.write(f"Content-Type: {content_type}\r\n\r\n".encode())
    body.write(content)
    body.write(b"\r\n")
    body.write(f"--{boundary}--\r\n".encode())
    data = body.getvalue()
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/{method}",
        data=data,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Content-Length": str(len(data)), "User-Agent": "WGTools/Telegram"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            result = json.loads(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")
        raise RuntimeError(f"Telegram HTTP {exc.code}: {detail[:500]}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Telegram connection failed: {exc.reason}") from exc
    if not result.get("ok"):
        raise RuntimeError(str(result.get("description") or "Telegram upload failed"))
    return result.get("result")


def send_client_files(token: str, chat_id: int, config_data: dict[str, Any], lang: str) -> None:
    config_text = str(config_data.get("config") or "")
    filename = str(config_data.get("filename") or "wireguard-client.conf")
    multipart_call(token, "sendDocument", {"chat_id": chat_id, "caption": tr(lang, "managed_conf")}, "document", filename, config_text.encode("utf-8"), "text/plain")
    qr = qrcode.make(config_text)
    stream = io.BytesIO()
    qr.save(stream, format="PNG")
    multipart_call(token, "sendPhoto", {"chat_id": chat_id}, "photo", "wireguard-qr.png", stream.getvalue(), "image/png")


def is_private(update: dict[str, Any]) -> bool:
    message = update.get("message") or (update.get("callback_query") or {}).get("message") or {}
    chat = message.get("chat") or {}
    return chat.get("type") == "private"


def actor(update: dict[str, Any]) -> dict[str, Any]:
    return (update.get("callback_query") or {}).get("from") or (update.get("message") or {}).get("from") or {}


def chat_id_from(update: dict[str, Any]) -> int:
    message = update.get("message") or (update.get("callback_query") or {}).get("message") or {}
    return int((message.get("chat") or {}).get("id") or 0)


def allowed(update: dict[str, Any], settings: dict[str, Any]) -> bool:
    user_id = int(actor(update).get("id") or 0)
    return user_id > 0 and user_id in set(settings.get("allowed_user_ids") or [])


def server_status_text(lang: str) -> str:
    d = run_helper("snapshot")
    prefs = get_preferences()
    now = time.time()
    threshold = int(prefs.get("online_threshold_seconds") or 180)
    peers = d.get("peers") or []
    online_count = sum(1 for p in peers if int(p.get("latest_handshake") or 0) > 0 and now - int(p.get("latest_handshake") or 0) <= threshold)
    metrics = d.get("metrics") or {}
    cpu = metrics.get("cpu") or {}
    mem = metrics.get("memory") or {}
    net = metrics.get("network") or {}
    interface_cfg = (d.get("config") or {}).get("interface") or {}
    return tr(
        lang,
        "status_body",
        state=tr(lang, "running" if d.get("running") else "stopped"),
        interface=d.get("interface") or "wg0",
        address=interface_cfg.get("address") or "—",
        port=d.get("listen_port") or interface_cfg.get("listen_port") or "—",
        online=online_count,
        total=len(peers),
        cpu=f"{float(cpu.get('percent') or 0):.1f}",
        memory=f"{float(mem.get('percent') or 0):.1f}",
        rx=fmt_bytes(net.get("rx_bytes_per_second")),
        tx=fmt_bytes(net.get("tx_bytes_per_second")),
        uptime=fmt_uptime(metrics.get("uptime_seconds")),
    )


def clients_text(lang: str) -> str:
    d = run_helper("snapshot")
    prefs = get_preferences()
    now = time.time()
    threshold = int(prefs.get("online_threshold_seconds") or 180)
    peers = d.get("peers") or []
    if not peers:
        return tr(lang, "no_clients")
    lines = [tr(lang, "clients_title", total=len(peers)), ""]
    for p in peers[:50]:
        hs = int(p.get("latest_handshake") or 0)
        is_on = hs > 0 and now - hs <= threshold
        icon = "🟢" if is_on else "🔴"
        line = f"{icon} {p.get('name') or 'Peer'} · {p.get('vpn_address') or '—'}"
        if is_on and p.get("endpoint"):
            line += f"\n   ↳ {p.get('endpoint')}"
        lines.append(line)
    if len(peers) > 50:
        lines.append(f"… +{len(peers)-50}")
    return "\n".join(lines)


def delete_keyboard(lang: str, peers: list[dict[str, Any]]) -> dict[str, Any]:
    rows: list[list[dict[str, str]]] = []
    for p in peers[:40]:
        name = str(p.get("name") or "Peer")[:32]
        addr = str(p.get("vpn_address") or "")[:20]
        key = str(p.get("public_key") or "")
        if key:
            rows.append([{"text": f"🗑 {name} · {addr}", "callback_data": f"delpick:{key}"}])
    rows.append([{"text": tr(lang, "back"), "callback_data": "menu"}])
    return {"inline_keyboard": rows}


def config_keyboard(lang: str, peers: list[dict[str, Any]]) -> dict[str, Any]:
    rows: list[list[dict[str, str]]] = []
    for p in peers[:40]:
        name = str(p.get("name") or "Peer")[:30]
        addr = str(p.get("vpn_address") or "")[:20]
        key = str(p.get("public_key") or "")
        if key:
            icon = "📄" if p.get("managed") else "🔒"
            rows.append([{"text": f"{icon} {name} · {addr}", "callback_data": f"cfgpick:{key}"}])
    rows.append([{"text": tr(lang, "back"), "callback_data": "menu"}])
    return {"inline_keyboard": rows}


def handle_message(update: dict[str, Any], settings: dict[str, Any], token: str, lang: str) -> None:
    message = update.get("message") or {}
    chat_id = int((message.get("chat") or {}).get("id") or 0)
    user_id = int((message.get("from") or {}).get("id") or 0)
    text = str(message.get("text") or "").strip()
    if text in {"/start", "/menu"}:
        PENDING.pop(user_id, None)
        send_message(token, chat_id, tr(lang, "welcome"), main_keyboard(lang))
        return
    if text == "/cancel":
        PENDING.pop(user_id, None)
        send_message(token, chat_id, tr(lang, "cancelled"), main_keyboard(lang))
        return
    pending = PENDING.get(user_id)
    if not pending:
        send_message(token, chat_id, tr(lang, "unknown"), main_keyboard(lang))
        return
    if pending.get("step") == "name":
        name = text.strip()
        if not name or len(name) > 64 or any(ord(ch) < 32 for ch in name):
            send_message(token, chat_id, tr(lang, "error", error="Peer name must be 1–64 characters."))
            return
        endpoint = str(settings.get("default_endpoint") or "").strip()
        pending["name"] = name
        if not endpoint:
            pending["step"] = "endpoint"
            send_message(token, chat_id, tr(lang, "create_endpoint"))
            return
        finish_create(user_id, chat_id, token, lang, settings, name, endpoint)
        return
    if pending.get("step") == "endpoint":
        endpoint = text.strip()
        try:
            set_default_endpoint(endpoint)
        except Exception as exc:
            send_message(token, chat_id, tr(lang, "error", error=str(exc)))
            return
        name = str(pending.get("name") or "Peer")
        settings = get_telegram_settings(include_token=True)
        finish_create(user_id, chat_id, token, lang, settings, name, endpoint)


def finish_create(user_id: int, chat_id: int, token: str, lang: str, settings: dict[str, Any], name: str, endpoint_host: str) -> None:
    PENDING.pop(user_id, None)
    send_message(token, chat_id, tr(lang, "creating"))
    snapshot = run_helper("snapshot")
    port = int(snapshot.get("listen_port") or ((snapshot.get("config") or {}).get("interface") or {}).get("listen_port") or 51820)
    endpoint = f"{endpoint_host}:{port}"
    result = run_helper(
        "create_client",
        {
            "name": name,
            "type": "client",
            "vpn_address": "",
            "remote_networks": [],
            "persistent_keepalive": 25,
            "endpoint": endpoint,
            "client_allowed_ips": ["0.0.0.0/0"],
            "dns": settings.get("default_dns") or [],
        },
    )
    public_key = str(result.get("public_key") or "")
    send_message(token, chat_id, tr(lang, "created", name=name, address=result.get("vpn_address") or "—", endpoint=endpoint), main_keyboard(lang))
    try:
        config = run_helper("client_config", {"public_key": public_key})
        send_client_files(token, chat_id, config, lang)
    except Exception as exc:
        send_message(token, chat_id, tr(lang, "config_unavailable", error=str(exc)), main_keyboard(lang))


def handle_callback(update: dict[str, Any], settings: dict[str, Any], token: str, lang: str) -> None:
    callback = update.get("callback_query") or {}
    callback_id = str(callback.get("id") or "")
    data = str(callback.get("data") or "")
    message = callback.get("message") or {}
    chat_id = int((message.get("chat") or {}).get("id") or 0)
    message_id = int(message.get("message_id") or 0)
    user_id = int((callback.get("from") or {}).get("id") or 0)
    answer_callback(token, callback_id)
    if data == "menu":
        PENDING.pop(user_id, None)
        edit_message(token, chat_id, message_id, tr(lang, "welcome"), main_keyboard(lang))
        return
    if data == "status":
        edit_message(token, chat_id, message_id, server_status_text(lang), back_keyboard(lang))
        return
    if data == "clients":
        edit_message(token, chat_id, message_id, clients_text(lang), back_keyboard(lang))
        return
    if data == "create":
        PENDING[user_id] = {"step": "name", "created_at": int(time.time())}
        send_message(token, chat_id, tr(lang, "create_name"))
        return
    if data == "configs":
        snap = run_helper("snapshot")
        peers = snap.get("peers") or []
        if not peers:
            edit_message(token, chat_id, message_id, tr(lang, "no_configs"), back_keyboard(lang))
        else:
            edit_message(token, chat_id, message_id, tr(lang, "choose_config"), config_keyboard(lang, peers))
        return
    if data.startswith("cfgpick:"):
        public_key = data.split(":", 1)[1]
        snap = run_helper("snapshot")
        peer = next((p for p in snap.get("peers") or [] if p.get("public_key") == public_key), None)
        if not peer:
            edit_message(token, chat_id, message_id, tr(lang, "no_configs"), back_keyboard(lang))
            return
        if not peer.get("managed"):
            edit_message(token, chat_id, message_id, tr(lang, "legacy_config_unavailable"), back_keyboard(lang))
            return
        name = str(peer.get("name") or "Peer")
        edit_message(token, chat_id, message_id, tr(lang, "sending_config", name=name), back_keyboard(lang))
        config = run_helper("client_config", {"public_key": public_key})
        send_client_files(token, chat_id, config, lang)
        send_message(token, chat_id, tr(lang, "config_sent", name=name), main_keyboard(lang))
        return
    if data == "delete":
        snap = run_helper("snapshot")
        peers = snap.get("peers") or []
        if not peers:
            edit_message(token, chat_id, message_id, tr(lang, "no_clients"), back_keyboard(lang))
        else:
            edit_message(token, chat_id, message_id, tr(lang, "choose_delete"), delete_keyboard(lang, peers))
        return
    if data.startswith("delpick:"):
        public_key = data.split(":", 1)[1]
        snap = run_helper("snapshot")
        peer = next((p for p in snap.get("peers") or [] if p.get("public_key") == public_key), None)
        if not peer:
            send_message(token, chat_id, tr(lang, "error", error="Peer not found"), main_keyboard(lang))
            return
        keyboard = {"inline_keyboard": [[{"text": tr(lang, "yes"), "callback_data": f"delyes:{public_key}"}, {"text": tr(lang, "no"), "callback_data": "menu"}]]}
        edit_message(token, chat_id, message_id, tr(lang, "confirm_delete", name=peer.get("name") or "Peer", address=peer.get("vpn_address") or "—"), keyboard)
        return
    if data.startswith("delyes:"):
        public_key = data.split(":", 1)[1]
        snap = run_helper("snapshot")
        peer = next((p for p in snap.get("peers") or [] if p.get("public_key") == public_key), None)
        name = str((peer or {}).get("name") or "Peer")
        run_helper("delete_client", {"public_key": public_key})
        edit_message(token, chat_id, message_id, tr(lang, "deleted", name=name), main_keyboard(lang))
        return
    if data == "start":
        run_helper("wireguard_start")
        edit_message(token, chat_id, message_id, tr(lang, "started"), main_keyboard(lang))
        return
    if data == "stop":
        keyboard = {"inline_keyboard": [[{"text": tr(lang, "yes"), "callback_data": "stop_yes"}, {"text": tr(lang, "no"), "callback_data": "menu"}]]}
        edit_message(token, chat_id, message_id, tr(lang, "confirm_stop"), keyboard)
        return
    if data == "restart":
        keyboard = {"inline_keyboard": [[{"text": tr(lang, "yes"), "callback_data": "restart_yes"}, {"text": tr(lang, "no"), "callback_data": "menu"}]]}
        edit_message(token, chat_id, message_id, tr(lang, "confirm_restart"), keyboard)
        return
    if data == "stop_yes":
        run_helper("wireguard_stop")
        edit_message(token, chat_id, message_id, tr(lang, "stopped_ok"), main_keyboard(lang))
        return
    if data == "restart_yes":
        run_helper("wireguard_restart")
        edit_message(token, chat_id, message_id, tr(lang, "restarted"), main_keyboard(lang))
        return


def handle_update(update: dict[str, Any], settings: dict[str, Any], token: str) -> None:
    user = actor(update)
    lang = lang_for(user, settings)
    chat_id = chat_id_from(update)
    if chat_id <= 0:
        return
    if not is_private(update):
        try:
            send_message(token, chat_id, tr(lang, "private_only"))
        except Exception:
            pass
        return
    if not allowed(update, settings):
        try:
            send_message(token, chat_id, tr(lang, "denied", user_id=int(user.get("id") or 0)))
        except Exception:
            pass
        return
    try:
        if update.get("callback_query"):
            handle_callback(update, settings, token, lang)
        elif update.get("message"):
            handle_message(update, settings, token, lang)
    except HelperError as exc:
        send_message(token, chat_id, tr(lang, "error", error=str(exc)), main_keyboard(lang))
    except Exception as exc:
        send_message(token, chat_id, tr(lang, "error", error=str(exc)), main_keyboard(lang))


def cleanup_pending() -> None:
    cutoff = time.time() - 1800
    stale = [uid for uid, state in PENDING.items() if int(state.get("created_at") or 0) < cutoff]
    for uid in stale:
        PENDING.pop(uid, None)


def main() -> int:
    init_telegram_settings()
    last_token = ""
    while True:
        try:
            settings = get_telegram_settings(include_token=True)
            token = str(settings.get("bot_token") or "")
            if not settings.get("enabled") or not token:
                last_token = ""
                time.sleep(3)
                continue
            if token != last_token:
                try:
                    me = telegram_api_call(token, "getMe", {}, timeout=12) or {}
                    username = str(me.get("username") or "")
                    telegram_api_call(token, "deleteWebhook", {"drop_pending_updates": False}, timeout=12)
                    update_telegram_runtime(bot_username=username, last_error="")
                    last_token = token
                except Exception as exc:
                    update_telegram_runtime(last_error=str(exc))
                    time.sleep(5)
                    continue
            offset = int(settings.get("update_offset") or 0)
            updates = telegram_api_call(
                token,
                "getUpdates",
                {"offset": offset, "timeout": 25, "allowed_updates": ["message", "callback_query"]},
                timeout=35,
            ) or []
            update_telegram_runtime(last_error="", last_poll_at=int(time.time()))
            for update in updates:
                update_id = int(update.get("update_id") or 0)
                if update_id:
                    # Persist first so destructive button presses are not replayed after a daemon restart.
                    set_update_offset(update_id + 1)
                settings = get_telegram_settings(include_token=True)
                handle_update(update, settings, token)
            cleanup_pending()
        except KeyboardInterrupt:
            return 0
        except Exception as exc:
            try:
                update_telegram_runtime(last_error=str(exc))
            except Exception:
                pass
            time.sleep(3)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
