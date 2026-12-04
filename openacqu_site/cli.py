"""Command line for rendering and serving the lab."""

from __future__ import annotations

import argparse

from openacqu_site.build import build
from openacqu_site.serve import DEFAULT_HOST, DEFAULT_PORT, serve


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="openacqu-site",
        description="Render the Open Acquisition lab and serve it on localhost.",
    )
    subcommands = parser.add_subparsers(dest="command", required=True)

    subcommands.add_parser("build", help="Render templates and assets into renders/")

    serve_parser = subcommands.add_parser(
        "serve",
        help="Render the site, then serve renders/ at http://localhost:8000/",
    )
    serve_parser.add_argument(
        "--host",
        default=DEFAULT_HOST,
        help=f"Address to bind (default {DEFAULT_HOST})",
    )
    serve_parser.add_argument(
        "--port",
        type=int,
        default=DEFAULT_PORT,
        help=f"Port to listen on (default {DEFAULT_PORT})",
    )
    serve_parser.add_argument(
        "--no-build",
        action="store_true",
        help="Serve the existing renders/ directory without rendering again",
    )

    args = parser.parse_args(argv)
    if args.command == "build":
        output = build()
        print(f"Rendered {output}")
        return 0
    serve(args.host, args.port, build_first=not args.no_build)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
