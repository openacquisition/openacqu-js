#!/usr/bin/env python3
"""Render the site. Prefer `openacqu-site build` or `python -m openacqu_site build`."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from openacqu_site.build import build

if __name__ == "__main__":
    print(build())
