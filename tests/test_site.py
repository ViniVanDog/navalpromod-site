"""The website reading the master's published files (a snapshot), in a real
browser: the list shows, an old list says so, a release's download
buttons link only under the configured address, and the tabs (Overview with
Plug & Play, Details, Server Browser) take old addresses where they went.

Needs Playwright with Chromium (pip install playwright; playwright install
chromium); skipped without it, as GitHub's checks have neither.
"""
from __future__ import annotations

import functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import shutil
import tempfile
import threading
import time
import unittest

try:
    from playwright.sync_api import sync_playwright
except ImportError:  # pragma: no cover
    sync_playwright = None

SITE = Path(__file__).resolve().parents[1]


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def server_entry(name, players):
    return dict(address='203.0.113.10', port=27960, name=name, players=players, maxPlayers=10, map='Recife',
                mode='line', phase='active', protocol=3, official=True,
                ruleset=dict(id='public', label='Public', modified=False, changed=[]))


@unittest.skipIf(sync_playwright is None, 'needs Playwright with Chromium')
class SnapshotSiteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = Path(tempfile.mkdtemp(prefix='site-snapshot-'))
        cls.http = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(cls.root)))
        threading.Thread(target=cls.http.serve_forever, daemon=True).start()
        cls.base = f'http://127.0.0.1:{cls.http.server_address[1]}'
        shutil.copytree(SITE, cls.root / 'site', ignore=shutil.ignore_patterns('.git'))
        (cls.root / 'site/config.js').write_text(
            'window.PROMOD_SITE = { masters: [], snapshot: %s, downloads: %s, refreshSeconds: 600, source: "" };\n'
            % (json.dumps(cls.base + '/data/'), json.dumps(cls.base + '/releases/')))
        (cls.root / 'data').mkdir()
        cls.playwright = sync_playwright().start()
        cls.browser = None
        # Playwright's own Chromium, else any Chromium it downloaded earlier.
        found = sorted(Path.home().glob('.cache/ms-playwright/chromium-*/chrome-linux*/chrome'), reverse=True)
        for executable in [None] + found:
            try:
                cls.browser = cls.playwright.chromium.launch(executable_path=executable)
                break
            except Exception as error:  # noqa: BLE001  installed without its browser
                problem = error
        if cls.browser is None:
            cls.playwright.stop()
            cls.http.shutdown()
            cls.http.server_close()
            raise unittest.SkipTest(f'no Chromium for Playwright: {str(problem).splitlines()[0]}')

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.http.shutdown()
        cls.http.server_close()
        shutil.rmtree(cls.root, ignore_errors=True)

    def publish(self, *, updated, release=None):
        data = self.root / 'data'
        (data / 'servers.json').write_text(json.dumps(dict(ok=True, updated=int(updated),
                                                           servers=[server_entry('Snapshot Harbour', 4)])))
        (data / 'stats.json').write_text(json.dumps(dict(ok=True, peak=dict(servers=1, players=4), samples=[])))
        path = data / 'release.json'
        if release is None:
            path.unlink(missing_ok=True)
        else:
            path.write_text(json.dumps(release))

    def open(self, query=''):
        page = self.browser.new_page()
        self.addCleanup(page.close)
        requests = []
        page.on('request', lambda request: requests.append(request.url))
        page.goto(f'{self.base}/site/index.html{query}')
        page.wait_for_selector('#server-rows tr', state='attached', timeout=10_000)
        return page, requests

    def test_list_from_the_snapshot_without_asking_a_master(self):
        self.publish(updated=time.time())
        page, requests = self.open()
        self.assertIn('Snapshot Harbour', page.text_content('#server-rows'))
        self.assertTrue(page.eval_on_selector('#server-notice', 'b => b.hidden'))
        asked = [url for url in requests if '/v1/' in url]
        self.assertEqual(asked, [], 'a snapshot page never asks a master')
        self.assertIn(self.base + '/data/servers.json', requests)

    def test_join_opens_the_invite_page_which_helps_when_nothing_opens(self):
        self.publish(updated=time.time())
        page, _ = self.open()
        endpoint = page.text_content('#server-rows td.address code')
        page.click('#tab-servers')
        with page.expect_popup() as opened:
            page.click('#server-rows .join-link')
        invite = opened.value
        self.addCleanup(invite.close)
        invite.wait_for_selector('#join-ok', state='visible', timeout=10_000)
        self.assertEqual(invite.text_content('#join-address'), endpoint)
        self.assertEqual(invite.get_attribute('#join-open', 'href'), 'navalpromod://' + endpoint)
        self.assertIn("isn't installed yet", invite.text_content('#join-ok'))

    def test_nothing_published_yet_says_so_without_blaming_https(self):
        for name in ('servers.json', 'stats.json', 'release.json'):
            (self.root / 'data' / name).unlink(missing_ok=True)
        page = self.browser.new_page()
        self.addCleanup(page.close)
        page.goto(f'{self.base}/site/index.html')
        page.wait_for_function("!document.getElementById('server-notice').hidden", timeout=10_000)
        text = page.text_content('#server-notice')
        self.assertIn("The server list isn't available right now.", text)
        self.assertNotIn('https', text)
        self.assertTrue(page.eval_on_selector('#source-tab', 'a => getComputedStyle(a).display === "none"'),
                        'no Source Code tab without a source link')

    def test_an_old_list_says_how_old(self):
        self.publish(updated=time.time() - 40 * 60)
        page, _ = self.open()
        self.assertIn('Snapshot Harbour', page.text_content('#server-rows'))
        self.assertIn('40 minutes old', page.text_content('#server-notice'))

    def test_download_buttons_link_only_under_the_configured_address(self):
        files = {'promod-install-windows.exe': dict(size=1_000_000, sha256='a' * 64),
                 'promod-install-linux.sh': dict(size=2_000_000, sha256='b' * 64)}
        # The addresses come from the signed note's "downloads" (sign_release.py);
        # anything the master lists beside the note is not used.
        manifest = json.dumps(dict(version='1.2.3', published='2026-12-18T00:00:00Z', files=files, downloads={
            'promod-install-windows.exe': self.base + '/releases/v1.2.3/promod-install-windows.exe',
            'promod-install-linux.sh': 'https://elsewhere.example/promod-install-linux.sh'}))
        self.publish(updated=time.time(), release=dict(ok=True, manifest=manifest, signature='x', downloads={
            'promod-install-linux.sh': self.base + '/releases/v1.2.3/promod-install-linux.sh'}))
        page, _ = self.open()
        page.wait_for_selector('.download-windows', state='attached', timeout=10_000)
        windows = page.eval_on_selector('.download-windows', 'b => [b.tagName, b.getAttribute("href")]')
        linux = page.eval_on_selector('.download-linux', 'b => [b.tagName, b.getAttribute("href")]')
        self.assertEqual(windows, ['A', self.base + '/releases/v1.2.3/promod-install-windows.exe'])
        self.assertEqual(linux, ['SPAN', None], 'an address outside the configured one, or only beside the note, '
                                                'gets no link')
        # The checksum shows its ends only, but the page holds it whole: the tip and a copy give all 64.
        hashes = page.eval_on_selector_all('.download .hash', 'hs => hs.map(h => [h.textContent, h.title])')
        self.assertEqual(hashes[0], ['SHA-256 ' + 'a' * 64, 'SHA-256 ' + 'a' * 64])
        drawn = page.eval_on_selector('.download .hash-mid', 'm => getComputedStyle(m).fontSize')
        self.assertEqual(drawn, '0px', 'the middle of the checksum is not drawn')

    def test_a_note_without_github_addresses_links_no_download(self):
        files = {'promod-install-windows.exe': dict(size=1_000_000, sha256='a' * 64)}
        manifest = json.dumps(dict(version='1.2.4', published='2026-12-21T00:00:00Z', files=files))
        self.publish(updated=time.time(), release=dict(ok=True, manifest=manifest, signature='x'))
        page, _ = self.open()
        page.wait_for_selector('.download-windows', state='attached', timeout=10_000)
        self.assertEqual(page.eval_on_selector('.download-windows', 'b => [b.tagName, b.getAttribute("href")]'),
                         ['SPAN', None])

    def test_three_tabs_and_old_addresses_land_where_they_moved(self):
        manifest = json.dumps(dict(version='1.2.3', published='2026-12-18T00:00:00Z', notes=['Faster loading.'],
                                   files={'promod-install-windows.exe': dict(size=1_000_000, sha256='a' * 64)}))
        self.publish(updated=time.time(), release=dict(ok=True, manifest=manifest, signature='x', downloads={}))
        page, _ = self.open()
        tabs = page.eval_on_selector_all('.tabs [role="tab"]', 'links => links.map(a => a.textContent)')
        self.assertEqual(tabs, ['Overview', 'Details', 'Server Browser'])
        where = """() => [document.querySelector('.tab.active').id, document.querySelector('.tab.active').dataset.mode || '']"""
        for old, new in [('#installing', ['overview', '']), ('#installing/advanced', ['details', 'install']),
                         ('#rules', ['details', 'rules']), ('#host', ['details', 'host']),
                         ('#host/advanced', ['details', 'host-advanced']), ('#details/release', ['details', 'release']),
                         ('#docs/players/installing-the-client/linux', ['details', 'install'])]:
            page.goto(f'{self.base}/site/index.html{old}')
            page.wait_for_timeout(200)
            self.assertEqual(page.evaluate(where), new, old)
        # Plug & Play is in the Overview, in the "try it now" box: the installers, and the notes one click away in Details.
        page.goto(f'{self.base}/site/index.html#overview')
        page.wait_for_selector('.try-play .download-windows', state='attached', timeout=10_000)
        page.click('.try-play a.release-notes-link')
        page.wait_for_timeout(200)
        self.assertEqual(page.evaluate(where), ['details', 'release'])
        self.assertIn('Faster loading.', page.text_content('#release-notes-body'))

    def test_older_release_notes_stay_and_the_latest_shows_once(self):
        shown = "() => [...document.querySelectorAll('#release-notes strong')].filter(e => e.offsetParent).map(e => e.textContent)"
        listed = [f'Release {v}' for v in re.findall(r'<section data-version="([\d.]+)"', (SITE / 'index.html').read_text())]
        self.assertEqual(listed, sorted(listed, key=lambda name: [int(n) for n in name[8:].split('.')], reverse=True))
        self.assertGreater(len(listed), 2)
        self.publish(updated=time.time())
        page, _ = self.open()
        page.goto(f'{self.base}/site/index.html#details/release')
        page.wait_for_timeout(300)
        self.assertEqual(page.evaluate(shown), listed)  # no release published: the page's own
        for version, wanted in [(listed[0][8:], listed), ('99.0.0', ['Release 99.0.0'] + listed)]:
            manifest = json.dumps(dict(version=version, published='2026-12-18T00:00:00Z', notes=['n'], files={
                'promod-install-windows.exe': dict(size=1_000_000, sha256='a' * 64)}))
            self.publish(updated=time.time(), release=dict(ok=True, manifest=manifest, signature='x', downloads={}))
            page, _ = self.open()
            page.wait_for_selector('.try-play .download-windows', state='attached', timeout=10_000)
            page.goto(f'{self.base}/site/index.html#details/release')
            page.wait_for_timeout(300)
            self.assertEqual(page.evaluate(shown), wanted)

    def test_the_overview_fits_a_laptop_screen(self):
        manifest = json.dumps(dict(version='1.2.3', published='2026-12-18T00:00:00Z', notes=['n'], files={
            'promod-install-windows.exe': dict(size=1_000_000, sha256='a' * 64),
            'promod-install-linux': dict(size=2_000_000, sha256='b' * 64)}))
        self.publish(updated=time.time(), release=dict(ok=True, manifest=manifest, signature='x', downloads={}))
        for width, height in [(2560, 1440), (1920, 1080), (1366, 768), (1280, 720)]:
            page = self.browser.new_page(viewport={'width': width, 'height': height})
            self.addCleanup(page.close)
            page.goto(f'{self.base}/site/index.html#overview')
            page.wait_for_selector('.try-play .download-linux', state='attached', timeout=10_000)
            page.wait_for_timeout(300)
            spill = page.evaluate("() => { const t = document.getElementById('overview'); return t.scrollHeight - t.clientHeight; }")
            self.assertLessEqual(spill, 1, f'the Overview scrolls at {width}x{height} ({spill} px too tall)')
            # A big screen is filled, not a small block floating in the middle.
            spare = page.evaluate("""() => { const panel = document.querySelector('#overview .overview-panel');
                const used = Array.from(panel.children).reduce((sum, k) => sum + k.getBoundingClientRect().height, 0);
                return (panel.clientHeight - used) / panel.clientHeight; }""")
            self.assertLess(spare, 0.25, f'the Overview leaves {spare:.0%} of the screen empty at {width}x{height}')


if __name__ == '__main__':
    unittest.main()


class Tags(__import__('html.parser').parser.HTMLParser):
    """Every start tag of a page, with its attributes, and inline script text."""
    def __init__(self):
        super().__init__()
        self.tags, self.inline_scripts, self._script = [], [], False

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))
        self._script = tag == 'script' and not dict(attrs).get('src')

    def handle_endtag(self, tag):
        self._script = False

    def handle_data(self, data):
        if self._script and data.strip():
            self.inline_scripts.append(data)


def policy(page):
    """The page's Content-Security-Policy meta, as {directive: [sources]}."""
    tags = Tags()
    tags.feed(page.read_text(encoding='utf-8'))
    metas = [a['content'] for t, a in tags.tags if t == 'meta' and a.get('http-equiv') == 'Content-Security-Policy']
    if len(metas) != 1:
        return None, tags
    rules = {}
    for part in metas[0].split(';'):
        words = part.split()
        if words:
            rules[words[0]] = words[1:]
    return rules, tags


def config_value(name):
    import re
    text = (SITE / 'config.js').read_text(encoding='utf-8')
    found = re.search(name + r":\s*(\[[^\]]*\]|'[^']*')", text)
    return found.group(1) if found else ''


class SiteContentPolicyTests(unittest.TestCase):
    """The pages say what they may load (a Content Security Policy in a meta
    tag: GitHub Pages sends no headers), and nothing they load today is
    outside it. No browser needed."""

    def test_both_pages_have_one_strict_policy_before_anything_loads(self):
        for page in (SITE / 'index.html', SITE / 'join' / 'index.html'):
            rules, tags = policy(page)
            self.assertIsNotNone(rules, page)
            self.assertEqual(rules.get('default-src'), ["'none'"], page)
            self.assertEqual(rules.get('script-src'), ["'self'"], page)
            self.assertEqual(rules.get('style-src'), ["'self'"], page)
            self.assertEqual(rules.get('base-uri'), ["'none'"], page)
            self.assertEqual(rules.get('object-src'), ["'none'"], page)
            # Before the first thing that loads (the stylesheet).
            names = [t for t, a in tags.tags]
            first_csp = next(i for i, (t, a) in enumerate(tags.tags) if a.get('http-equiv') == 'Content-Security-Policy')
            self.assertLess(first_csp, names.index('link'), page)

    def test_nothing_on_the_pages_is_outside_the_policy(self):
        for page in (SITE / 'index.html', SITE / 'join' / 'index.html'):
            rules, tags = policy(page)
            self.assertEqual(tags.inline_scripts, [], page)
            for tag, attrs in tags.tags:
                self.assertFalse([a for a in attrs if a.startswith('on')], f'{page}: event handler on <{tag}>')
                self.assertNotIn('style', attrs, f'{page}: style attribute on <{tag}>')
                self.assertNotEqual(tag, 'style', page)
                for key in ('src', 'poster') + (('href',) if tag == 'link' else ()):
                    value = attrs.get(key)
                    if not value:
                        continue
                    if value.startswith('data:'):
                        self.assertIn('data:', rules.get('img-src', []), f'{page}: {value[:30]}')
                    else:
                        self.assertNotRegex(value, r'^[a-z]+:|^//', f'{page}: <{tag} {key}> loads from another site')

    def test_the_demo_player_is_the_only_frame_the_page_may_load(self):
        import re
        rules, tags = policy(SITE / 'index.html')
        hosts = set(re.findall(r'https://([a-z0-9.-]+)/embed/', (SITE / 'app.js').read_text(encoding='utf-8')))
        self.assertEqual(hosts, {'www.youtube-nocookie.com'})
        self.assertEqual(rules.get('frame-src'), ['https://www.youtube-nocookie.com'])
        dialog = next(a for t, a in tags.tags if a.get('id') == 'demo-dialog')
        self.assertRegex(dialog.get('data-youtube', ''), r'^[A-Za-z0-9_-]{11}$')
        link = next(a for t, a in tags.tags if a.get('id') == 'demo-open')
        self.assertEqual(link['href'], 'https://www.youtube.com/watch?v=' + dialog['data-youtube'])

    def test_the_page_may_fetch_what_config_js_names(self):
        import re
        rules, _ = policy(SITE / 'index.html')
        allowed = rules.get('connect-src', [])
        snapshot = config_value('snapshot').strip("'")
        origins = [re.match(r'^(https?://[^/]+)', snapshot).group(1)] if snapshot else []
        origins += re.findall(r"'(https?://[^/']+)", config_value('masters'))
        self.assertTrue(origins)
        for origin in origins:
            self.assertIn(origin, allowed, 'add it to connect-src in index.html')
        # A preview's own master (?master=http://127.0.0.1:PORT).
        self.assertIn('http://127.0.0.1:*', allowed)


NODE = shutil.which('node')

# app.js under node, with a stand-in page: which addresses it fetches.
HARNESS = r'''
const fs = require('fs');
const [app, config, joinlink, search] = process.argv.slice(2);
const stub = () => new Proxy(function () {}, {
  get: (t, k) => (k === 'checked' ? false : k === 'value' ? '' : k === 'options' ? [{}] : k === Symbol.toPrimitive ? () => '' : stub()),
  set: () => true, apply: () => stub(),
});
const fetched = [];
global.window = { location: { search, protocol: 'https:', hash: '' } };
global.location = global.window.location;
global.document = { getElementById: () => stub(), querySelectorAll: () => [], createElement: () => stub(),
                    createTextNode: () => stub(), hidden: false };
global.fetch = (url) => { fetched.push(String(url)); return Promise.reject(new Error('offline')); };
global.setInterval = () => 0;
new Function(fs.readFileSync(config, 'utf8'))();
new Function(fs.readFileSync(joinlink, 'utf8'))();
new Function(fs.readFileSync(require('path').join(require('path').dirname(app), 'versions.js'), 'utf8'))();
new Function(fs.readFileSync(app, 'utf8'))();
setTimeout(() => { console.log(JSON.stringify(fetched)); }, 200);
'''


@unittest.skipIf(NODE is None, 'needs node')
class PreviewMasterTests(unittest.TestCase):
    """?master= asks only a master on this machine: a link to the site with
    another address can't make it show that site's list and downloads."""

    def fetched(self, search):
        import subprocess
        with tempfile.NamedTemporaryFile('w', suffix='.js', delete=False) as harness:
            harness.write(HARNESS)
        try:
            out = subprocess.run([NODE, harness.name, str(SITE / 'app.js'), str(SITE / 'config.js'),
                                  str(SITE / 'joinlink.js'), search], capture_output=True, text=True, timeout=30)
        finally:
            Path(harness.name).unlink()
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout.strip().splitlines()[-1])

    def test_another_sites_master_is_ignored(self):
        for search in ('?master=https://evil.example', '?master=http://203.0.113.9:27950', '?master=http://127.0.0.1.evil.example',
                       '?master=http://localhost@evil.example', '?master=https://evil.example/?x=http://127.0.0.1'):
            urls = self.fetched(search)
            self.assertTrue(urls, search)
            self.assertTrue(all(u.startswith('https://raw.githubusercontent.com/') for u in urls), (search, urls))

    def test_a_master_on_this_machine_is_asked(self):
        for master in ('http://127.0.0.1:27950', 'http://localhost:27950'):
            urls = self.fetched('?master=' + master)
            self.assertTrue(urls and all(u.startswith(master + '/v1/') for u in urls), (master, urls))


VERSIONS = r'''
global.window = {};
require(process.argv[2]);
const v = window.PromodVersions;
const B = 'a'.repeat(64), C = 'b'.repeat(64);
const s = (protocol, gameBuild, official = true) => ({ protocol, gameBuild, official });
const out = {
  majority: v.fromServers([s(3, B), s(3, B), s(2, B)]),
  officialFirst: v.fromServers([s(3, B), s(3, B), s(2, C, false), s(2, C, false), s(2, C, false)]),
  tie: v.fromServers([s(3, B), s(2, B)]),
  single: v.fromServers([s(3, B)]),
  release: v.fromRelease({ protocol: 4, gameBuild: C }),
  badRelease: v.fromRelease({ protocol: 'x', gameBuild: 'not hex' }),
  olderPromod: v.mismatch(s(2, B), { protocol: 3, gameBuild: B }),
  otherBuild: v.mismatch(s(3, C), { protocol: 3, gameBuild: B }),
  same: v.mismatch(s(3, B), { protocol: 3, gameBuild: B }),
  unknown: v.mismatch(s(0, ''), { protocol: 3, gameBuild: B }),
  noReference: v.mismatch(s(2, C), null),
  build: [v.build(B), v.build('<b>'), v.protocol(3), v.protocol(-1), v.protocol('3')],
};
console.log(JSON.stringify(out));
'''


@unittest.skipIf(NODE is None, 'needs node')
class VersionTagTests(unittest.TestCase):
    """versions.js: which listed servers run another Promod version or game
    build than the latest release, or than most servers when there is none."""

    def test_reference_and_mismatches(self):
        import subprocess
        with tempfile.NamedTemporaryFile('w', suffix='.js', delete=False) as harness:
            harness.write(VERSIONS)
        try:
            out = subprocess.run([NODE, harness.name, str(SITE / 'versions.js')], capture_output=True, text=True, timeout=30)
        finally:
            Path(harness.name).unlink()
        self.assertEqual(out.returncode, 0, out.stderr)
        got = json.loads(out.stdout)
        b, c = 'a' * 64, 'b' * 64
        self.assertEqual(got['majority'], {'protocol': 3, 'gameBuild': b})
        self.assertEqual(got['officialFirst'], {'protocol': 3, 'gameBuild': b})
        self.assertIsNone(got['tie'])
        self.assertIsNone(got['single'])
        self.assertEqual(got['release'], {'protocol': 4, 'gameBuild': c})
        self.assertIsNone(got['badRelease'])
        self.assertEqual((got['olderPromod'], got['otherBuild'], got['same'], got['unknown'], got['noReference']),
                         ('promod', 'game', '', '', ''))
        self.assertEqual(got['build'], [b, '', 3, 0, 0])

    def test_the_page_loads_it_before_app_js(self):
        page = (SITE / 'index.html').read_text(encoding='utf-8')
        self.assertLess(page.index('src="versions.js"'), page.index('src="app.js"'))
