"""Group gate for a TLS edge connected only to the dedicated loopback upstream."""
from starlette.datastructures import MutableHeaders
from backend.group_access import app as protected_app


async def app(scope, receive, send):
    if scope["type"] == "http":
        # The port is bound only on loopback. srv.us forwards decrypted TLS as
        # raw HTTP without adding proxy headers. Refuse an explicit HTTP hop.
        headers = dict(scope.get("headers", ()))
        if headers.get(b"x-forwarded-proto", b"https").lower() == b"https":
            scope = dict(scope, scheme="https")

    async def protect_browser_cache(message):
        if (message["type"] == "http.response.start" and scope.get("path") == "/"
                and message["status"] == 200):
            headers = MutableHeaders(scope=message)
            headers.append("Content-Security-Policy", "worker-src 'none'")
            headers["Strict-Transport-Security"] = "max-age=86400"
        await send(message)

    await protected_app(scope, receive, protect_browser_cache)
