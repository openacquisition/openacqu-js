"""The local render and localhost server."""

from __future__ import annotations

import threading
import unittest
import urllib.request

from openacqu_site.build import build, project_root
from openacqu_site.serve import make_server

ROOT = project_root()


class SiteTests(unittest.TestCase):
    def test_build_writes_the_pages_and_assets(self) -> None:
        output = build(ROOT)
        index = (output / "index.html").read_text(encoding="utf-8")
        lab = (output / "lab.html").read_text(encoding="utf-8")
        self.assertIn('href="lab.html"', index)
        self.assertIn('href="vendor/flatly.min.css"', index)
        self.assertIn('href="vendor/flatly.min.css"', lab)
        self.assertIn('aria-current="page"', index)
        self.assertIn('id="connect"', lab)
        self.assertNotIn("<h1>Lab</h1>", lab)
        self.assertIn('class="transport-bar"', lab)
        self.assertNotIn('id="record-status"', lab)
        record = lab.split('class="record-actions"', 1)[1].split("</div>", 1)[0]
        self.assertLess(record.index(">Stop<"), record.index(">Copy Data<"))
        self.assertLess(record.index(">Copy Data<"), record.index(">Clear<"))
        self.assertNotIn(">Copy for Sheets<", lab)
        self.assertIn('id="clear-modal"', lab)
        self.assertIn(">Cancel<", lab)
        self.assertIn(">Meter<", lab)
        self.assertIn('class="nav nav-tabs"', lab)
        self.assertIn('data-bs-toggle="tab"', lab)
        self.assertIn(">Configure Lab<", lab)
        self.assertIn(">Show table<", lab)
        self.assertIn(">Show graph<", lab)
        self.assertIn(">TMP1<", lab)
        self.assertNotIn("Uncheck a view to remove it from the lab.", lab)
        self.assertNotIn(">Meter</legend>", lab)
        self.assertIn('id="enable-table"', lab)
        self.assertIn('id="enable-graph"', lab)
        self.assertIn('id="show-meter-details"', lab)
        self.assertNotIn('id="show-meter-details" checked', lab)
        self.assertIn('id="show-calibration"', lab)
        self.assertNotIn('id="show-calibration" checked', lab)
        self.assertIn('class="configure-layout"', lab)
        self.assertIn('class="configure-params"', lab)
        self.assertIn('id="copy-config"', lab)
        self.assertIn('id="config-sheet-url"', lab)
        self.assertIn('id="test-config-link"', lab)
        self.assertIn('id="load-config"', lab)
        self.assertIn('from "./config.js"', (output / "js" / "lab.js").read_text(encoding="utf-8"))
        self.assertTrue((output / "js" / "config.js").is_file())
        self.assertNotIn(">Readout<", lab)
        self.assertIn("js/lab.js", lab)
        self.assertTrue((output / "js" / "lab.js").is_file())
        self.assertTrue((output / "css" / "site.css").is_file())
        self.assertTrue((output / "vendor" / "flatly.min.css").is_file())
        self.assertTrue((output / "vendor" / "bootstrap.bundle.min.js").is_file())
        self.assertTrue((output / "vendor" / "uPlot.esm.js").is_file())

    def test_localhost_serves_the_rendered_lab(self) -> None:
        output = build(ROOT)
        httpd = make_server(output, "127.0.0.1", 0)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/lab.html") as response:
                body = response.read().decode("utf-8")
                self.assertEqual(response.status, 200)
            self.assertIn('id="connect"', body)
            self.assertIn("js/lab.js", body)
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
