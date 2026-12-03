#!/usr/bin/env python3
"""Render the static site from the Jinja templates into renders/."""

from __future__ import annotations

import shutil
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, select_autoescape

ROOT = Path(__file__).resolve().parent.parent
TEMPLATES = ROOT / "templates"
ASSETS = ROOT / "assets"
OUTPUT = ROOT / "renders"

PAGES = (
    ("index.html.j2", "index.html", {"page": "home", "title": "Home"}),
    ("lab.html.j2", "lab.html", {"page": "lab", "title": "Lab"}),
)


def build() -> None:
    if OUTPUT.exists():
        shutil.rmtree(OUTPUT)
    OUTPUT.mkdir()
    environment = Environment(
        loader=FileSystemLoader(TEMPLATES),
        autoescape=select_autoescape(["html", "xml"]),
    )
    for source, target, context in PAGES:
        html = environment.get_template(source).render(**context)
        (OUTPUT / target).write_text(html, encoding="utf-8")
    shutil.copytree(ASSETS, OUTPUT, dirs_exist_ok=True)


if __name__ == "__main__":
    build()
