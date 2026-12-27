# Naval Promod website

The site at [navalpromod.org](https://navalpromod.org), served by GitHub
Pages from this repository. Plain HTML, CSS and JavaScript: edit the files
here and push.

The Docs tab is the exception. Its guides are edited in the code repository's
`docs/` folder and copied here with Python 3:

```sh
python3 tools/site_docs.py --docs ../navalpromod-release/docs
```

The Release Notes tab shows the latest release by itself. Add each release's
notes to `#release-notes-list` in `index.html` too, newest first, so they stay
when the next one comes out.

## Preview

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open `http://127.0.0.1:8000/`, or `http://127.0.0.1:8000/?demo` for made-up
servers.

## Tests

```sh
python3 -m unittest discover -s tests
```

The browser tests need Playwright with Chromium, and some need Node.js; they
are skipped without them.

`config.js` says where the server list and the downloads come from. An
address added there also goes in `connect-src` in `index.html`.
