"""tools/site_docs.py: the Docs tab made from a docs/ folder, on a copy of the site."""
from __future__ import annotations

from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

SITE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SITE / 'tools'))
import site_docs  # noqa: E402


class SiteDocsTests(unittest.TestCase):
    def setUp(self):
        self.temp = Path(tempfile.mkdtemp(prefix='site-docs-'))
        self.addCleanup(shutil.rmtree, self.temp, ignore_errors=True)
        (self.temp / 'site/tools').mkdir(parents=True)
        shutil.copy(SITE / 'tools/site_docs.py', self.temp / 'site/tools')
        self.index = self.temp / 'site/index.html'
        self.index.write_text(f'<p>by hand</p>\n{site_docs.START}\nold\n{site_docs.END}\n<p>after</p>')
        self.docs = self.temp / 'docs'
        for folder, _, names in site_docs.PAGES:
            (self.docs / folder).mkdir(parents=True)
            for name in names:
                (self.docs / folder / name).write_text(f'# {name}\n\nAbout <script>{name}</script>.\n')
        (self.docs / 'NOTICE').write_text('credits')

    def run_tool(self, *args, docs=None):
        return subprocess.run([sys.executable, str(self.temp / 'site/tools/site_docs.py'), '--docs',
                               str(docs or self.docs), *args], capture_output=True, text=True)

    def test_only_the_docs_tab_is_written_and_nothing_from_a_doc_is_html(self):
        self.assertEqual(self.run_tool('--check').returncode, 1)
        self.assertEqual(self.run_tool().returncode, 0)
        page = self.index.read_text()
        self.assertTrue(page.startswith('<p>by hand</p>') and page.endswith('<p>after</p>'))
        self.assertIn('docs/hosts/hosting-a-server', page)
        self.assertNotIn('<script>', page)
        self.assertEqual(self.run_tool('--check').returncode, 0)

    def test_a_changed_doc_is_out_of_date(self):
        self.run_tool()
        (self.docs / 'players/Game rules.md').write_text('# Game rules\n\nNew.\n')
        self.assertEqual(self.run_tool('--check').returncode, 1)

    def test_a_doc_kept_on_github_is_linked_there(self):
        (self.docs / 'players/Game rules.md').write_text('# Game rules\n\n[more](../hosts/Demos%20as%20evidence.md#checking)\n')
        self.assertEqual(self.run_tool().returncode, 0)
        self.assertIn('navalpromod-release/blob/main/docs/hosts/Demos%20as%20evidence.md#checking"', self.index.read_text())

    def test_a_link_to_something_not_on_the_site_stops_the_build(self):
        (self.docs / 'players/Game rules.md').write_text('# Game rules\n\n[notes](../private/Notes.md)\n')
        before = self.index.read_text()
        self.assertNotEqual(self.run_tool().returncode, 0)
        self.assertEqual(self.index.read_text(), before)

    def test_a_folder_that_is_not_the_docs_is_refused(self):
        self.assertIn('not the docs/ folder', self.run_tool(docs=self.temp).stderr)


if __name__ == '__main__':
    unittest.main()
