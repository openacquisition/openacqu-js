"""Serve the rendered site on localhost.

localhost is a secure context, which is what WebHID requires in Chrome.
"""

from __future__ import annotations

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from openacqu_site.build import build

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8000


def make_server(directory: Path, host: str = DEFAULT_HOST, port: int = DEFAULT_PORT) -> ThreadingHTTPServer:
    handler = partial(SimpleHTTPRequestHandler, directory=str(directory))
    try:
        return ThreadingHTTPServer((host, port), handler)
    except OSError as exc:
        detail = exc.strerror or str(exc)
        raise SystemExit(f"Could not listen on {host}:{port} ({detail}).") from exc


def serve(
    host: str = DEFAULT_HOST,
    port: int = DEFAULT_PORT,
    *,
    build_first: bool = True,
    root: Path | None = None,
) -> None:
    """Render unless asked not to, then serve until Ctrl+C."""
    output = build(root) if build_first else _existing_output(root)
    httpd = make_server(output, host, port)
    bound_host, bound_port = httpd.server_address[:2]
    if bound_host in ("127.0.0.1", "localhost", "::1"):
        origin = f"http://localhost:{bound_port}"
    else:
        origin = f"http://{bound_host}:{bound_port}"
    print(f"Rendered {output}")
    print(f"Serving the lab at {origin}/")
    print(f"Lab page: {origin}/lab.html")
    print("Chrome can open a probe from this address. Press Ctrl+C to stop.")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print()
    finally:
        httpd.shutdown()
        httpd.server_close()


def _existing_output(root: Path | None) -> Path:
    from openacqu_site.build import project_root

    output = (root or project_root()) / "renders"
    if not (output / "index.html").is_file():
        raise SystemExit("renders/ is missing. Run `openacqu-site build` first, or serve without --no-build.")
    return output
