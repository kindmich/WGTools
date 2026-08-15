#!/usr/bin/env python3
from __future__ import annotations

import asyncio
import json
import os
import socket
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

AGENT_VERSION = "0.1"
STATE_DIR = Path(os.environ.get("WGTOOLS_RELAY_STATE", "/var/lib/wgtools-relay"))
TENANTS_DIR = STATE_DIR / "tenants"
AGENT_FILE = STATE_DIR / "agent.json"
DEFAULT_CONTROL_PORT = 8787
RELOAD_SECONDS = 2
MAPPING_IDLE_SECONDS = 300


def load_json(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def write_log(message: str) -> None:
    print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {message}", flush=True)


def wg_handshake_age(interface: str) -> int | None:
    if not interface:
        return None
    try:
        proc = subprocess.run(
            ["wg", "show", interface, "latest-handshakes"],
            text=True,
            capture_output=True,
            timeout=2,
            check=False,
        )
        if proc.returncode != 0:
            return None
        latest = 0
        for line in proc.stdout.splitlines():
            parts = line.split()
            if len(parts) >= 2:
                try:
                    latest = max(latest, int(parts[1]))
                except ValueError:
                    pass
        if latest <= 0:
            return None
        return max(0, int(time.time()) - latest)
    except Exception:
        return None


class UpstreamProtocol(asyncio.DatagramProtocol):
    def __init__(self, runtime: "TenantRuntime", client_addr: tuple[str, int]):
        self.runtime = runtime
        self.client_addr = client_addr
        self.transport: asyncio.DatagramTransport | None = None

    def connection_made(self, transport: asyncio.BaseTransport) -> None:
        self.transport = transport  # type: ignore[assignment]

    def datagram_received(self, data: bytes, addr: tuple[str, int]) -> None:
        self.runtime.last_activity = time.time()
        mapping = self.runtime.mappings.get(self.client_addr)
        if mapping:
            mapping[1] = time.time()
        if self.runtime.public_transport is not None:
            self.runtime.public_transport.sendto(data, self.client_addr)

    def error_received(self, exc: Exception) -> None:
        write_log(f"tenant={self.runtime.tenant_id} upstream error for {self.client_addr}: {exc}")


class PublicProtocol(asyncio.DatagramProtocol):
    def __init__(self, runtime: "TenantRuntime"):
        self.runtime = runtime

    def connection_made(self, transport: asyncio.BaseTransport) -> None:
        self.runtime.public_transport = transport  # type: ignore[assignment]
        write_log(
            f"tenant={self.runtime.tenant_id} UDP relay listening on :{self.runtime.relay_port} "
            f"-> {self.runtime.home_transport_ip}:{self.runtime.home_wg_port}"
        )

    def datagram_received(self, data: bytes, addr: tuple[str, int]) -> None:
        self.runtime.last_activity = time.time()
        asyncio.create_task(self.runtime.forward_from_client(data, addr))

    def error_received(self, exc: Exception) -> None:
        write_log(f"tenant={self.runtime.tenant_id} public UDP error: {exc}")


@dataclass
class TenantRuntime:
    config_path: Path
    config: dict[str, Any]
    public_transport: asyncio.DatagramTransport | None = None
    control_server: asyncio.AbstractServer | None = None
    mappings: dict[tuple[str, int], list[Any]] = field(default_factory=dict)
    cleanup_task: asyncio.Task[Any] | None = None
    last_activity: float = field(default_factory=time.time)

    @property
    def tenant_id(self) -> str:
        return str(self.config.get("tenant_id") or self.config_path.parent.name)

    @property
    def relay_port(self) -> int:
        return int(self.config.get("relay_port") or 0)

    @property
    def transport_interface(self) -> str:
        return str(self.config.get("transport_interface") or "")

    @property
    def relay_transport_ip(self) -> str:
        return str(self.config.get("relay_transport_ip") or "")

    @property
    def home_transport_ip(self) -> str:
        return str(self.config.get("home_transport_ip") or "")

    @property
    def home_wg_port(self) -> int:
        return int(self.config.get("home_wg_port") or 0)

    @property
    def control_token(self) -> str:
        return str(self.config.get("control_token") or "")

    @property
    def control_port(self) -> int:
        return int(self.config.get("control_port") or DEFAULT_CONTROL_PORT)

    def validate(self) -> None:
        if not self.tenant_id or not self.relay_port or not self.home_wg_port:
            raise ValueError("missing tenant id or UDP ports")
        for value in (self.relay_transport_ip, self.home_transport_ip):
            socket.inet_aton(value)
        if not self.control_token:
            raise ValueError("missing control token")

    async def start(self) -> None:
        self.validate()
        loop = asyncio.get_running_loop()
        transport, _ = await loop.create_datagram_endpoint(
            lambda: PublicProtocol(self),
            local_addr=("0.0.0.0", self.relay_port),
            family=socket.AF_INET,
            reuse_port=False,
        )
        self.public_transport = transport  # type: ignore[assignment]
        self.control_server = await asyncio.start_server(
            self.handle_control,
            host=self.relay_transport_ip,
            port=self.control_port,
            family=socket.AF_INET,
        )
        self.cleanup_task = asyncio.create_task(self.cleanup_loop())
        write_log(
            f"tenant={self.tenant_id} control API http://{self.relay_transport_ip}:{self.control_port}"
        )

    async def stop(self) -> None:
        if self.cleanup_task:
            self.cleanup_task.cancel()
        if self.control_server:
            self.control_server.close()
            await self.control_server.wait_closed()
            self.control_server = None
        for transport, _last_seen in list(self.mappings.values()):
            try:
                transport.close()
            except Exception:
                pass
        self.mappings.clear()
        if self.public_transport:
            self.public_transport.close()
            self.public_transport = None
        write_log(f"tenant={self.tenant_id} stopped")

    async def forward_from_client(self, data: bytes, client_addr: tuple[str, int]) -> None:
        now = time.time()
        item = self.mappings.get(client_addr)
        if item is None:
            loop = asyncio.get_running_loop()
            try:
                transport, _ = await loop.create_datagram_endpoint(
                    lambda: UpstreamProtocol(self, client_addr),
                    local_addr=(self.relay_transport_ip, 0),
                    remote_addr=(self.home_transport_ip, self.home_wg_port),
                    family=socket.AF_INET,
                )
            except Exception as exc:
                write_log(f"tenant={self.tenant_id} cannot create upstream for {client_addr}: {exc}")
                return
            item = [transport, now]
            self.mappings[client_addr] = item
        else:
            item[1] = now
        try:
            item[0].sendto(data)
        except Exception as exc:
            write_log(f"tenant={self.tenant_id} forward failed for {client_addr}: {exc}")

    async def cleanup_loop(self) -> None:
        while True:
            await asyncio.sleep(30)
            cutoff = time.time() - MAPPING_IDLE_SECONDS
            stale = [addr for addr, (_transport, last_seen) in self.mappings.items() if last_seen < cutoff]
            for addr in stale:
                transport, _ = self.mappings.pop(addr)
                try:
                    transport.close()
                except Exception:
                    pass

    async def handle_control(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        status = 500
        body: dict[str, Any] = {"ok": False, "error": "invalid request"}
        try:
            raw = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=3)
            if len(raw) > 16384:
                raise ValueError("request too large")
            text = raw.decode("iso-8859-1", errors="replace")
            lines = text.split("\r\n")
            request_line = lines[0].split()
            if len(request_line) != 3:
                raise ValueError("bad request")
            method, path, _version = request_line
            headers: dict[str, str] = {}
            for line in lines[1:]:
                if ":" in line:
                    key, value = line.split(":", 1)
                    headers[key.strip().lower()] = value.strip()
            if headers.get("authorization") != f"Bearer {self.control_token}":
                status = 401
                body = {"ok": False, "error": "unauthorized"}
            elif method != "GET":
                status = 405
                body = {"ok": False, "error": "method not allowed"}
            elif path.rstrip("/") == "/v1/health":
                agent = load_json(AGENT_FILE)
                status = 200
                body = {
                    "ok": True,
                    "agent_id": str(agent.get("agent_id") or ""),
                    "agent_version": str(agent.get("version") or AGENT_VERSION),
                    "tenant_id": self.tenant_id,
                    "relay_port": self.relay_port,
                    "transport_interface": self.transport_interface,
                    "transport_handshake_age": wg_handshake_age(self.transport_interface),
                    "active_udp_mappings": len(self.mappings),
                    "uptime": int(time.monotonic()),
                    "time": int(time.time()),
                }
            else:
                status = 404
                body = {"ok": False, "error": "not found"}
        except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, TimeoutError):
            status = 400
            body = {"ok": False, "error": "bad request"}
        except Exception as exc:
            status = 500
            body = {"ok": False, "error": str(exc)}
        payload = json.dumps(body, separators=(",", ":")).encode("utf-8")
        reason = {200: "OK", 400: "Bad Request", 401: "Unauthorized", 404: "Not Found", 405: "Method Not Allowed", 500: "Internal Server Error"}.get(status, "Error")
        writer.write(
            f"HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {len(payload)}\r\nConnection: close\r\n\r\n".encode("ascii")
            + payload
        )
        try:
            await writer.drain()
        finally:
            writer.close()
            try:
                await writer.wait_closed()
            except Exception:
                pass


class RelayAgent:
    def __init__(self) -> None:
        self.runtimes: dict[str, TenantRuntime] = {}
        self.signatures: dict[str, tuple[int, int]] = {}

    def tenant_files(self) -> list[Path]:
        if not TENANTS_DIR.exists():
            return []
        return sorted(TENANTS_DIR.glob("*/config.json"))

    async def reconcile(self) -> None:
        files = self.tenant_files()
        wanted = {path.parent.name: path for path in files}
        for tenant_id in list(self.runtimes):
            if tenant_id not in wanted:
                await self.runtimes.pop(tenant_id).stop()
                self.signatures.pop(tenant_id, None)
        for tenant_id, path in wanted.items():
            try:
                stat = path.stat()
                sig = (stat.st_mtime_ns, stat.st_size)
            except OSError:
                continue
            if tenant_id in self.runtimes and self.signatures.get(tenant_id) == sig:
                continue
            if tenant_id in self.runtimes:
                await self.runtimes.pop(tenant_id).stop()
            config = load_json(path)
            if not config.get("enabled", True):
                self.signatures[tenant_id] = sig
                continue
            runtime = TenantRuntime(path, config)
            try:
                await runtime.start()
            except Exception as exc:
                write_log(f"tenant={tenant_id} failed to start: {exc}")
                continue
            self.runtimes[tenant_id] = runtime
            self.signatures[tenant_id] = sig

    async def run(self) -> None:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        TENANTS_DIR.mkdir(parents=True, exist_ok=True)
        write_log("WGTools Relay Agent starting")
        while True:
            try:
                await self.reconcile()
            except Exception as exc:
                write_log(f"reconcile error: {exc}")
            await asyncio.sleep(RELOAD_SECONDS)


if __name__ == "__main__":
    try:
        asyncio.run(RelayAgent().run())
    except KeyboardInterrupt:
        pass
