"""Optional single-user password protection.

Enabled when MYFINANCE_PASSWORD is set (always set it when the app is reachable
from the internet). Sessions are stateless HMAC-signed tokens kept in an
HttpOnly cookie, so they survive restarts when MYFINANCE_SECRET is fixed.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets
import time
from collections import deque

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel

COOKIE = "myfinance_session"
SESSION_DAYS = int(os.environ.get("MYFINANCE_SESSION_DAYS", "30"))
OPEN_PATHS = {"/api/health", "/api/auth/login", "/api/auth/logout", "/api/auth/status"}


def password() -> str | None:
    return os.environ.get("MYFINANCE_PASSWORD") or None


def enabled() -> bool:
    return password() is not None


def _secret() -> bytes:
    raw = os.environ.get("MYFINANCE_SECRET")
    if raw:
        return raw.encode()
    # Derive from the password so tokens survive restarts; changing the
    # password signs everyone out.
    return hashlib.sha256(b"myfinance-v29:" + (password() or "").encode()).digest()


def make_token(now: float | None = None) -> str:
    exp = int((time.time() if now is None else now) + SESSION_DAYS * 86400)
    body = f"v1.{exp}.{secrets.token_hex(8)}"
    sig = hmac.new(_secret(), body.encode(), hashlib.sha256).digest()
    return body + "." + base64.urlsafe_b64encode(sig).decode().rstrip("=")


def valid_token(token: str | None) -> bool:
    if not token:
        return False
    try:
        body, sig = token.rsplit(".", 1)
        _, exp, _ = body.split(".")
    except ValueError:
        return False
    expected = base64.urlsafe_b64encode(hmac.new(_secret(), body.encode(), hashlib.sha256).digest()).decode().rstrip("=")
    return hmac.compare_digest(sig, expected) and int(exp) > time.time()


# Simple in-memory brute-force protection: 8 failures per 15 minutes per client.
_failures: dict[str, deque] = {}


def _too_many(client: str) -> bool:
    q = _failures.setdefault(client, deque())
    cutoff = time.time() - 900
    while q and q[0] < cutoff:
        q.popleft()
    return len(q) >= 8


async def auth_middleware(request: Request, call_next):
    path = request.url.path
    if enabled() and path.startswith("/api/") and path not in OPEN_PATHS:
        if not valid_token(request.cookies.get(COOKIE)):
            return JSONResponse({"detail": "Not signed in"}, status_code=401)
    return await call_next(request)


router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginBody(BaseModel):
    password: str


@router.get("/status")
def status(request: Request):
    return {"auth_enabled": enabled(), "signed_in": (not enabled()) or valid_token(request.cookies.get(COOKIE))}


@router.post("/login")
def login(body: LoginBody, request: Request, response: Response):
    if not enabled():
        return {"signed_in": True, "auth_enabled": False}
    client = request.client.host if request.client else "unknown"
    if _too_many(client):
        raise HTTPException(429, "Too many attempts. Try again in 15 minutes.")
    if not hmac.compare_digest(body.password.encode(), password().encode()):  # type: ignore[union-attr]
        _failures[client].append(time.time())
        raise HTTPException(401, "Incorrect password")
    _failures.pop(client, None)
    secure = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    response.set_cookie(
        COOKIE,
        make_token(),
        max_age=SESSION_DAYS * 86400,
        httponly=True,
        samesite="lax",
        secure=secure,
        path="/",
    )
    return {"signed_in": True, "auth_enabled": True}


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(COOKIE, path="/")
    return {"signed_in": False}
