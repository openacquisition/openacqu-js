"""Allow `python -m openacqu_site` from a checkout."""

from __future__ import annotations

from openacqu_site.cli import main

if __name__ == "__main__":
    raise SystemExit(main())
