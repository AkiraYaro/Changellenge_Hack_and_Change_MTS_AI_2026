"""Вход на стенд: логины и хеши паролей в формате htpasswd (APR1 из `openssl passwd -apr1`), подписанная cookie.

Если файл паролей не задан (`STAND_AUTH_FILE`), вход выключен и сервис открыт, как при локальном запуске.
"""

import base64
import binascii
import hashlib
import hmac
import secrets
import time
from pathlib import Path

COOKIE = "stand_session"
COOKIE_SECONDS = 7 * 24 * 3600
_ITOA64 = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"


def _to64(value, length):
    out = ""
    for _ in range(length):
        out += _ITOA64[value & 0x3F]
        value >>= 6
    return out


def apr1(password, salt):
    """Хеш APR1-MD5, совместимый с `openssl passwd -apr1` и htpasswd Apache."""
    pw, salt_bytes, magic = password.encode("utf-8"), salt.encode("ascii")[:8], b"$apr1$"
    ctx = pw + magic + salt_bytes
    final = hashlib.md5(pw + salt_bytes + pw).digest()
    for left in range(len(pw), 0, -16):
        ctx += final[:min(16, left)]
    length = len(pw)
    while length:
        ctx += b"\x00" if length & 1 else pw[:1]
        length >>= 1
    final = hashlib.md5(ctx).digest()
    for i in range(1000):
        step = pw if i & 1 else final
        if i % 3:
            step += salt_bytes
        if i % 7:
            step += pw
        step += final if i & 1 else pw
        final = hashlib.md5(step).digest()
    f = final
    encoded = (
        _to64((f[0] << 16) | (f[6] << 8) | f[12], 4)
        + _to64((f[1] << 16) | (f[7] << 8) | f[13], 4)
        + _to64((f[2] << 16) | (f[8] << 8) | f[14], 4)
        + _to64((f[3] << 16) | (f[9] << 8) | f[15], 4)
        + _to64((f[4] << 16) | (f[10] << 8) | f[5], 4)
        + _to64(f[11], 2)
    )
    return f"$apr1${salt_bytes.decode('ascii')}${encoded}"


def load_users(path):
    """{логин: хеш} из файла htpasswd; поддерживаются только хеши $apr1$."""
    users = {}
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        login, _, hashed = line.strip().partition(":")
        if login and hashed.startswith("$apr1$"):
            users[login] = hashed
    return users


class StandAuth:
    def __init__(self, auth_file="", secret=""):
        self.users = load_users(auth_file) if auth_file else {}
        self.enabled = bool(self.users)
        self._key = (secret or secrets.token_urlsafe(32)).encode()

    def check(self, login, password):
        hashed = self.users.get(login)
        if hashed is None:
            apr1(password, "dummysal")  # то же время ответа для несуществующего логина
            return False
        salt = hashed.split("$")[2]
        return hmac.compare_digest(apr1(password, salt), hashed)

    def _sign(self, payload):
        return hmac.new(self._key, payload.encode(), hashlib.sha256).hexdigest()

    def issue(self, login):
        encoded = base64.urlsafe_b64encode(login.encode("utf-8")).decode("ascii").rstrip("=")  # cookie — ASCII без кавычек
        payload = f"{encoded}|{int(time.time()) + COOKIE_SECONDS}"
        return f"{payload}|{self._sign(payload)}"

    def login_of(self, token):
        """Логин из действующей cookie или None."""
        if not token:
            return None
        payload, _, signature = token.rpartition("|")
        encoded, _, expires = payload.rpartition("|")
        if not hmac.compare_digest(self._sign(payload), signature):
            return None
        try:
            login = base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)).decode("utf-8")
        except (binascii.Error, UnicodeError, ValueError):
            return None
        if not expires.isdigit() or int(expires) < time.time() or login not in self.users:
            return None
        return login
