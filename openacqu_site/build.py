"""Render the Jinja templates and static assets into renders/."""

from __future__ import annotations

import shutil
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, select_autoescape

PAGES = (
    ("index.html.j2", "index.html", {"page": "home", "title": "Home"}),
    ("lab.html.j2", "lab.html", {"page": "lab", "title": "Lab"}),
)


def project_root() -> Path:
    """Find the checkout that holds templates/ and assets/.

    An editable install keeps this package inside the repo. A plain
    ``python -m openacqu_site`` run from the checkout does the same.
    """
    starts = [Path.cwd().resolve(), Path(__file__).resolve()]
    for start in starts:
        for candidate in (start, *start.parents):
            if (
                (candidate / "pyproject.toml").is_file()
                and (candidate / "templates").is_dir()
                and (candidate / "assets").is_dir()
            ):
                return candidate
    raise SystemExit(
        "Could not find the openacqu-js checkout. "
        "Run this from the repository, after `python -m pip install -e .`."
    )


def build(root: Path | None = None) -> Path:
    """Write the static site and return the output directory."""
    root = project_root() if root is None else root
    output = root / "renders"
    if output.exists():
        shutil.rmtree(output)
    output.mkdir()
    environment = Environment(
        loader=FileSystemLoader(root / "templates"),
        autoescape=select_autoescape(["html", "xml"]),
    )
    for source, target, context in PAGES:
        html = environment.get_template(source).render(**context)
        (output / target).write_text(html, encoding="utf-8")
    shutil.copytree(root / "assets", output, dirs_exist_ok=True)
    return output
