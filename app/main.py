from __future__ import annotations

import base64
import io
import ipaddress
import json
import os
import re
import secrets
import threading
import time
from pathlib import Path

import qrcode
import qrcode.image.svg
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response, FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.middleware.sessions import SessionMiddleware
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from app.core.auth import (
    authenticate, begin_mfa_setup, confirm_mfa_setup, create_user, delete_user, disable_mfa,
    get_user, init_database, list_users, load_session_secret, record_login_success,
    regenerate_mfa_recovery_codes, set_password, update_user_email, user_count,
    verify_password, verify_user_mfa,
)
from app.core.auth import session_user_state
from app.core.metrics_read import metrics_history as read_metrics_history
from app.core.audit import init_audit_database, list_audit, merge_wireguard_last_seen, record_wireguard_connections, write_audit
from app.core.helper import HelperError, run_helper
from app.core.telegram_lifecycle import sync_telegram_service
from app.core.site_discovery import scan as discover_site_hosts
from app.core.settings import APP_NAME, ONLINE_THRESHOLD_SECONDS, REFRESH_SECONDS, SESSION_MAX_AGE_SECONDS, VERSION, WG_INTERFACE
from app.core.preferences import get_preferences, init_preferences, update_preferences
from app.core.telegram_config import get_telegram_settings, init_telegram_settings, test_telegram_connection, update_telegram_settings
from app.core.mail_config import (
    get_mail_settings, init_mail_settings, mask_email, password_recovery_available,
    send_test_email, update_mail_settings,
)
from app.core.password_reset import (
    confirm_password_reset, init_password_reset_database, issue_password_reset,
    public_reset_request_allowed, request_password_reset,
)
from app.core.help_content import get_help_sections
from app.core.vps import (
    delete_vps_candidate, detach_vps, init_vps_database, install_relay, list_vps,
    preflight_vps, reconcile_local_relays, relay_health, save_vps_candidate,
)
from app.core.nodes import (
    DEFAULT_LISTEN_PORT as NODE_DEFAULT_LISTEN_PORT,
    DEFAULT_TRANSPORT_NETWORK as NODE_DEFAULT_TRANSPORT_NETWORK,
    connect_to_hub, create_join_code, disable_nodes, enable_hub, get_nodes_status,
    init_nodes_database, node_control_server_loop, node_details, reconcile_node,
    remove_peer, sync_spoke_once, update_local_settings,
)

BASE_DIR = Path(__file__).resolve().parent
LOCALE_DIR = BASE_DIR / "locales"
SUPPORTED_LANGUAGES = {"en", "ru", "de", "fr", "it", "es", "pl"}
DEFAULT_LANGUAGE = "en"
PROCESS_INSTANCE = secrets.token_urlsafe(12)
MFA_CHALLENGE_MAX_AGE_SECONDS = 5 * 60
MFA_CHALLENGE_MAX_ATTEMPTS = 8


def _load_locales() -> dict[str, dict[str, str]]:
    result: dict[str, dict[str, str]] = {}
    for language in SUPPORTED_LANGUAGES:
        path = LOCALE_DIR / f"{language}.json"
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            result[language] = {str(k): str(v) for k, v in data.items()}
        except Exception:
            result[language] = {}
    return result


LOCALES = _load_locales()
# Sparse translation overrides are resolved against English at startup.
# This preserves meaning for untranslated strings and newly added keys.
for _lang, _messages in LOCALES.items():
    if _lang != DEFAULT_LANGUAGE:
        LOCALES[_lang] = {**LOCALES.get(DEFAULT_LANGUAGE, {}), **_messages}
templates = Jinja2Templates(directory=str(BASE_DIR / "templates"))
app = FastAPI(title=APP_NAME, version=VERSION, docs_url=None, redoc_url=None)
app.mount("/static", StaticFiles(directory=str(BASE_DIR / "static")), name="static")
init_database()
init_audit_database()
init_preferences()
init_telegram_settings()
init_mail_settings()
init_password_reset_database()
init_vps_database()
init_nodes_database()
# Installed Relay state is durable in SQLite. If this is a restored/reinstalled
# WGTools host, rebuild only the missing local transport and reuse the VPS tenant.
reconcile_local_relays()
reconcile_node()

_metrics_sampler_started = False
_update_notice_started = False
_wg_connection_audit_started = False
_node_sync_started = False
_node_control_thread: threading.Thread | None = None


def _metrics_sampler_loop() -> None:
    # Keep a rolling host history even when nobody has the Dashboard open.
    while True:
        try:
            run_helper("metrics_sample")
        except Exception:
            pass
        time.sleep(60)


@app.on_event("startup")
def _start_metrics_sampler() -> None:
    global _metrics_sampler_started
    if _metrics_sampler_started:
        return
    _metrics_sampler_started = True
    threading.Thread(target=_metrics_sampler_loop, name="wgtools-metrics", daemon=True).start()


def _update_notice_loop() -> None:
    # The helper caches GitHub metadata for six hours. Polling this inexpensive
    # cached action keeps the notification fresh without tying checks to an open browser.
    while True:
        try:
            run_helper("update_notice")
        except Exception:
            pass
        time.sleep(10 * 60)


@app.on_event("startup")
def _start_update_notice_checker() -> None:
    global _update_notice_started
    if _update_notice_started:
        return
    _update_notice_started = True
    threading.Thread(target=_update_notice_loop, name="wgtools-update-notice", daemon=True).start()


def _wg_connection_audit_loop() -> None:
    while True:
        try:
            online_threshold = int(get_preferences().get("online_threshold_seconds") or ONLINE_THRESHOLD_SECONDS)
            interfaces = run_helper("interfaces_list")
            for item in interfaces.get("interfaces") or []:
                iface = str(item.get("name") or "").strip()
                if not iface or not item.get("configured") or is_internal_interface(iface):
                    continue
                try:
                    snapshot = run_helper("snapshot", {"view": "peers"}, interface=iface)
                    record_wireguard_connections(iface, list(snapshot.get("peers") or []), online_threshold)
                except Exception:
                    continue
        except Exception:
            pass
        time.sleep(60)


@app.on_event("startup")
def _start_wg_connection_audit() -> None:
    global _wg_connection_audit_started
    if _wg_connection_audit_started:
        return
    _wg_connection_audit_started = True
    threading.Thread(target=_wg_connection_audit_loop, name="wgtools-wg-audit", daemon=True).start()


def _node_sync_loop() -> None:
    while True:
        try:
            sync_spoke_once()
        except Exception:
            pass
        time.sleep(15)


@app.on_event("startup")
def _start_node_sync() -> None:
    global _node_sync_started
    if _node_sync_started:
        return
    _node_sync_started = True
    threading.Thread(target=_node_sync_loop, name="wgtools-node-sync", daemon=True).start()


@app.on_event("startup")
def _start_node_control() -> None:
    global _node_control_thread
    if _node_control_thread is not None and _node_control_thread.is_alive():
        return
    _node_control_thread = threading.Thread(
        target=node_control_server_loop,
        name="wgtools-node-control",
        daemon=True,
    )
    _node_control_thread.start()


class CreateServerRequest(BaseModel):
    display_name: str = Field(default="", max_length=64)
    vpn_network: str = Field(min_length=3, max_length=64)
    server_address: str = Field(default="", max_length=64)
    listen_port: int = Field(default=51820, ge=1, le=65535)
    mtu: int = Field(default=0, ge=0, le=65535)
    uplink_interface: str = Field(min_length=1, max_length=15)
    gateway: str = Field(default="", max_length=64)
    local_network: str = Field(default="", max_length=64)
    policy_table: str = Field(default="", max_length=12)
    nat_enabled: bool = True
    ip_forwarding: bool = True


class CreateInterfaceRequest(CreateServerRequest):
    interface: str = Field(min_length=1, max_length=15, pattern=r"^[A-Za-z0-9_.-]+$")


class InterfaceNameRequest(BaseModel):
    interface: str = Field(min_length=1, max_length=15, pattern=r"^[A-Za-z0-9_.-]+$")
    display_name: str = Field(default="", max_length=64)


class InterfaceDeleteRequest(BaseModel):
    interface: str = Field(min_length=1, max_length=15, pattern=r"^[A-Za-z0-9_.-]+$")


class ServerSettingsRequest(BaseModel):
    vpn_network: str = Field(min_length=3, max_length=64)
    server_address: str = Field(min_length=3, max_length=64)
    listen_port: int = Field(default=51820, ge=1, le=65535)
    mtu: int = Field(default=0, ge=0, le=65535)
    uplink_interface: str = Field(min_length=1, max_length=15)
    gateway: str = Field(default="", max_length=64)
    local_network: str = Field(default="", max_length=64)
    policy_table: str = Field(default="", max_length=12)
    nat_enabled: bool = True
    ip_forwarding: bool = True
    forward_from_vpn: bool = True
    forward_to_vpn: bool = True


class HttpsRequest(BaseModel):
    target_type: str = Field(default="domain", max_length=16)
    target: str = Field(min_length=1, max_length=255)
    email: str = Field(min_length=3, max_length=254)
    https_port: int = Field(default=443, ge=1, le=65535)
    access_path: str = Field(default="", max_length=100)


class HttpsPortsRequest(BaseModel):
    https_port: int = Field(default=443, ge=1, le=65535)


class ClientRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    type: str = Field(default="client", max_length=32)
    vpn_address: str = Field(default="", max_length=64)
    remote_networks: list[str] = Field(default_factory=list)
    persistent_keepalive: int = Field(default=25, ge=0, le=65535)
    endpoint: str = Field(default="", max_length=255)
    client_allowed_ips: list[str] = Field(default_factory=list)
    route_preset: str = Field(default="", max_length=32)
    protect_local_networks: bool = False
    local_access_exceptions: list[str] = Field(default_factory=list)
    dns: list[str] = Field(default_factory=list)
    group_id: str = Field(default="", max_length=64)
    policy_mode: str = Field(default="", max_length=16)
    internet_access: str = Field(default="", max_length=16)
    local_access: str = Field(default="", max_length=16)
    policy_allow: list[str] = Field(default_factory=list)
    policy_deny: list[str] = Field(default_factory=list)
    config_mode: str = Field(default="", max_length=16)
    use_preshared_key: bool = True
    peer_isolation: bool = False
    expires_at: int = Field(default=0, ge=0, le=4102444800)
    expiration_action: str = Field(default="delete", max_length=16)
    access_schedule_enabled: bool = False
    access_schedule_days: list[int] = Field(default_factory=list)
    access_schedule_start: str = Field(default="08:00", max_length=5)
    access_schedule_end: str = Field(default="19:00", max_length=5)
    connection_mode: str = Field(default="direct", max_length=16)
    relay_vps_id: str = Field(default="", max_length=64)


class UpdateClientRequest(ClientRequest):
    public_key: str = Field(min_length=20, max_length=128)


class ClientKeyRequest(BaseModel):
    public_key: str = Field(min_length=20, max_length=128)


class ClientGroupRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    description: str = Field(default="", max_length=240)
    internet_access: str = Field(default="allow", max_length=16)
    local_access: str = Field(default="allow", max_length=16)
    policy_allow: list[str] = Field(default_factory=list)
    policy_deny: list[str] = Field(default_factory=list)
    route_preset: str = Field(default="full", max_length=32)
    client_allowed_ips: list[str] = Field(default_factory=list)
    dns: list[str] = Field(default_factory=list)
    persistent_keepalive: int = Field(default=25, ge=0, le=65535)


class UpdateClientGroupRequest(ClientGroupRequest):
    group_id: str = Field(min_length=3, max_length=64)


class DeleteClientGroupRequest(BaseModel):
    group_id: str = Field(min_length=3, max_length=64)
    move_to_group_id: str = Field(default="", max_length=64)


class VpsPreflightRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    host: str = Field(min_length=1, max_length=255)
    ssh_port: int = Field(default=22, ge=1, le=65535)
    ssh_user: str = Field(min_length=1, max_length=64)
    auth_method: str = Field(default="password", max_length=16)
    password: str = Field(default="", max_length=512)
    private_key: str = Field(default="", max_length=32768)
    key_passphrase: str = Field(default="", max_length=512)
    endpoint_domain: str = Field(default="", max_length=255)
    relay_port: int = Field(default=51820, ge=1, le=65535)
    transport_port: int = Field(default=51900, ge=1, le=65535)


class VpsCandidateSaveRequest(VpsPreflightRequest):
    preflight: dict = Field(default_factory=dict)


class VpsInstallRequest(BaseModel):
    auth_method: str = Field(default="password", max_length=16)
    password: str = Field(default="", max_length=512)
    private_key: str = Field(default="", max_length=32768)
    key_passphrase: str = Field(default="", max_length=512)


class RouteRequest(BaseModel):
    network: str = Field(min_length=1, max_length=64)
    gateway: str = Field(default="", max_length=64)
    device: str = Field(default="", max_length=15)
    table: str = Field(default="main", max_length=16)


class UpdateRouteRequest(RouteRequest):
    original_command: str = Field(min_length=3, max_length=1024)


class RouteKeyRequest(BaseModel):
    original_command: str = Field(min_length=3, max_length=1024)


class AccessRuleRequest(BaseModel):
    source: str = Field(default="", max_length=64)
    destination: str = Field(default="", max_length=512)
    action: str = Field(default="REJECT", max_length=16)
    protocol: str = Field(default="any", max_length=16)
    destination_port: str = Field(default="", max_length=16)


class UpdateAccessRuleRequest(AccessRuleRequest):
    original_command: str = Field(min_length=3, max_length=2048)


class AccessRuleKeyRequest(BaseModel):
    original_command: str = Field(min_length=3, max_length=2048)


class PortForwardRequest(BaseModel):
    uplink: str = Field(min_length=1, max_length=15)
    public_ip: str = Field(min_length=7, max_length=15)
    protocol: str = Field(default="tcp", max_length=8)
    external_port: int = Field(ge=1024, le=65535)
    peer_ip: str = Field(min_length=7, max_length=15)
    target_type: str = Field(default='client', max_length=16)
    target_ip: str = Field(default='', max_length=15)
    target_port: int = Field(ge=1, le=65535)


class PortForwardIdRequest(BaseModel):
    id: str = Field(min_length=16, max_length=64)


class PortForwardToggleRequest(PortForwardIdRequest):
    enabled: bool


class RawConfigRequest(BaseModel):
    content: str = Field(min_length=1, max_length=1024 * 1024)


class AuthRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)
    email: str = Field(default="", max_length=254)


class UserEmailRequest(BaseModel):
    email: str = Field(default="", max_length=254)


class MfaCodeRequest(BaseModel):
    code: str = Field(min_length=6, max_length=32)


class MfaPasswordRequest(BaseModel):
    password: str = Field(min_length=1, max_length=256)


class MfaManageRequest(BaseModel):
    password: str = Field(min_length=1, max_length=256)
    code: str = Field(min_length=6, max_length=32)


class MailSettingsRequest(BaseModel):
    enabled: bool = False
    smtp_host: str = Field(default="", max_length=253)
    smtp_port: int = Field(default=587, ge=1, le=65535)
    security: str = Field(default="starttls", max_length=16)
    username: str = Field(default="", max_length=254)
    password: str = Field(default="", max_length=512)
    clear_password: bool = False
    from_email: str = Field(default="", max_length=254)
    from_name: str = Field(default="WGTools", max_length=120)


class MailTestRequest(BaseModel):
    recipient: str = Field(min_length=3, max_length=254)


class PasswordResetRequest(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)


class PasswordResetConfirmRequest(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)
    code: str = Field(min_length=6, max_length=6)
    password: str = Field(min_length=8, max_length=256)


class NodeHubEnableRequest(BaseModel):
    node_name: str = Field(default="", max_length=64)
    listen_port: int = Field(default=NODE_DEFAULT_LISTEN_PORT, ge=1, le=65535)
    transport_network: str = Field(default=NODE_DEFAULT_TRANSPORT_NETWORK, max_length=64)
    published_networks: list[str] | None = None
    extra_networks: list[str] = Field(default_factory=list)


class NodeConnectRequest(BaseModel):
    node_name: str = Field(default="", max_length=64)
    hub_endpoint: str = Field(min_length=1, max_length=320)
    join_code: str = Field(min_length=8, max_length=256)
    published_networks: list[str] | None = None
    extra_networks: list[str] = Field(default_factory=list)


class NodeSettingsRequest(BaseModel):
    node_name: str = Field(default="", max_length=64)
    panel_url: str = Field(default="", max_length=512)
    published_networks: list[str] | None = None
    extra_networks: list[str] = Field(default_factory=list)


class AppSettingsRequest(BaseModel):
    refresh_seconds: int = Field(default=5, ge=2, le=60)
    online_threshold_seconds: int = Field(default=180, ge=30, le=3600)
    backup_retention: int = Field(default=20, ge=1, le=200)


class NetworkTraceRequest(BaseModel):
    target: str = Field(min_length=1, max_length=320)
    geolocate: bool = True
    language: str = Field(default="en", max_length=8)


class PasswordRequest(BaseModel):
    password: str = Field(min_length=1, max_length=256)


class UpdateApplyRequest(BaseModel):
    tag: str = Field(min_length=2, max_length=64)


class TelegramSettingsRequest(BaseModel):
    enabled: bool = False
    bot_token: str = Field(default="", max_length=256)
    clear_token: bool = False
    allowed_user_ids: list[int] = Field(default_factory=list)
    default_endpoint: str = Field(default="", max_length=253)
    default_dns: list[str] = Field(default_factory=list)
    language: str = Field(default="auto", max_length=8)


def request_language(request: Request) -> str:
    value = (request.cookies.get("wgtools_language") or DEFAULT_LANGUAGE).strip().lower()
    return value if value in SUPPORTED_LANGUAGES else DEFAULT_LANGUAGE


IFACE_RE = re.compile(r"^[A-Za-z0-9_.-]{1,15}$")
INTERNAL_INTERFACE_PREFIXES = ("wgrly", "wgnode")


def is_internal_interface(name: str) -> bool:
    value = str(name or "").strip().lower()
    return any(value.startswith(prefix) for prefix in INTERNAL_INTERFACE_PREFIXES)


def request_interface(request: Request) -> str:
    value = (request.cookies.get("wgtools_interface") or WG_INTERFACE).strip()
    if not IFACE_RE.fullmatch(value) or is_internal_interface(value):
        fallback = str(WG_INTERFACE or "wg0").strip()
        return fallback if IFACE_RE.fullmatch(fallback) and not is_internal_interface(fallback) else "wg0"
    return value


def request_base_path(request: Request) -> str:
    value = str(request.scope.get("root_path") or "").rstrip("/")
    return value if value.startswith("/") else ""


def request_route_path(request: Request) -> str:
    path = request.url.path
    base = request_base_path(request)
    if base and path.startswith(base):
        path = path[len(base):] or "/"
    return path


def app_url(request: Request, path: str) -> str:
    base = request_base_path(request)
    suffix = path if path.startswith("/") else f"/{path}"
    return f"{base}{suffix}" or "/"


def render(request: Request, template: str, page: str, title_key: str) -> HTMLResponse:
    language = request_language(request)
    messages = LOCALES.get(language) or LOCALES.get(DEFAULT_LANGUAGE, {})
    preferences = get_preferences()

    def tr(key: str, fallback: str | None = None) -> str:
        return messages.get(key) or fallback or key

    messages_json = json.dumps(messages, ensure_ascii=False).replace("</", "<\\/")
    return templates.TemplateResponse(
        request=request,
        name=template,
        context={
            "app_name": APP_NAME,
            "version": VERSION,
            "asset_rev": PROCESS_INSTANCE,
            "page": page,
            "base_path": request_base_path(request),
            "title_key": title_key,
            "interface": request_interface(request),
            "refresh_seconds": preferences["refresh_seconds"],
            "online_threshold": preferences["online_threshold_seconds"],
            "backup_retention": preferences["backup_retention"],
            "language": language,
            "messages_json": messages_json,
            "tr": tr,
            "current_user": request.state.current_user,
            "help_sections": get_help_sections(language),
        },
        headers={"X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet"},
    )


def render_auth(request: Request, template: str, page: str, error: str = "") -> HTMLResponse:
    language = request_language(request)
    messages = LOCALES.get(language) or LOCALES.get(DEFAULT_LANGUAGE, {})

    def tr(key: str, fallback: str | None = None) -> str:
        return messages.get(key) or fallback or key

    return templates.TemplateResponse(
        request=request,
        name=template,
        context={
            "app_name": APP_NAME,
            "version": VERSION,
            "asset_rev": PROCESS_INSTANCE,
            "page": page,
            "base_path": request_base_path(request),
            "language": language,
            "tr": tr,
            "error": error,
            "password_recovery_available": password_recovery_available(),
        },
        headers={"X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet"},
    )


def request_ip(request: Request | None) -> str:
    if request is None or request.client is None:
        return ""
    return str(request.client.host or "")[:120]


def audit_username(request: Request | None = None, fallback: str = "system") -> str:
    if request is not None:
        current = getattr(request.state, "current_user", None)
        if current and current.get("username"):
            return str(current["username"])
    return fallback


def audit_action(request: Request | None, action: str, *, object: str = "", result: str = "ok", details: dict | None = None) -> None:
    try:
        write_audit(audit_username(request), action, object=object, result=result, details=details)
    except Exception:
        pass


PUBLIC_PREFIXES = ("/static/",)
PUBLIC_PATHS = {
    "/healthz", "/robots.txt", "/login", "/setup", "/forgot-password",
    "/api/auth/login", "/api/auth/setup", "/api/auth/mfa",
    "/api/auth/password-reset/request", "/api/auth/password-reset/confirm",
}


@app.middleware("http")
async def require_authentication(request: Request, call_next):
    path = request_route_path(request)
    if path in PUBLIC_PATHS or path.startswith(PUBLIC_PREFIXES):
        response = await call_next(request)
        if (request.method in ("GET", "HEAD")
                and path in ("/static/css/app.css", "/static/js/app.js", "/static/js/i18n.js")
                and request.query_params.get("v") == VERSION
                and request.query_params.get("r") == PROCESS_INSTANCE
                and response.status_code in (200, 304)):
            response.headers["Cache-Control"] = "private, max-age=31536000, immutable"
        return response

    user_id = request.session.get("user_id")
    # SQLite must not block the ASGI event loop. Re-read session state on every
    # request; password/MFA changes and deleted users remain effective immediately.
    users_exist, current = await run_in_threadpool(session_user_state, int(user_id) if user_id else None)
    if user_id and not current:
        request.session.clear()
    if current:
        current_version = int(current.get("session_version") or 1)
        session_version = request.session.get("session_version")
        if session_version is None:
            # Sessions created before this feature may be upgraded only while the
            # account still has its initial session version. After any password
            # change/reset, an old cookie without a version must be rejected.
            if current_version == 1:
                request.session["session_version"] = current_version
            else:
                request.session.clear()
                current = None
        elif int(session_version) != current_version:
            request.session.clear()
            current = None

    if not users_exist:
        if path.startswith("/api/"):
            return JSONResponse(status_code=428, content={"ok": False, "error": "Initial user setup is required"})
        return RedirectResponse(url=app_url(request, "/setup"), status_code=303)

    if not current:
        if path.startswith("/api/"):
            return JSONResponse(status_code=401, content={"ok": False, "error": "Authentication required"})
        next_path = path if path.startswith("/") else "/"
        return RedirectResponse(url=f"{app_url(request, '/login')}?next={next_path}", status_code=303)

    request.state.current_user = current
    return await call_next(request)


# SessionMiddleware is registered after the authentication middleware so it wraps it
# and request.session is available inside the guard.
app.add_middleware(
    SessionMiddleware,
    secret_key=load_session_secret(),
    session_cookie="wgtools_session",
    max_age=SESSION_MAX_AGE_SECONDS,
    same_site="lax",
    https_only=False,
)


@app.get("/robots.txt", include_in_schema=False)
def robots_txt():
    return Response(
        content="User-agent: *\nDisallow: /\n",
        media_type="text/plain",
        headers={"X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet"},
    )


@app.get("/setup", response_class=HTMLResponse)
def setup_page(request: Request):
    if user_count() > 0:
        return RedirectResponse(url=app_url(request, "/login"), status_code=303)
    return render_auth(request, "setup.html", "setup")


@app.get("/login", response_class=HTMLResponse)
def login_page(request: Request):
    if user_count() == 0:
        return RedirectResponse(url=app_url(request, "/setup"), status_code=303)
    user_id = request.session.get("user_id")
    if user_id and get_user(int(user_id)):
        return RedirectResponse(url=app_url(request, "/"), status_code=303)
    return render_auth(request, "login.html", "login")


@app.get("/forgot-password", response_class=HTMLResponse)
def forgot_password_page(request: Request):
    if user_count() == 0:
        return RedirectResponse(url=app_url(request, "/setup"), status_code=303)
    return render_auth(request, "forgot_password.html", "forgot-password")


@app.post("/api/auth/setup")
def api_auth_setup(request: Request, payload: AuthRequest):
    if user_count() > 0:
        return JSONResponse(status_code=409, content={"ok": False, "error": "Initial setup has already been completed"})
    try:
        user = create_user(payload.username, payload.password, payload.email)
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})
    request.session.clear()
    request.session["user_id"] = int(user["id"])
    request.session["session_version"] = int(user.get("session_version") or 1)
    try:
        write_audit(str(user["username"]), "auth.first_user_created", object=user["username"], result="created")
    except Exception:
        pass
    return {"ok": True, "user": user}


@app.post("/api/auth/login")
def api_auth_login(request: Request, payload: AuthRequest):
    user = authenticate(payload.username, payload.password, record_login=False)
    if not user:
        try:
            ip = request_ip(request)
            obj = f"login · IP {ip}" if ip else "login"
            write_audit(str(payload.username or "unknown"), "auth.login_failed", object=obj, result="invalid credentials")
        except Exception:
            pass
        return JSONResponse(status_code=401, content={"ok": False, "error": "Invalid username or password"})

    if bool(user.get("mfa_enabled")):
        request.session.clear()
        request.session["mfa_user_id"] = int(user["id"])
        request.session["mfa_session_version"] = int(user.get("session_version") or 1)
        request.session["mfa_started_at"] = int(time.time())
        request.session["mfa_attempts"] = 0
        return {"ok": True, "mfa_required": True}

    user = record_login_success(int(user["id"]))
    request.session.clear()
    request.session["user_id"] = int(user["id"])
    request.session["session_version"] = int(user.get("session_version") or 1)
    try:
        write_audit(str(user["username"]), "auth.login", object=user["username"], result="ok")
    except Exception:
        pass
    return {"ok": True, "user": user, "mfa_required": False}


@app.post("/api/auth/mfa")
def api_auth_mfa(request: Request, payload: MfaCodeRequest):
    user_id = int(request.session.get("mfa_user_id") or 0)
    started_at = int(request.session.get("mfa_started_at") or 0)
    expected_version = int(request.session.get("mfa_session_version") or 0)
    now = int(time.time())
    attempts = int(request.session.get("mfa_attempts") or 0)
    user = get_user(user_id) if user_id else None
    if (not user or not bool(user.get("mfa_enabled")) or not started_at
            or now - started_at > MFA_CHALLENGE_MAX_AGE_SECONDS
            or attempts >= MFA_CHALLENGE_MAX_ATTEMPTS
            or expected_version != int(user.get("session_version") or 1)):
        request.session.clear()
        return JSONResponse(status_code=401, content={"ok": False, "error": "MFA challenge expired. Sign in again."})

    result = verify_user_mfa(user_id, payload.code, consume_recovery=True)
    if not result.get("ok"):
        attempts += 1
        request.session["mfa_attempts"] = attempts
        try:
            ip = request_ip(request)
            obj = f"MFA · IP {ip}" if ip else "MFA"
            write_audit(str(user["username"]), "auth.mfa_failed", object=obj, result="invalid code")
        except Exception:
            pass
        if attempts >= MFA_CHALLENGE_MAX_ATTEMPTS:
            request.session.clear()
            return JSONResponse(status_code=401, content={"ok": False, "error": "Too many invalid MFA attempts. Sign in again."})
        return JSONResponse(status_code=401, content={"ok": False, "error": "Invalid authentication code"})

    user = record_login_success(user_id)
    request.session.clear()
    request.session["user_id"] = user_id
    request.session["session_version"] = int(user.get("session_version") or 1)
    try:
        write_audit(str(user["username"]), "auth.login", object=user["username"], result="ok", details={"mfa": result.get("method")})
        if result.get("method") == "recovery":
            write_audit(str(user["username"]), "auth.mfa_recovery_used", object=user["username"], result="used", details={"remaining": result.get("recovery_remaining")})
    except Exception:
        pass
    return {"ok": True, "user": user, "mfa_method": result.get("method")}


def _deliver_public_password_reset(identifier: str, ip: str, language: str) -> None:
    try:
        result = request_password_reset(identifier, request_ip=ip, rate_checked=True, language=language)
        if result.get("delivered"):
            actor = str(result.get("username") or "anonymous")
            write_audit(
                actor,
                "auth.password_reset_code_sent",
                object=actor,
                result="sent",
                details={"email": result.get("masked_email"), "ip": ip},
            )
    except Exception as exc:
        try:
            write_audit("anonymous", "auth.password_reset_failed", object=f"password recovery · IP {ip}" if ip else "password recovery", result=f"error: {exc}")
        except Exception:
            pass


@app.post("/api/auth/password-reset/request")
def api_auth_password_reset_request(request: Request, payload: PasswordResetRequest):
    generic = {
        "ok": True,
        "message": "If the account exists and has an email address, a password reset code has been sent.",
    }
    ip = request_ip(request)
    try:
        allowed = public_reset_request_allowed(payload.identifier, ip)
        if allowed:
            # Log accepted recovery requests, but do not let a rate-limited public
            # endpoint become an unlimited Audit-log flooding path.
            write_audit("anonymous", "auth.password_reset_requested", object=f"password recovery · IP {ip}" if ip else "password recovery", result="accepted")
            threading.Thread(
                target=_deliver_public_password_reset,
                args=(str(payload.identifier), ip, request_language(request)),
                name="wgtools-password-reset",
                daemon=True,
            ).start()
    except Exception:
        # Public recovery deliberately returns the same response on internal errors.
        pass
    return generic


@app.post("/api/auth/password-reset/confirm")
def api_auth_password_reset_confirm(request: Request, payload: PasswordResetConfirmRequest):
    ip = request_ip(request)
    try:
        result = confirm_password_reset(payload.identifier, payload.code, payload.password)
        write_audit(
            str(result.get("username") or "anonymous"),
            "auth.password_reset_completed",
            object=str(result.get("username") or "password recovery"),
            result="changed",
            details={"email": result.get("masked_email"), "ip": ip},
        )
        request.session.clear()
        return {"ok": True}
    except ValueError:
        try:
            write_audit("anonymous", "auth.password_reset_failed", object=f"password recovery · IP {ip}" if ip else "password recovery", result="invalid code")
        except Exception:
            pass
        return JSONResponse(status_code=400, content={"ok": False, "error": "Invalid or expired reset code"})


@app.post("/api/auth/logout")
def api_auth_logout(request: Request):
    audit_action(request, "auth.logout", object=audit_username(request), result="ok")
    request.session.clear()
    return {"ok": True}


@app.get("/api/app-settings")
def api_app_settings():
    return {"ok": True, "settings": get_preferences()}


@app.post("/api/app-settings")
def api_app_settings_update(payload: AppSettingsRequest, request: Request):
    try:
        settings = update_preferences(**payload.model_dump())
        audit_action(request, "settings.updated", object="application settings", result="saved", details=payload.model_dump())
        return {"ok": True, "settings": settings}
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.get("/api/update/check")
def api_update_check(request: Request):
    try:
        data = run_helper("update_check")
        audit_action(request, "update.checked", object="GitHub release", result="available" if data.get("update_available") else "current", details={"latest_version": data.get("latest_version")})
        return data
    except HelperError as exc:
        return JSONResponse(status_code=502, content={"ok": False, "error": str(exc)})


@app.get("/api/update/notice")
def api_update_notice():
    try:
        return run_helper("update_notice")
    except HelperError as exc:
        # Notification checks are informational and must never break navigation.
        return {"ok": True, "update_available": False, "latest_version": "", "check_error": str(exc)}


@app.get("/api/update/status")
def api_update_status():
    try:
        return run_helper("update_status")
    except HelperError as exc:
        return JSONResponse(status_code=500, content={"ok": False, "error": str(exc)})


@app.post("/api/update/apply")
def api_update_apply(payload: UpdateApplyRequest, request: Request):
    try:
        result = run_helper("update_schedule", {"tag": payload.tag})
        audit_action(request, "update.scheduled", object=payload.tag, result="queued" if result.get("scheduled") else "current")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


def _unlink_quiet(path: Path) -> None:
    try:
        path.unlink()
    except FileNotFoundError:
        pass
    except OSError:
        pass


@app.get("/api/migration/backup")
def api_migration_backup(request: Request):
    try:
        result = run_helper("migration_backup_create")
        path = Path(str(result.get("path") or ""))
        export_root = Path("/var/lib/wgtools/exports").resolve()
        try:
            path.resolve().relative_to(export_root)
        except Exception as exc:
            raise HelperError("Backup helper returned an unsafe path") from exc
        if not path.exists():
            raise HelperError("Backup file was not created")
        filename = str(result.get("filename") or path.name)
        audit_action(request, "backup.full_created", object=filename, result="downloaded")
        return FileResponse(
            path=str(path),
            filename=filename,
            media_type="application/octet-stream",
            background=BackgroundTask(_unlink_quiet, path),
        )
    except HelperError as exc:
        return JSONResponse(status_code=500, content={"ok": False, "error": str(exc)})


@app.post("/api/migration/restore")
async def api_migration_restore(request: Request):
    import_root = Path("/var/lib/wgtools/imports")
    import_root.mkdir(parents=True, exist_ok=True)
    import_root.chmod(0o700)
    path = import_root / f"upload-{secrets.token_hex(12)}.wgtbackup"
    limit = 64 * 1024 * 1024
    total = 0
    try:
        with path.open("wb") as handle:
            path.chmod(0o600)
            async for chunk in request.stream():
                total += len(chunk)
                if total > limit:
                    raise ValueError("Backup file exceeds the 64 MB safety limit")
                handle.write(chunk)
        if total == 0:
            raise ValueError("Backup file is empty")
        result = run_helper("migration_restore", {"path": str(path)})
        # The restored database contains the original Relay tenant identity and
        # transport keys. Rebuild the home side only; never provision a new VPS tenant.
        result["relay_reconcile"] = reconcile_local_relays()
        audit_action(request, "backup.full_restored", object=path.name, result="restored")
        request.session.clear()
        return result
    except ValueError as exc:
        return JSONResponse(status_code=413 if "64 MB" in str(exc) else 400, content={"ok": False, "error": str(exc)})
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})
    finally:
        _unlink_quiet(path)

@app.get("/api/https/status")
def api_https_status(request: Request):
    try:
        return run_helper("https_status", interface=request_interface(request))
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/https/ports")
def api_https_ports(payload: HttpsPortsRequest, request: Request):
    try:
        return run_helper("https_ports", {"https_port": payload.https_port}, interface=request_interface(request))
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/https/issue")
def api_https_issue(payload: HttpsRequest, request: Request):
    try:
        result = run_helper("https_issue", payload.model_dump(), interface=request_interface(request))
        audit_action(request, "https.certificate_issued", object=payload.target, result="issued", details={"type": payload.target_type, "email": mask_email(payload.email)})
        return result
    except HelperError as exc:
        audit_action(request, "https.certificate_failed", object=payload.target, result=f"error: {exc}", details={"type": payload.target_type})
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/https/enable")
def api_https_enable(payload: HttpsRequest, request: Request):
    try:
        result = run_helper("https_enable", payload.model_dump(), interface=request_interface(request))
        audit_action(request, "https.enabled", object=payload.target, result="enabled")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/https/disable")
def api_https_disable(request: Request):
    try:
        result = run_helper("https_disable", interface=request_interface(request))
        audit_action(request, "https.disabled", object="built-in HTTPS", result="disabled")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.get("/api/mail/settings")
def api_mail_settings():
    return {"ok": True, "settings": get_mail_settings()}


@app.post("/api/mail/settings")
def api_mail_settings_update(payload: MailSettingsRequest, request: Request):
    try:
        settings = update_mail_settings(**payload.model_dump())
        audit_action(request, "mail.settings_updated", object="SMTP", result="saved", details=payload.model_dump())
        return {"ok": True, "settings": settings}
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/mail/test")
def api_mail_test(payload: MailTestRequest, request: Request):
    try:
        result = send_test_email(payload.recipient, language=request_language(request))
        audit_action(request, "mail.test_sent", object=mask_email(payload.recipient), result="sent")
        return result
    except (ValueError, RuntimeError) as exc:
        audit_action(request, "mail.test_failed", object=mask_email(payload.recipient), result=f"error: {exc}")
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.get("/api/telegram/settings")
def api_telegram_settings():
    return {"ok": True, "settings": get_telegram_settings()}


@app.post("/api/telegram/settings")
def api_telegram_settings_update(payload: TelegramSettingsRequest, request: Request):
    try:
        settings = update_telegram_settings(
            enabled=payload.enabled,
            bot_token=payload.bot_token,
            clear_token=payload.clear_token,
            allowed_user_ids=payload.allowed_user_ids,
            default_endpoint=payload.default_endpoint,
            default_dns=payload.default_dns,
            language=payload.language,
        )
        audit_action(request, "telegram.settings_updated", object="Telegram Bot", result="saved", details=payload.model_dump())
        try:
            sync_telegram_service()
        except RuntimeError as exc:
            return JSONResponse(status_code=503, content={"ok": False, "error": str(exc)})
        return {"ok": True, "settings": settings}
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/telegram/test")
def api_telegram_test(request: Request):
    try:
        result = test_telegram_connection()
        audit_action(request, "telegram.connection_test", object=f"@{result.get('username') or 'bot'}", result="ok")
        return result
    except Exception as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.get("/api/users")
def api_users(request: Request):
    current_id = int(request.session.get("user_id"))
    return {"ok": True, "users": list_users(), "current_user_id": current_id, "mail_configured": password_recovery_available()}


@app.post("/api/users")
def api_users_create(payload: AuthRequest, request: Request):
    try:
        user = create_user(payload.username, payload.password, payload.email)
        audit_action(request, "user.created", object=user["username"], result="created", details={"email": mask_email(str(user.get("email") or ""))})
        return {"ok": True, "user": user}
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/users/{user_id}/password")
def api_users_password(user_id: int, payload: PasswordRequest, request: Request):
    try:
        set_password(user_id, payload.password)
        user = get_user(user_id)
        audit_action(request, "user.password_changed", object=str((user or {}).get("username") or user_id), result="changed")
        reauthenticate = user_id == int(request.session.get("user_id") or 0)
        if reauthenticate:
            request.session.clear()
        return {"ok": True, "reauthenticate": reauthenticate}
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/users/{user_id}/email")
def api_users_email(user_id: int, payload: UserEmailRequest, request: Request):
    try:
        user = update_user_email(user_id, payload.email)
        audit_action(
            request,
            "user.email_changed",
            object=str(user.get("username") or user_id),
            result="changed",
            details={"email": mask_email(str(user.get("email") or ""))},
        )
        return {"ok": True, "user": user}
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/users/{user_id}/password-reset")
def api_users_password_reset(user_id: int, request: Request):
    user = get_user(user_id)
    if not user:
        return JSONResponse(status_code=404, content={"ok": False, "error": "User not found"})
    try:
        result = issue_password_reset(user_id, request_ip=request_ip(request), language=request_language(request))
        audit_action(
            request,
            "user.password_reset_sent",
            object=str(user.get("username") or user_id),
            result="sent",
            details={"email": result.get("masked_email")},
        )
        return {"ok": True, "masked_email": result.get("masked_email", "")}
    except (ValueError, RuntimeError) as exc:
        audit_action(request, "user.password_reset_failed", object=str(user.get("username") or user_id), result=f"error: {exc}")
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.delete("/api/users/{user_id}")
def api_users_delete(request: Request, user_id: int):
    current_id = int(request.session.get("user_id"))
    if user_id == current_id:
        return JSONResponse(status_code=400, content={"ok": False, "error": "You cannot delete the user that is currently signed in"})
    try:
        user = get_user(user_id)
        delete_user(user_id)
        audit_action(request, "user.deleted", object=str((user or {}).get("username") or user_id), result="deleted")
        return {"ok": True}
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.get("/api/users/mfa/status")
def api_users_mfa_status(request: Request):
    user_id = int(request.session.get("user_id") or 0)
    user = get_user(user_id)
    if not user:
        return JSONResponse(status_code=404, content={"ok": False, "error": "User not found"})
    return {
        "ok": True,
        "enabled": bool(user.get("mfa_enabled")),
        "recovery_remaining": int(user.get("mfa_recovery_remaining") or 0),
    }


@app.post("/api/users/mfa/setup")
def api_users_mfa_setup(payload: MfaPasswordRequest, request: Request):
    user_id = int(request.session.get("user_id") or 0)
    if not verify_password(user_id, payload.password):
        return JSONResponse(status_code=401, content={"ok": False, "error": "Invalid current password"})
    try:
        setup = begin_mfa_setup(user_id)
        image = qrcode.make(setup["uri"], box_size=7, border=2)
        output = io.BytesIO()
        image.save(output, format="PNG")
        qr_data = "data:image/png;base64," + base64.b64encode(output.getvalue()).decode("ascii")
        audit_action(request, "user.mfa_setup_started", object=str(setup.get("username") or user_id), result="started")
        return {"ok": True, "secret": setup["secret"], "qr": qr_data}
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/users/mfa/confirm")
def api_users_mfa_confirm(payload: MfaCodeRequest, request: Request):
    user_id = int(request.session.get("user_id") or 0)
    try:
        result = confirm_mfa_setup(user_id, payload.code)
        request.session["session_version"] = int(result["session_version"])
        user = get_user(user_id)
        audit_action(request, "user.mfa_enabled", object=str((user or {}).get("username") or user_id), result="enabled")
        return {"ok": True, "recovery_codes": result["recovery_codes"]}
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/users/mfa/disable")
def api_users_mfa_disable(payload: MfaManageRequest, request: Request):
    user_id = int(request.session.get("user_id") or 0)
    user = get_user(user_id)
    if not user or not bool(user.get("mfa_enabled")):
        return JSONResponse(status_code=400, content={"ok": False, "error": "MFA is not enabled"})
    if not verify_password(user_id, payload.password):
        return JSONResponse(status_code=401, content={"ok": False, "error": "Invalid current password"})
    verified = verify_user_mfa(user_id, payload.code, consume_recovery=False)
    if not verified.get("ok"):
        return JSONResponse(status_code=401, content={"ok": False, "error": "Invalid authentication code"})
    result = disable_mfa(user_id)
    request.session["session_version"] = int(result["session_version"])
    audit_action(request, "user.mfa_disabled", object=str(user.get("username") or user_id), result="disabled")
    return {"ok": True}


@app.post("/api/users/mfa/recovery-codes")
def api_users_mfa_recovery_codes(payload: MfaManageRequest, request: Request):
    user_id = int(request.session.get("user_id") or 0)
    user = get_user(user_id)
    if not user or not bool(user.get("mfa_enabled")):
        return JSONResponse(status_code=400, content={"ok": False, "error": "MFA is not enabled"})
    if not verify_password(user_id, payload.password):
        return JSONResponse(status_code=401, content={"ok": False, "error": "Invalid current password"})
    verified = verify_user_mfa(user_id, payload.code, consume_recovery=False)
    if not verified.get("ok"):
        return JSONResponse(status_code=401, content={"ok": False, "error": "Invalid authentication code"})
    result = regenerate_mfa_recovery_codes(user_id)
    audit_action(request, "user.mfa_recovery_regenerated", object=str(user.get("username") or user_id), result="created")
    return {"ok": True, "recovery_codes": result["recovery_codes"]}


@app.get("/api/audit")
def api_audit_log(limit: int = 500):
    return {"ok": True, "items": list_audit(limit)}


@app.get("/", response_class=HTMLResponse)
def dashboard(request: Request):
    return render(request, "dashboard.html", "dashboard", "nav.dashboard")


@app.get("/server", response_class=HTMLResponse)
def server(request: Request):
    return render(request, "server.html", "server", "nav.server")


@app.get("/clients", response_class=HTMLResponse)
def clients(request: Request):
    return render(request, "clients.html", "clients", "nav.clients")


@app.get("/settings", response_class=HTMLResponse)
def settings(request: Request):
    return render(request, "settings.html", "settings", "nav.settings")


def _node_error_response(exc: Exception, *, status_code: int = 400) -> JSONResponse:
    content: dict[str, object] = {"ok": False, "error": str(exc)}
    error_code = str(getattr(exc, "code", "") or getattr(exc, "error_code", ""))
    if error_code:
        content["error_code"] = error_code
    conflicts = getattr(exc, "conflicts", None)
    if isinstance(conflicts, list):
        content["conflicts"] = conflicts[:64]
    return JSONResponse(status_code=status_code, content=content)


@app.get("/api/nodes")
def api_nodes_list():
    try:
        return get_nodes_status()
    except Exception as exc:
        return JSONResponse(status_code=503, content={"ok": False, "error": str(exc)})


@app.get("/api/nodes/{node_id}/details")
def api_node_details(node_id: str):
    try:
        return node_details(node_id)
    except ValueError as exc:
        return JSONResponse(status_code=404, content={"ok": False, "error": str(exc)})


@app.post("/api/nodes/hub/enable")
def api_nodes_hub_enable(payload: NodeHubEnableRequest, request: Request):
    try:
        result = enable_hub(payload.model_dump())
        # Startup hooks of mounted FastAPI apps are not guaranteed to run.
        # Ensure the control worker exists immediately when HUB mode is enabled,
        # and restart it if a previous worker ever died unexpectedly.
        _start_node_control()
        audit_action(request, "nodes.hub_enabled", object=str(result.get("local", {}).get("name") or "HUB"), result="enabled", details={"listen_port": payload.listen_port, "transport_network": payload.transport_network})
        return result
    except (ValueError, RuntimeError) as exc:
        audit_action(request, "nodes.hub_enabled", object=payload.node_name or "HUB", result="failed", details={"error": str(exc)})
        return _node_error_response(exc)


@app.post("/api/nodes/hub/code")
def api_nodes_hub_code(request: Request):
    try:
        result = create_join_code()
        audit_action(request, "nodes.join_code_created", object="HUB", result="created", details={"expires_at": result.get("expires_at")})
        return result
    except (ValueError, RuntimeError) as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/nodes/connect")
def api_nodes_connect(payload: NodeConnectRequest, request: Request):
    try:
        result = connect_to_hub(payload.model_dump())
        audit_action(request, "nodes.connected", object=str(result.get("hub", {}).get("hub_name") or payload.hub_endpoint), result="connected", details={"hub_endpoint": payload.hub_endpoint})
        return result
    except (ValueError, RuntimeError) as exc:
        audit_action(request, "nodes.connected", object=payload.hub_endpoint, result="failed", details={"error": str(exc)})
        return _node_error_response(exc)


@app.post("/api/nodes/settings")
def api_nodes_settings(payload: NodeSettingsRequest, request: Request):
    try:
        result = update_local_settings(payload.model_dump())
        audit_action(request, "nodes.settings_saved", object=str(result.get("local", {}).get("name") or "node"), result="saved")
        return result
    except (ValueError, RuntimeError) as exc:
        return _node_error_response(exc)


@app.post("/api/nodes/sync-now")
def api_nodes_sync_now(request: Request):
    try:
        result = sync_spoke_once()
        audit_action(request, "nodes.synced", object="HUB", result="ok")
        return result
    except (ValueError, RuntimeError) as exc:
        return _node_error_response(exc)


@app.delete("/api/nodes/{node_id}")
def api_nodes_peer_remove(node_id: str, request: Request):
    try:
        result = remove_peer(node_id)
        audit_action(request, "nodes.peer_removed", object=node_id, result="removed")
        return result
    except (ValueError, RuntimeError) as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/nodes/disable")
def api_nodes_disable(request: Request):
    try:
        result = disable_nodes()
        audit_action(request, "nodes.disabled", object="nodes", result="disabled")
        return result
    except (ValueError, RuntimeError) as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.get("/api/vps")
def api_vps_list():
    return {"ok": True, "items": list_vps()}


@app.post("/api/vps/preflight")
def api_vps_preflight(payload: VpsPreflightRequest):
    try:
        return preflight_vps(payload.model_dump())
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/vps/candidates")
def api_vps_candidate_save(payload: VpsCandidateSaveRequest, request: Request):
    try:
        data = payload.model_dump()
        preflight = dict(data.pop("preflight") or {})
        if not preflight.get("ok"):
            return JSONResponse(status_code=400, content={"ok": False, "error": "Run a successful VPS check before saving"})
        item = save_vps_candidate(data, preflight)
        audit_action(request, "vps.candidate_saved", object=str(item.get("name") or payload.name), result="saved", details=data)
        return {"ok": True, "item": item}
    except (ValueError, TypeError) as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.delete("/api/vps/candidates/{vps_id}")
def api_vps_candidate_delete(vps_id: str, request: Request):
    try:
        delete_vps_candidate(vps_id)
        audit_action(request, "vps.candidate_deleted", object=vps_id, result="deleted")
        return {"ok": True}
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.delete("/api/vps/{vps_id}")
def api_vps_detach(vps_id: str, request: Request):
    try:
        result = detach_vps(vps_id)
        audit_action(request, "vps.detached", object=vps_id, result="detached")
        return result
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/vps/{vps_id}/install")
def api_vps_install(request: Request, vps_id: str, payload: VpsInstallRequest):
    try:
        iface = request_interface(request)
        snap = run_helper("snapshot", interface=iface)
        listen_port = int(snap.get("listen_port") or 0)
        if not listen_port:
            return JSONResponse(status_code=400, content={"ok": False, "error": "Start and configure the selected WireGuard interface before installing Relay"})
        result = install_relay(
            vps_id, payload.model_dump(),
            published_interface=iface, home_wg_port=listen_port,
        )
        audit_action(request, "vps.relay_installed", object=vps_id, result="installed")
        return result
    except (ValueError, HelperError, TypeError) as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.get("/api/vps/{vps_id}/health")
def api_vps_health(vps_id: str):
    try:
        return relay_health(vps_id)
    except ValueError as exc:
        return JSONResponse(status_code=503, content={"ok": False, "error": str(exc)})


@app.get("/api/interfaces")
def api_interfaces(request: Request):
    try:
        return run_helper("interfaces_list", interface=request_interface(request))
    except HelperError as exc:
        return JSONResponse(status_code=503, content={"ok": False, "error": str(exc)})


@app.post("/api/interfaces/create")
def api_interface_create(payload: CreateInterfaceRequest, request: Request):
    try:
        data = payload.model_dump()
        iface = data.pop("interface")
        result = run_helper("create_server", data, interface=iface)
        reconcile_node()
        audit_action(request, "interface.created", object=iface, result="created", details=data)
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/interfaces/name")
def api_interface_name(payload: InterfaceNameRequest, request: Request):
    try:
        result = run_helper("interface_meta_set", {"display_name": payload.display_name}, interface=payload.interface)
        audit_action(request, "interface.renamed", object=payload.interface, result="saved", details={"display_name": payload.display_name})
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/interfaces/delete")
def api_interface_delete(payload: InterfaceDeleteRequest, request: Request):
    try:
        result = run_helper("interface_delete", {}, interface=payload.interface)
        reconcile_node()
        audit_action(request, "interface.deleted", object=payload.interface, result="deleted", details={"backup": result.get("backup")})
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.get("/api/snapshot")
def api_snapshot(request: Request, view: str = "full"):
    try:
        iface = request_interface(request)
        selected_view = str(view or "full").strip().lower()
        if selected_view not in {"full", "clients", "dashboard", "server"}:
            selected_view = "full"
        data = run_helper("snapshot", {"view": selected_view}, interface=iface)
        data["peers"] = merge_wireguard_last_seen(iface, list(data.get("peers") or []))
        data["vps_relays"] = [
            {
                "id": item.get("id"),
                "name": item.get("name"),
                "host": item.get("host"),
                "endpoint_domain": item.get("endpoint_domain"),
                "relay_port": item.get("relay_port"),
                "status": item.get("status"),
                "published_interface": item.get("published_interface"),
                "last_health": item.get("last_health"),
                "last_error": item.get("last_error"),
            }
            for item in list_vps()
            if str(item.get("status") or "") == "installed"
            and str(item.get("published_interface") or "") == iface
        ]
        preferences = get_preferences()
        data["ui"] = {
            "version": VERSION,
            "refresh_seconds": preferences["refresh_seconds"],
            "online_threshold_seconds": preferences["online_threshold_seconds"],
            "backup_retention": preferences["backup_retention"],
        }
        return data
    except HelperError as exc:
        return JSONResponse(status_code=503, content={"ok": False, "error": str(exc)})


@app.get("/api/metrics/history")
def api_metrics_history():
    # The sampler atomically replaces this local file. No privileged action,
    # subprocess or writer lock is needed for a read; auth middleware still runs.
    return read_metrics_history()


@app.get("/api/diagnostics")
def api_diagnostics(request: Request):
    try:
        return run_helper("diagnostics", interface=request_interface(request))
    except HelperError as exc:
        return JSONResponse(status_code=503, content={"ok": False, "error": str(exc)})


@app.post("/api/network/trace")
def api_network_trace(payload: NetworkTraceRequest, request: Request):
    try:
        data = payload.model_dump()
        data["language"] = request_language(request)
        return run_helper("network_trace", data, interface=request_interface(request))
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/traffic/reset")
def api_traffic_reset(request: Request):
    try:
        iface = request_interface(request)
        result = run_helper("traffic_reset", interface=iface)
        audit_action(request, "traffic.reset", object=iface, result="reset")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/start")
def api_server_start(request: Request):
    try:
        iface = request_interface(request)
        result = run_helper("wireguard_start", interface=iface)
        audit_action(request, "wireguard.started", object=iface, result="started")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/stop")
def api_server_stop(request: Request):
    try:
        iface = request_interface(request)
        result = run_helper("wireguard_stop", interface=iface)
        audit_action(request, "wireguard.stopped", object=iface, result="stopped")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/restart")
def api_server_restart(request: Request):
    try:
        iface = request_interface(request)
        result = run_helper("wireguard_restart", interface=iface)
        audit_action(request, "wireguard.restarted", object=iface, result="restarted")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/install")
def api_install_wireguard(request: Request):
    try:
        result = run_helper("install_wireguard")
        audit_action(request, "wireguard.installed", object="WireGuard", result="installed")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=500, content={"ok": False, "error": str(exc)})


@app.post("/api/server/create")
def api_create_server(payload: CreateServerRequest, request: Request):
    try:
        iface = request_interface(request)
        result = run_helper("create_server", payload.model_dump(), interface=iface)
        reconcile_node()
        audit_action(request, "server.created", object=iface, result="created", details=payload.model_dump())
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/settings/apply")
def api_server_settings_apply(payload: ServerSettingsRequest, request: Request):
    try:
        iface = request_interface(request)
        result = run_helper("server_settings_apply", payload.model_dump(), interface=iface)
        reconcile_node()
        audit_action(request, "server.settings_applied", object=iface, result="applied", details=payload.model_dump())
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/routes/create")
def api_route_create(payload: RouteRequest, request: Request):
    try:
        result = run_helper("route_create", payload.model_dump(), interface=request_interface(request))
        audit_action(request, "route.created", object=payload.network, result="created", details=payload.model_dump())
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/routes/update")
def api_route_update(payload: UpdateRouteRequest, request: Request):
    try:
        result = run_helper("route_update", payload.model_dump(), interface=request_interface(request))
        audit_action(request, "route.updated", object=payload.network, result="updated", details=payload.model_dump())
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/routes/delete")
def api_route_delete(payload: RouteKeyRequest, request: Request):
    try:
        result = run_helper("route_delete", payload.model_dump(), interface=request_interface(request))
        audit_action(request, "route.deleted", object="route", result="deleted")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/access-rules/create")
def api_access_rule_create(payload: AccessRuleRequest, request: Request):
    try:
        result = run_helper("access_rule_create", payload.model_dump(), interface=request_interface(request))
        audit_action(request, "access_rule.created", object=payload.destination or payload.source, result="created", details=payload.model_dump())
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/access-rules/update")
def api_access_rule_update(payload: UpdateAccessRuleRequest, request: Request):
    try:
        result = run_helper("access_rule_update", payload.model_dump(), interface=request_interface(request))
        audit_action(request, "access_rule.updated", object=payload.destination or payload.source, result="updated", details=payload.model_dump())
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/access-rules/delete")
def api_access_rule_delete(payload: AccessRuleKeyRequest, request: Request):
    try:
        result = run_helper("access_rule_delete", payload.model_dump(), interface=request_interface(request))
        audit_action(request, "access_rule.deleted", object="access rule", result="deleted")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


def _port_forward_selector_peers(snapshot: dict) -> list[dict[str, object]]:
    """Public labels and ranges for the selected WireGuard interface only.

    For Site-to-Site peers prefer the configured AllowedIPs. The lightweight
    peer snapshot might not contain enriched client metadata, and no key or
    client configuration is ever sent to the browser.
    """
    import re

    config = snapshot.get("config") or {}
    peers = (config.get("peers") or snapshot.get("peers") or [])
    address = (config.get("interface") or {}).get("address") or ""
    vpn_networks = []
    for raw in str(address).split(","):
        try:
            addr = ipaddress.ip_interface(raw.strip())
            if addr.version == 4:
                vpn_networks.append(addr.network)
        except ValueError:
            continue
    output = []
    for peer in peers:
        if not isinstance(peer, dict):
            continue
        raw_allowed = peer.get("allowed_ips") or []
        if isinstance(raw_allowed, str):
            raw_allowed = raw_allowed.split(",")
        prefixes = []
        for raw in raw_allowed:
            try:
                network = ipaddress.ip_network(str(raw).strip(), strict=False)
                if network.version == 4:
                    prefixes.append(network)
            except (TypeError, ValueError):
                continue
        vpn_address = str(peer.get("vpn_address") or "").strip()
        if not vpn_address:
            for net in prefixes:
                if net.prefixlen == 32 and (not vpn_networks or any(net.subnet_of(pool) for pool in vpn_networks)):
                    vpn_address = str(net)
                    break
        try:
            ip_net = ipaddress.ip_network(vpn_address, strict=False)
        except (ValueError, TypeError):
            continue
        if ip_net.version != 4 or ip_net.prefixlen != 32 or (vpn_networks and not any(
            ip_net.subnet_of(pool) for pool in vpn_networks
        )):
            continue
        # Derive remote ranges from actual AllowedIPs when snapshot metadata is
        # missing; skip generic default routes, the local VPN /32 and IPv6.
        remote = []
        raw_remote = peer.get("remote_networks") or []
        if isinstance(raw_remote, str):
            raw_remote = raw_remote.split(",")
        for candidate in list(raw_remote) + [str(x) for x in prefixes]:
            try:
                net = ipaddress.ip_network(str(candidate).strip(), strict=False)
                if (net.version != 4 or net.prefixlen == 0 or net == ip_net
                        or any(net.subnet_of(pool) for pool in vpn_networks)):
                    continue
                value = str(net)
                if value not in remote:
                    remote.append(value)
            except (TypeError, ValueError):
                continue
        output.append({"name": str(peer.get("name") or "").strip() or str(ip_net),
                       "vpn_address": str(ip_net), "remote_networks": remote})
    return output


@app.get("/api/server/port-forwards")
def api_port_forwards(request: Request):
    try:
        iface = request_interface(request)
        result = run_helper("port_forward_list", interface=iface)
        snapshot = run_helper("snapshot", {"view": "peers"}, interface=iface)
        result["peers"] = _port_forward_selector_peers(snapshot)
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


class SiteDiscoveryRequest(BaseModel):
    peer: str = Field(max_length=15)
    network: str = Field(max_length=32)


@app.post("/api/server/port-forwards/discover")
def api_site_discovery(payload: SiteDiscoveryRequest, request: Request):
    try:
        iface = request_interface(request)
        peer_ip = str(ipaddress.IPv4Address(payload.peer))
        network = str(ipaddress.IPv4Network(payload.network, strict=True))
        if ipaddress.IPv4Network(network).num_addresses > 256:
            raise ValueError("Discovery is limited to /24–/32 networks")
        snapshot = run_helper("snapshot", {"view": "peers"}, interface=iface)
        peers = _port_forward_selector_peers(snapshot)
        selected = [p for p in peers if p["vpn_address"] == peer_ip + "/32" and p["remote_networks"]]
        if len(selected) != 1:
            raise ValueError("Select a configured Site-to-Site peer")
        return discover_site_hosts(iface, peer_ip, network, selected[0]["remote_networks"])
    except (ValueError, HelperError) as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})
    except (OSError, TimeoutError):
        return JSONResponse(status_code=503, content={"ok": False, "error": "Discovery could not query the local network"})


@app.get("/api/server/port-forwards/uplink-addresses")
def api_port_forward_uplink_addresses(request: Request, uplink: str = ''):
    try:
        return run_helper("port_forward_uplink_ips", {"uplink": uplink},
                          interface=request_interface(request))
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


def _port_forward_audit_object(interface: str, rule: dict) -> str:
    """A full but non-secret port-forward endpoint for the audit log."""
    public_ip = rule.get("public_ip") or "?"
    public_port = rule.get("external_port") or "?"
    target_ip = rule.get("target_ip") or rule.get("peer_ip") or "?"
    target_port = rule.get("target_port") or "?"
    protocol = str(rule.get("protocol") or "?").upper()
    return f"{interface} · {protocol} · {public_ip}:{public_port} → {target_ip}:{target_port}"


@app.post("/api/server/port-forwards/create")
def api_port_forward_create(payload: PortForwardRequest, request: Request):
    try:
        iface = request_interface(request)
        result = run_helper("port_forward_create", payload.model_dump(), interface=iface)
        audit_action(request, "port_forward.created",
                     object=_port_forward_audit_object(iface, result["audit_rule"]),
                     result="created")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/port-forwards/toggle")
def api_port_forward_toggle(payload: PortForwardToggleRequest, request: Request):
    try:
        iface = request_interface(request)
        result = run_helper("port_forward_toggle", payload.model_dump(), interface=iface)
        audit_action(request, "port_forward.enabled" if payload.enabled else "port_forward.disabled",
                     object=_port_forward_audit_object(iface, result["audit_rule"]),
                     result="updated")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/port-forwards/delete")
def api_port_forward_delete(payload: PortForwardIdRequest, request: Request):
    try:
        iface = request_interface(request)
        result = run_helper("port_forward_delete", payload.model_dump(), interface=iface)
        audit_action(request, "port_forward.deleted",
                     object=_port_forward_audit_object(iface, result["audit_rule"]),
                     result="deleted")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.get("/api/server/config/raw")
def api_raw_config_get(request: Request):
    try:
        return run_helper("raw_config_get", interface=request_interface(request))
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/server/config/apply")
def api_raw_config_apply(payload: RawConfigRequest, request: Request):
    try:
        iface = request_interface(request)
        result = run_helper("raw_config_apply", payload.model_dump(), interface=iface)
        reconcile_node()
        audit_action(request, "server.raw_config_applied", object=iface, result="applied")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/clients/create")
def api_create_client(payload: ClientRequest, request: Request):
    try:
        result = run_helper("create_client", payload.model_dump(), interface=request_interface(request))
        reconcile_node()
        audit_action(request, "client.created", object=payload.name, result="created", details={"type": payload.type, "connection_mode": payload.connection_mode, "peer_isolation": payload.peer_isolation})
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/clients/update")
def api_update_client(payload: UpdateClientRequest, request: Request):
    try:
        result = run_helper("update_client", payload.model_dump(), interface=request_interface(request))
        reconcile_node()
        audit_action(request, "client.updated", object=payload.name, result="updated", details={"type": payload.type, "connection_mode": payload.connection_mode, "peer_isolation": payload.peer_isolation})
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/clients/delete")
def api_delete_client(payload: ClientKeyRequest, request: Request):
    try:
        iface = request_interface(request)
        result = run_helper("delete_client", payload.model_dump(), interface=iface)
        reconcile_node()
        audit_action(request, "client.deleted", object=f"{iface} · {result.get('name') or payload.public_key[:16]}", result="deleted")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/clients/credentials/rotate")
def api_rotate_client_credentials(payload: ClientKeyRequest, request: Request):
    try:
        result = run_helper("rotate_client_credentials", payload.model_dump(), interface=request_interface(request))
        audit_action(
            request,
            "client.credentials_rotated",
            object=str(result.get("name") or "client"),
            result="rotated",
            details={"psk_rotated": bool(result.get("psk_rotated"))},
        )
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/client-groups/create")
def api_create_client_group(payload: ClientGroupRequest, request: Request):
    try:
        result = run_helper("group_create", payload.model_dump(), interface=request_interface(request))
        audit_action(request, "client_group.created", object=payload.name, result="created", details=payload.model_dump())
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/client-groups/update")
def api_update_client_group(payload: UpdateClientGroupRequest, request: Request):
    try:
        result = run_helper("group_update", payload.model_dump(), interface=request_interface(request))
        audit_action(request, "client_group.updated", object=payload.name, result="updated", details=payload.model_dump())
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/client-groups/delete")
def api_delete_client_group(payload: DeleteClientGroupRequest, request: Request):
    try:
        result = run_helper("group_delete", payload.model_dump(), interface=request_interface(request))
        audit_action(request, "client_group.deleted", object=payload.group_id, result="deleted")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/clients/config")
def api_client_config(payload: ClientKeyRequest, request: Request):
    try:
        result = run_helper("client_config", payload.model_dump(), interface=request_interface(request))
        audit_action(request, "client.config_viewed", object=str(result.get("filename") or "client config"), result="shown")
        return result
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/clients/config/download")
def api_client_config_download(payload: ClientKeyRequest, request: Request):
    try:
        data = run_helper("client_config", payload.model_dump(), interface=request_interface(request))
        filename = data.get("filename") or "wireguard-client.conf"
        audit_action(request, "client.config_downloaded", object=filename, result="downloaded")
        return Response(
            content=data["config"],
            media_type="text/plain; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.post("/api/clients/qr")
def api_client_qr(payload: ClientKeyRequest, request: Request):
    try:
        data = run_helper("client_config", payload.model_dump(), interface=request_interface(request))
        # The web UI displays config text and QR in one modal. Opening that modal is
        # already audited by /api/clients/config, so do not create a duplicate QR row.
        image = qrcode.make(data["config"], image_factory=qrcode.image.svg.SvgPathImage, border=2)
        stream = io.BytesIO()
        image.save(stream)
        return Response(content=stream.getvalue(), media_type="image/svg+xml")
    except HelperError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(exc)})


@app.get("/healthz")
def healthz():
    # Public, non-sensitive readiness endpoint used during live HTTPS port/path
    # hand-offs. CORS is intentionally limited to this endpoint so the old
    # browser origin can verify that the *new* WGTools process is ready before
    # navigating to a different HTTPS port.
    return JSONResponse(
        content={"ok": True, "version": VERSION, "instance": PROCESS_INSTANCE},
        headers={
            "Cache-Control": "no-store, max-age=0",
            "Access-Control-Allow-Origin": "*",
        },
    )


# When built-in HTTPS has a configured access path, expose the whole application
# only below that prefix. Direct requests to /, /login, /api, /static, etc. then
# receive the outer application's normal 404 response. Disabling built-in HTTPS
# intentionally returns WGTools to its regular unprefixed HTTP mode for reverse proxies.
def _configured_access_path() -> str:
    if os.environ.get("WGTOOLS_HTTPS_ENABLED", "0").strip() != "1":
        return ""
    raw = os.environ.get("WGTOOLS_ACCESS_PATH", "").strip().strip("/")
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,96}", raw):
        return ""
    return f"/{raw}"


ACCESS_PATH = _configured_access_path()
if ACCESS_PATH:
    application = FastAPI(title=APP_NAME, version=VERSION, docs_url=None, redoc_url=None)
    application.mount(ACCESS_PATH, app)

    # Starlette/FastAPI does not run a mounted sub-application's lifespan/startup
    # handlers as the parent application's own lifespan.  WGTools keeps the web
    # app mounted below the private HTTPS path, so explicitly start the same
    # background services from the outer application as well.  The per-service
    # guards make this safe even if framework lifespan behaviour changes later.
    @application.on_event("startup")
    def _start_private_path_background_services() -> None:
        _start_metrics_sampler()
        _start_update_notice_checker()
        _start_wg_connection_audit()
        _start_node_sync()
        _start_node_control()
else:
    application = app
