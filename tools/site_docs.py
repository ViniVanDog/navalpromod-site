#!/usr/bin/env python3
"""Builds the website's Docs tab from the docs/ folder of the code repository.

    python3 tools/site_docs.py --docs ../navalpromod-release/docs           write the tab into index.html
    python3 tools/site_docs.py --docs ../navalpromod-release/docs --check   exit 1 if it is out of date

The guides are edited in the code repository; this copies them here. The tab
sits between the `docs:start` and `docs:end` comments of index.html: a menu,
one article per doc (tabs.js shows one at a time, by the address:
#docs/players/game-rules/battle-sets) and each doc's list of sections.
Heading ids are those addresses, so links work without JavaScript too.
Everything else in index.html is edited by hand.

Only the pages listed in PAGES go on the site. Python standard library only.
The Markdown reader covers what the docs use: headings, paragraphs, lists
(nested by indent), tables, fenced code, quotes, rules, inline code, bold,
italics and links. Every character of the source is escaped, so the pages
carry no HTML or script from the docs. Links to another listed doc go to its
page; any other relative link stops the build, so a new link is seen.
"""
from __future__ import annotations

import argparse
import html
import posixpath
import re
import sys
from pathlib import Path
from urllib.parse import quote, unquote

INDEX = Path(__file__).resolve().parents[1] / 'index.html'
START, END = '<!-- docs:start -->', '<!-- docs:end -->'

# (section folder, section title, [doc file names]) in the order the site shows them.
PAGES = [
    ('players', 'Players', ['Installing the client.md', 'Demos.md', 'Game rules.md', 'Battle coverage.md']),
    ('hosts', 'Hosts', ['Hosting a server.md']),
    ('devs', 'Developers', ['Architecture.md', 'HTTP protocol.md', 'Master server protocol.md', 'Arena packs.md', 'Game file changes.md']),
]
# The title a doc shows on the site, where the site's own tabs already give
# the plain version (Play, Host) and the doc is the longer one. Its anchor
# and its name in the Docs index stay the file's own title.
SITE_TITLES = {
    'players/Installing the client.md': 'Advanced Install',
    'hosts/Hosting a server.md': 'Advanced Guide',
}
# Docs the site doesn't show: links to them open the file on GitHub.
ON_GITHUB = {'hosts/Demos as evidence.md'}
GITHUB_DOCS = 'https://github.com/ViniVanDog/navalpromod-release/blob/main/docs/'
CREDITS = 'NOTICE'  # docs/NOTICE, shown as plain text under the key 'credits'


def doc_key(folder: str, doc: str) -> str:
    """players/Game rules.md -> players/game-rules: the doc's address in the tab."""
    return folder + '/' + re.sub(r'[^a-z0-9]+', '-', doc.removesuffix('.md').lower()).strip('-')


def doc_map() -> dict[str, str]:
    """docs-relative source path -> the doc's key."""
    pages = {f'{folder}/{doc}': doc_key(folder, doc) for folder, _, docs in PAGES for doc in docs}
    pages[CREDITS] = 'credits'
    return pages


# --- Inline ---------------------------------------------------------------

CODE_SPAN = re.compile(r'(`+)(.+?)\1', re.S)
LINK = re.compile(r'(!?)\[([^\]]+)\]\(([^)\s]+)\)')
BOLD = re.compile(r'\*\*(?=\S)(.+?)(?<=\S)\*\*', re.S)
ITALIC = re.compile(r'(?<![\w*])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![\w*])', re.S)
ITALIC_U = re.compile(r'(?<![\w])_(?=\S)(.+?)(?<=\S)_(?![\w])', re.S)
ESCAPE = re.compile(r'\\([!-/:-@\[-`{-~])')


class Inline:
    """Renders inline Markdown; `link` maps a source URL to the page's URL."""

    def __init__(self, link):
        self.link = link

    def __call__(self, text: str) -> str:
        held: list[str] = []

        def hold(fragment: str) -> str:
            held.append(fragment)
            return f'\x00{len(held) - 1}\x00'

        text = text.replace('\x00', '')
        text = CODE_SPAN.sub(lambda m: hold(f'<code>{html.escape(m.group(2).strip())}</code>'), text)
        text = ESCAPE.sub(lambda m: hold(html.escape(m.group(1))), text)

        def link(m):
            if m.group(1):  # an image: the docs show none, so its alt text stands in
                return hold(html.escape(m.group(2)))
            url = self.link(m.group(3))
            outside = url.startswith(('http://', 'https://'))
            rel = ' rel="noopener"' if outside else ''
            return hold(f'<a href="{html.escape(url)}"{rel}>') + m.group(2) + hold('</a>')

        text = LINK.sub(link, text)
        text = html.escape(text, quote=False)
        text = BOLD.sub(r'<strong>\1</strong>', text)
        text = ITALIC.sub(r'<em>\1</em>', text)
        text = ITALIC_U.sub(r'<em>\1</em>', text)
        text = re.sub(r'\s*\n\s*', '\n', text.strip())
        return re.sub('\x00(\\d+)\x00', lambda m: held[int(m.group(1))], text)


def plain(text: str) -> str:
    """Heading text without markup, for anchors and titles."""
    text = CODE_SPAN.sub(lambda m: m.group(2), text)
    text = LINK.sub(lambda m: m.group(2), text)
    return re.sub(r'[*_]', '', ESCAPE.sub(r'\1', text)).strip()


def slug(text: str) -> str:
    """GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens."""
    return re.sub(r'[^\w\- ]', '', plain(text).lower()).replace(' ', '-')


# --- Blocks ---------------------------------------------------------------

FENCE = re.compile(r'^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)')
HEADING = re.compile(r'^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$')
RULE = re.compile(r'^ {0,3}([-*_])(\s*\1){2,}\s*$')
MARKER = re.compile(r'^( *)([-*+]|\d{1,9}[.)])( +|$)')
TABLE_SEP = re.compile(r'^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$')
COMMENT = re.compile(r'<!--.*?-->', re.S)


def split_row(line: str) -> list[str]:
    line = line.strip()
    if line.startswith('|'):
        line = line[1:]
    if line.endswith('|') and not line.endswith('\\|'):
        line = line[:-1]
    return [cell.strip().replace('\\|', '|') for cell in re.split(r'(?<!\\)\|', line)]


class Renderer:
    def __init__(self, inline: Inline, key: str, title: str | None = None):
        self.inline = inline
        self.key = key
        self.title = title  # shown instead of the first h1's text
        self.titled = False
        self.ids: dict[str, int] = {}
        self.headings: list[tuple[int, str, str]] = []  # (level, id, text)

    def anchor(self, text: str) -> str:
        base = slug(text) or 'section'
        count = self.ids.get(base, 0)
        self.ids[base] = count + 1
        return f'docs/{self.key}/' + (base if count == 0 else f'{base}-{count}')

    def starts_block(self, line: str) -> bool:
        return bool(FENCE.match(line) or HEADING.match(line) or RULE.match(line)
                    or line.lstrip().startswith('>') or (MARKER.match(line) and not MARKER.match(line).group(1)))

    def blocks(self, lines: list[str], tight: bool = False) -> str:
        out: list[str] = []
        i = 0
        while i < len(lines):
            line = lines[i]
            if not line.strip():
                i += 1
                continue
            fence = FENCE.match(line)
            if fence:
                mark, lang = fence.group(1), fence.group(2)
                indent = len(line) - len(line.lstrip(' '))
                body = []
                i += 1
                while i < len(lines) and not lines[i].strip().startswith(mark):
                    body.append(lines[i][indent:] if lines[i][:indent].strip() == '' else lines[i].lstrip())
                    i += 1
                i += 1
                cls = f' class="language-{html.escape(lang)}"' if lang else ''
                out.append(f'<pre><code{cls}>{html.escape(chr(10).join(body))}</code></pre>')
                continue
            heading = HEADING.match(line)
            if heading:
                level, text = len(heading.group(1)), heading.group(2)
                ident = self.anchor(text)
                self.headings.append((level, ident, plain(text)))
                shown = html.escape(self.title) if level == 1 and self.title and not self.titled else self.inline(text)
                if level == 1:
                    self.titled = True
                out.append(f'<h{level} id="{ident}">{shown}'
                           f'<a class="anchor" href="#{ident}" aria-label="Link to this section">#</a></h{level}>')
                i += 1
                continue
            if RULE.match(line):
                out.append('<hr>')
                i += 1
                continue
            if '|' in line and i + 1 < len(lines) and TABLE_SEP.match(lines[i + 1]) and '-' in lines[i + 1]:
                out.append(self.table(lines, i))
                i += 2
                while i < len(lines) and lines[i].strip() and '|' in lines[i]:
                    i += 1
                continue
            if line.lstrip().startswith('>'):
                quoted = []
                while i < len(lines) and lines[i].lstrip().startswith('>'):
                    quoted.append(re.sub(r'^\s*> ?', '', lines[i]))
                    i += 1
                kind = re.match(r'\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$', quoted[0]) if quoted else None
                if kind:
                    quoted = quoted[1:]
                cls = f' class="callout callout-{kind.group(1).lower()}"' if kind else ''
                out.append(f'<blockquote{cls}>{self.blocks(quoted)}</blockquote>')
                continue
            if MARKER.match(line):
                i = self.list_block(lines, i, out)
                continue
            para = [line]
            i += 1
            while i < len(lines) and lines[i].strip() and not self.starts_block(lines[i]) \
                    and not ('|' in lines[i] and i + 1 < len(lines) and TABLE_SEP.match(lines[i + 1])):
                para.append(lines[i])
                i += 1
            text = self.inline('\n'.join(para))
            out.append(text if tight else f'<p>{text}</p>')
        return '\n'.join(out)

    def table(self, lines: list[str], i: int) -> str:
        head = split_row(lines[i])
        aligns = []
        for cell in split_row(lines[i + 1]):
            left, right = cell.startswith(':'), cell.endswith(':')
            aligns.append('center' if left and right else 'right' if right else 'left' if left else '')
        rows = []
        j = i + 2
        while j < len(lines) and lines[j].strip() and '|' in lines[j]:
            rows.append(split_row(lines[j]))
            j += 1

        def cells(row, tag):
            row = (row + [''] * len(head))[:len(head)]
            styles = [f' style="text-align:{a}"' if a else '' for a in aligns + [''] * len(head)]
            return ''.join(f'<{tag}{s}>{self.inline(c)}</{tag}>' for c, s in zip(row, styles))

        body = '\n'.join(f'<tr>{cells(r, "td")}</tr>' for r in rows)
        return (f'<div class="table-wrap"><table>\n<thead><tr>{cells(head, "th")}</tr></thead>\n'
                f'<tbody>\n{body}\n</tbody></table></div>')

    def list_block(self, lines: list[str], i: int, out: list[str]) -> int:
        first = MARKER.match(lines[i])
        base = len(first.group(1))
        ordered = first.group(2)[0].isdigit()
        items: list[list[str]] = []
        loose = False
        while i < len(lines):
            line = lines[i]
            marker = MARKER.match(line)
            if marker and len(marker.group(1)) == base and marker.group(2)[0].isdigit() == ordered:
                width = len(marker.group(0)) if marker.group(3) else len(marker.group(0)) + 1
                items.append([line[len(marker.group(0)):]])
                content = width
                i += 1
                continue
            if not line.strip():
                # A blank line: the list goes on only if what follows belongs to it.
                j = i
                while j < len(lines) and not lines[j].strip():
                    j += 1
                if j >= len(lines):
                    break
                nxt = lines[j]
                indent = len(nxt) - len(nxt.lstrip(' '))
                nxt_marker = MARKER.match(nxt)
                same = nxt_marker and len(nxt_marker.group(1)) == base and nxt_marker.group(2)[0].isdigit() == ordered
                if indent >= content or same:
                    loose = True
                    items[-1].extend([''] * (j - i))
                    i = j
                    continue
                break
            indent = len(line) - len(line.lstrip(' '))
            if indent < content and self.starts_block(line):
                break
            if indent <= base and MARKER.match(line):
                break
            items[-1].append(line[content:] if indent >= content else line.lstrip())
            i += 1
        tag = 'ol' if ordered else 'ul'
        start = int(first.group(2)[:-1]) if ordered else 1
        attr = f' start="{start}"' if ordered and start != 1 else ''
        rendered = '\n'.join(f'<li>{self.blocks(item, tight=not loose)}</li>' for item in items)
        out.append(f'<{tag}{attr}>\n{rendered}\n</{tag}>')
        return i


# --- Pages ----------------------------------------------------------------

def link_for(source: str, pages: dict[str, str]):
    """A link resolver for the doc at docs/<source>: every link to a doc
    becomes that doc's address in the tab, its #section included."""

    def resolve(url: str) -> str:
        if url.startswith(('http://', 'https://', 'mailto:')):
            return url
        path, _, fragment = url.partition('#')
        target = source if not path else posixpath.normpath(posixpath.join(posixpath.dirname(source), unquote(path)))
        if target in ON_GITHUB:
            return GITHUB_DOCS + quote(target) + (f'#{fragment}' if fragment else '')
        if target not in pages:
            sys.exit(f'{source}: link to {url!r}, which is not a doc on the site (add it to PAGES or drop the link)')
        return f'#docs/{pages[target]}' + (f'/{fragment}' if fragment else '')

    return resolve


def menu() -> str:
    groups = []
    for folder, title, docs in PAGES:
        items = [f'<li><a href="#docs/{doc_key(folder, doc)}">{html.escape(doc.removesuffix(".md"))}</a></li>'
                 for doc in docs]
        groups.append(f'<h2>{title}</h2>\n<ul>\n' + '\n'.join(items) + '\n</ul>')
    groups.append('<h2>About</h2>\n<ul>\n<li><a href="#docs/credits">Credits and licence</a></li>\n</ul>')
    return '<ul>\n<li><a href="#docs/index">All docs</a></li>\n</ul>\n' + '\n'.join(groups)


def toc(key: str, headings: list[tuple[int, str, str]]) -> str:
    items = [f'<li class="toc-{level}"><a href="#{ident}">{html.escape(text)}</a></li>'
             for level, ident, text in headings if level in (2, 3)]
    if len(items) < 2:
        return ''
    return (f'<div data-toc-for="{key}">\n<h2>On this page</h2>\n<ul>\n' + '\n'.join(items)
            + '\n</ul>\n</div>')


def summary(text: str) -> str:
    """The doc's first paragraph after its title, as plain text."""
    for block in re.split(r'\n\s*\n', COMMENT.sub('', text)):
        block = block.strip()
        if block and not block.startswith(('#', '|', '```', '-', '>')) and not MARKER.match(block):
            return plain(' '.join(block.split()))
    return ''


def article(key: str, body: str) -> str:
    return f'<article class="doc" id="docs/{key}" data-doc="{key}">\n{body}\n</article>'


def build(docs_root: Path) -> str:
    """The Docs tab's HTML, from docs:start to docs:end."""
    pages = doc_map()
    articles, tocs, index = [], [], []
    for folder, title, docs in PAGES:
        entries = []
        for doc in docs:
            source = f'{folder}/{doc}'
            text = (docs_root / source).read_text(encoding='utf-8')
            key = pages[source]
            renderer = Renderer(Inline(link_for(source, pages)), key, SITE_TITLES.get(source))
            articles.append(article(key, renderer.blocks(COMMENT.sub('', text).splitlines())))
            tocs.append(toc(key, renderer.headings))
            first = next((h for h in renderer.headings if h[0] == 1), None)
            name = first[2] if first else doc.removesuffix('.md')
            entries.append(f'<li><a href="#docs/{key}">{html.escape(name)}</a>'
                           f'<p>{html.escape(summary(text))}</p></li>')
        index.append(f'<h2>{title}</h2>\n<ul class="doc-index">\n' + '\n'.join(entries) + '\n</ul>')
    notice = (docs_root / CREDITS).read_text(encoding='utf-8')
    articles.append(article('credits', '<h1>Credits and licence</h1>\n'
                            f'<pre class="notice-text">{html.escape(notice.rstrip())}</pre>'))
    articles.insert(0, article('index', '<h1>Docs</h1>\n<p>Everything about playing, hosting and building Promod.</p>\n'
                               + '\n'.join(index)))
    return (f'{START}\n<div class="grid docs-grid">\n'
            f'<nav class="panel scroll-panel doc-nav" aria-label="Docs">\n{menu()}\n</nav>\n'
            '<div class="panel scroll-panel doc-view" id="doc-view">\n' + '\n'.join(articles) + '\n</div>\n'
            '<nav class="panel scroll-panel doc-toc" aria-label="On this page">\n'
            + '\n'.join(t for t in tocs if t) + f'\n</nav>\n</div>\n{END}')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--docs', type=Path, required=True, help="the code repository's docs/ folder")
    parser.add_argument('--check', action='store_true', help='exit 1 if the Docs tab is out of date')
    args = parser.parse_args()
    if not (args.docs / CREDITS).is_file():
        sys.exit(f'{args.docs}: not the docs/ folder of the code repository')
    page = INDEX.read_text(encoding='utf-8')
    if page.count(START) != 1 or page.count(END) != 1:
        sys.exit(f'{INDEX}: needs one {START} and one {END}')
    before, rest = page.split(START)
    _, after = rest.split(END)
    wanted = before + build(args.docs) + after
    if args.check:
        if wanted != page:
            print('out of date: the Docs tab in index.html (run this without --check)')
            return 1
        print('index.html: Docs tab up to date')
        return 0
    if wanted != page:
        INDEX.write_text(wanted, encoding='utf-8')
    print('index.html: Docs tab written')
    return 0


if __name__ == '__main__':
    sys.exit(main())
