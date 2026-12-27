// Naval Promod site: the live server list and the latest release, read
// from the master server in the browser. Everything a master returns is
// untrusted text: it reaches the page through textContent only, never as
// HTML, and links are built only from names that pass a strict pattern.
(function () {
  'use strict';

  const settings = window.PROMOD_SITE || {};
  const params = new URLSearchParams(location.search);
  const demo = params.has('demo') || settings.demo === true;
  // A snapshot is a folder of JSON files that the master publishes at a fixed
  // pace (a branch of a GitHub repository, read through
  // raw.githubusercontent.com): the page reads those and never contacts a
  // master. The address ends with a slash. ?master= in the address (a local
  // preview, below) asks that master instead.
  // A folder address: https, or http on this machine (a preview); ends in /.
  const folder = (value) => typeof value === 'string' &&
    /^(https:\/\/[^\s/]+|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?)(\/[^\s]*)?\/$/.test(value) ? value : '';
  // ?master= is for a local preview only: a master on this machine. Any
  // other address is ignored, so a link to this page can't make it show
  // someone else's server list, release notes or download buttons.
  const previewMaster = (value) => typeof value === 'string' &&
    /^https?:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/i.test(value) ? value : '';
  const override = previewMaster(params.get('master'));
  const snapshot = override ? '' : folder(settings.snapshot);
  // A download button links a file's address from the signed release note
  // ("downloads", written by sign_release.py) only when it starts with this
  // one, where the project's installers live. Anything else is not linked.
  const downloadsFrom = folder(settings.downloads);
  // A snapshot older than this is shown with a warning: the master has not
  // published since.
  const staleMs = 15 * 60 * 1000;
  const snapshotFiles = { '/v1/servers': 'servers.json', '/v1/release': 'release.json', '/v1/stats?days=7': 'stats.json' };
  // The list is fetched again on this fixed interval, and only while the page
  // is in view. With a snapshot, match it to the master's upload pace.
  const refreshSeconds = Number.isFinite(settings.refreshSeconds) ? settings.refreshSeconds : 60;
  const refreshMs = Math.max(15, refreshSeconds) * 1000;
  let loading = false;
  const timeoutMs = 8000;

  function masterList() {
    if (override) return [override];
    return (settings.masters || []).filter((m) => /^https?:\/\/[^\s/?#]+$/i.test(m));
  }
  const masters = masterList();

  const $ = (id) => document.getElementById(id);
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  const str = (value, max) => (typeof value === 'string' ? value : '').slice(0, max || 80);
  const int = (value) => (Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0);

  async function getJson(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store', credentials: 'omit',
                                          referrerPolicy: 'no-referrer' });
      if (!response.ok) {
        const error = new Error('HTTP ' + response.status);
        error.status = response.status;
        throw error;
      }
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  // The first master that answers serves both the list and the release.
  let activeMaster = null;
  async function fromMasters(path) {
    if (snapshot) {
      if (!snapshotFiles[path]) throw new Error('not in the snapshot');
      return getJson(snapshot + snapshotFiles[path]);
    }
    const order = activeMaster ? [activeMaster, ...masters.filter((m) => m !== activeMaster)] : masters;
    let last = null;
    for (const master of order) {
      try {
        const value = await getJson(master + path);
        activeMaster = master;
        return value;
      } catch (error) {
        last = error;
        if (error.status === 404) throw error;
      }
    }
    throw last || new Error('no master configured');
  }

  // --- Server list -------------------------------------------------------

  const phases = {
    waiting: 'Waiting for captains', bans: 'Bans', picks: 'Picks', draft: 'Draft', loadout: 'Loadout',
    loading: 'Loading battle', active: 'In battle', done: 'Scoreboard',
  };

  let servers = [];
  let lastUpdate = null;
  // The Promod version and game build players should have (versions.js):
  // the latest release's once it is read, else what most servers run.
  const versions = window.PromodVersions || null;
  let releaseVersion = null;
  let reference = null;
  const versionTags = {
    promod: ['Other Promod version', 'This server runs another Promod version than the current one: the game shows it greyed out, '
      + 'and one side has to update before you can join.'],
    game: ['Other game build', 'This server\'s game data comes from another Naval Action build than the current one: '
      + 'the game shows it greyed out until both are on the same build.'],
  };

  // A server's country (ISO 3166 two letters, when the master sends one) as
  // its flag: the two regional-indicator letters that systems draw as a flag
  // (Windows draws the letters instead), and the country's name for the tip.
  let regionNames = null;
  try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (_) { regionNames = null; }
  function countryName(code) {
    try { return (regionNames && regionNames.of(code)) || code; } catch (_) { return code; }
  }
  function flag(code) {
    if (!code) {
      const none = el('span', 'flag flag-none', '·');
      none.title = 'Country not known';
      return none;
    }
    const span = el('span', 'flag', String.fromCodePoint(...[...code].map((c) => 0x1F1E6 + c.charCodeAt(0) - 65)));
    span.title = countryName(code);
    span.setAttribute('role', 'img');
    span.setAttribute('aria-label', countryName(code));
    return span;
  }

  function clean(server) {
    if (!server || typeof server !== 'object') return null;
    const ruleset = server.ruleset && typeof server.ruleset === 'object' ? server.ruleset : {};
    const port = int(server.port);
    const address = str(server.address, 64);
    if (!address || !port || port > 65535) return null;
    return {
      name: str(server.name, 64) || address,
      motd: str(server.motd, 160),
      region: str(server.region, 32),
      country: typeof server.country === 'string' && /^[A-Z]{2}$/.test(server.country) ? server.country : '',
      map: str(server.map, 48),
      mode: str(server.modeLabel, 32) || str(server.mode, 32),
      phase: str(server.phase, 16),
      players: int(server.players),
      maxPlayers: int(server.maxPlayers),
      password: server.password === true,
      steam: server.verifiedSteam === true,
      rulesetLabel: str(ruleset.label, 32) || str(ruleset.id, 32),
      modified: ruleset.modified === true,
      changed: Array.isArray(ruleset.changed) ? ruleset.changed.filter((c) => typeof c === 'string').slice(0, 16) : [],
      official: server.official === true,
      version: str(server.version, 16),
      protocol: versions ? versions.protocol(server.protocol) : 0,
      gameBuild: versions ? versions.build(server.gameBuild) : '',
      endpoint: (address.includes(':') ? '[' + address + ']' : address) + ':' + port,
    };
  }

  // Click a column heading to sort by it; click again to reverse.
  // By default, the servers with the most captains online come first.
  let sortKey = 'players';
  let sortDir = -1;
  const sortValue = {
    country: (s) => (s.country ? countryName(s.country) : '\uffff').toLowerCase(),
    name: (s) => s.name.toLowerCase(),
    map: (s) => (s.map + ' ' + s.mode).toLowerCase(),
    players: (s) => s.players,
    ruleset: (s) => s.rulesetLabel.toLowerCase(),
    address: (s) => s.endpoint,
  };

  function visible() {
    const hideEmpty = $('hide-empty').checked;
    const map = $('filter-map').value;
    const set = $('filter-set').value;
    const list = servers.filter((s) => !(hideEmpty && s.players === 0)
      && (!map || s.map === map) && (!set || s.mode === set));
    if (!sortKey) return list;
    const value = sortValue[sortKey];
    return list.slice().sort((a, b) => {
      const x = value(a), y = value(b);
      const order = typeof x === 'number' ? x - y : String(x).localeCompare(String(y));
      return order * sortDir || a.name.localeCompare(b.name);
    });
  }

  function sortBy(key) {
    if (sortKey === key) sortDir = -sortDir;
    else { sortKey = key; sortDir = key === 'players' ? -1 : 1; }
    document.querySelectorAll('#server-table th[data-sort]').forEach((th) => {
      if (th.dataset.sort === sortKey) th.setAttribute('aria-sort', sortDir > 0 ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
    render();
  }

  function copyButton(text) {
    const button = el('button', 'copy', 'Copy');
    button.type = 'button';
    button.title = 'Copy the address for Direct connect';
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = 'Copied';
      } catch (_) {
        button.textContent = 'Select it';
      }
      setTimeout(() => { button.textContent = 'Copy'; }, 1500);
    });
    return button;
  }

  function row(s) {
    const tr = el('tr');

    const country = el('td', 'flag-col');
    country.append(flag(s.country));
    tr.append(country);

    const name = el('td', 'name');
    const title = el('div', 'server-name');
    title.append(document.createTextNode(s.name));
    if (s.password) title.append(el('span', 'tag', 'Password'));
    if (s.steam) title.append(el('span', 'tag', 'Steam check'));
    const other = versions ? versions.mismatch(s, reference) : '';
    if (other) {
      const tag = el('span', 'tag tag-warn', versionTags[other][0]);
      tag.title = versionTags[other][1];
      title.append(tag);
    }
    if (s.motd) title.title = s.motd;
    name.append(title);
    tr.append(name);

    // Map, set and phase on one line: Santos · Line · Loadout.
    const map = el('td', 'map-set');
    map.append(document.createTextNode(s.map || '—'));
    const sub = [s.mode, phases[s.phase] || s.phase].filter(Boolean).join(' · ');
    if (sub) map.append(el('span', 'muted', ' · ' + sub));
    tr.append(map);

    const players = el('td', 'players');
    const count = el('span', s.players > 0 ? 'count live' : 'count', s.players + ' / ' + (s.maxPlayers || '?'));
    players.append(count);
    tr.append(players);

    const rules = el('td');
    const label = el('span', '', s.rulesetLabel || '—');
    rules.append(label);
    if (s.official) rules.append(el('span', 'tag tag-ok', '✓ official'));
    else if (s.modified) {
      const tag = el('span', 'tag tag-warn', 'modified');
      if (s.changed.length) tag.title = 'Changed: ' + s.changed.join(', ');
      rules.append(tag);
    }
    tr.append(rules);

    const address = el('td', 'address');
    address.append(el('code', '', s.endpoint), copyButton(s.endpoint));
    // The invite page (join/): it opens the game, and says what to do when
    // nothing opens. A browser drops a navalpromod:// link in silence when
    // Promod isn't installed, so the button doesn't use one itself.
    const invite = window.PromodLink && window.PromodLink.invite(s.endpoint, 'join/');
    if (invite) {
      const join = el('a', 'copy join-link', 'Join');
      join.href = invite;
      join.target = '_blank';
      join.rel = 'noopener';
      join.title = 'Open Naval Action Promod on this server (it asks before joining)';
      address.append(join);
    }
    tr.append(address);
    return tr;
  }

  // The Map and Set lists offer what the listed servers are playing; a choice
  // stays offered while it is picked, even if no server plays it any more.
  function fillFilter(id, values) {
    const box = $(id);
    const picked = box.value;
    const names = Array.from(new Set(values.filter(Boolean).concat(picked ? [picked] : [])))
      .sort((x, y) => x.localeCompare(y));
    box.replaceChildren(el('option', '', 'All'), ...names.map((n) => el('option', '', n)));
    box.options[0].value = '';
    box.value = picked;
  }

  function render() {
    reference = versions ? releaseVersion || versions.fromServers(servers) : null;
    fillFilter('filter-map', servers.map((s) => s.map));
    fillFilter('filter-set', servers.map((s) => s.mode));
    const filtered = $('filter-map').value || $('filter-set').value || $('hide-empty').checked;
    $('filter-clear').hidden = !filtered;
    const rows = $('server-rows');
    const shown = visible();
    rows.replaceChildren(...shown.map(row));
    $('server-table').hidden = shown.length === 0;
    const captains = servers.reduce((sum, s) => sum + s.players, 0);
    const time = lastUpdate ? lastUpdate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    const summary = servers.length === 1 ? '1 server' : servers.length + ' servers';
    const summaryBox = $('server-summary');
    if (summaryBox) summaryBox.textContent = (demo ? 'Sample data, not live. ' : '') + summary + ', ' + captains +
      (captains === 1 ? ' captain' : ' captains') + ' online' + (time ? ' · updated ' + time : '');
    if (servers.length && !shown.length) notice(filtered ? 'No server matches these filters.' : 'No server has captains on it right now.');
    else if (!servers.length) notice('No server is listed right now. Hosts appear here a few seconds after they start.');
    else notice(null);
  }

  function notice(text, extra) {
    const box = $('server-notice');
    if (!text) { box.hidden = true; return; }
    box.replaceChildren(el('p', '', text));
    if (extra) box.append(el('p', 'small muted', extra));
    box.hidden = false;
  }

  function mixedContent() {
    return !snapshot && location.protocol === 'https:' && masters.every((m) => m.startsWith('http:'));
  }

  async function loadServers() {
    if (loading) return;
    loading = true;
    try {
      const body = demo ? sample() : await fromMasters('/v1/servers');
      if (!body || body.ok !== true || !Array.isArray(body.servers)) throw new Error('unexpected answer');
      servers = body.servers.map(clean).filter(Boolean)
        .sort((a, b) => (b.official - a.official) || (b.players - a.players) || a.name.localeCompare(b.name));
      // A snapshot says when the master made it; a live answer is from now.
      const made = snapshot && Number.isFinite(body.updated) ? new Date(body.updated * 1000) : new Date();
      lastUpdate = made;
      render();
      const age = Date.now() - made.getTime();
      if (age > staleMs) {
        notice('This list is ' + Math.round(age / 60000) + ' minutes old: the master server has not sent a newer one.',
          'Servers may have changed since. The game\'s own browser asks the master directly.');
      }
    } catch (error) {
      servers = [];
      $('server-table').hidden = true;
      if ($('server-summary')) $('server-summary').textContent = 'The server list is unavailable right now.';
      notice(snapshot ? "The server list isn't available right now." : "Can't reach the master server, so the list can't be shown.",
        mixedContent()
          ? 'This page is served over https and the master only answers over http, which browsers block. ' +
            'Servers are still there: join them in the game\'s browser, by address or from your Favourites.'
          : 'Servers are still there: join them in the game\'s browser, by address or from your Favourites. ' +
            'This page tries again every ' + Math.round(refreshMs / 1000) + ' seconds.');
    } finally {
      loading = false;
    }
  }

  // --- Latest release ----------------------------------------------------

  async function loadRelease() {
    const box = $('release');
    let manifest;
    try {
      const body = demo ? sampleRelease() : await fromMasters('/v1/release');
      manifest = JSON.parse(body.manifest);
    } catch (_) {
      return;  // no release published, or no master: the steps below still apply
    }
    if (!manifest || typeof manifest !== 'object') return;
    if (versions) {
      releaseVersion = versions.fromRelease(manifest);
      if (releaseVersion && servers.length) render();   // a failed list keeps its notice
    }
    const head = el('div', 'release-head');
    head.append(el('strong', '', 'Latest release ' + str(manifest.version, 16)));
    const date = Date.parse(manifest.published);
    if (Number.isFinite(date)) head.append(el('span', 'muted', ' · ' + new Date(date).toLocaleDateString()));
    box.append(head);
    // One button per installer, named by its system, with size and checksum under it.
    const systems = [[/win/i, 'Windows'], [/linux/i, 'Linux'], [/mac|osx|darwin/i, 'macOS']];
    const files = manifest.files && typeof manifest.files === 'object' ? manifest.files : {};
    // Each file's address on GitHub, from the signed note (never from what
    // the master adds beside it): absent when the release names none.
    const signed = manifest.downloads && typeof manifest.downloads === 'object' && !Array.isArray(manifest.downloads)
      ? manifest.downloads : {};
    const list = el('div', 'downloads');
    // Windows first, then Linux, then anything else.
    const rank = (name) => { const i = systems.findIndex(([re]) => re.test(name.slice(15))); return i < 0 ? systems.length : i; };
    Object.keys(files).filter((name) => /^promod-install-[A-Za-z0-9._-]+$/.test(name))
      .sort((x, y) => rank(x) - rank(y) || x.localeCompare(y)).forEach((name) => {
      const system = (systems.find(([re]) => re.test(name.slice(15))) || [null, name])[1];
      const card = el('div', system === 'Windows' ? 'download download-main' : 'download');
      const label = 'Download for ' + system;
      let button;
      const info = files[name] || {};
      // The signed GitHub address when it is under settings.downloads; else,
      // reading a master directly, that master's own copy; from a snapshot,
      // no link.
      const away = typeof signed[name] === 'string' ? signed[name] : '';
      const github = downloadsFrom && away.startsWith(downloadsFrom) && !/\s/.test(away) ? away : '';
      const href = github || (!snapshot && activeMaster && !demo ? activeMaster + '/v1/download/' + encodeURIComponent(name) : '');
      if (href && !demo) {
        button = el('a', 'button download-button', label);
        button.href = href;
        button.rel = 'noreferrer';
      } else {
        button = el('span', 'button download-button', label);
        button.title = demo ? 'Sample data: no download in the preview' : 'No download address yet';
      }
      button.classList.add('download-' + system.toLowerCase().replace(/[^a-z]/g, ''));
      // Windows gets a down arrow, Linux a penguin; the others have no icon.
      const mark = { Windows: '\u2B07', Linux: '\u{1F427}' }[system];
      if (mark) {
        const icon = el('span', 'download-icon', mark);
        icon.setAttribute('aria-hidden', 'true');
        button.prepend(icon);
      }
      card.append(button);
      // Size and checksum on one line. The checksum shows its first and last
      // characters; the middle stays in the page (copying takes it whole) and
      // the tip shows it all.
      const meta = el('div', 'small muted download-meta');
      meta.append(el('span', 'file-name', name));
      if (Number.isFinite(info.size)) meta.append(el('span', 'file-size', (info.size / 1e6).toFixed(1) + ' MB'));
      if (typeof info.sha256 === 'string' && /^[0-9a-f]{64}$/.test(info.sha256)) {
        const hash = el('span', 'hash');
        hash.title = 'SHA-256 ' + info.sha256;
        hash.append(el('span', 'hash-label', 'SHA-256 '), el('span', 'hash-head', info.sha256.slice(0, 6)),
          el('span', 'hash-mid', info.sha256.slice(6, -6)), el('span', 'hash-tail', info.sha256.slice(-6)));
        meta.append(hash);
      }
      card.append(meta);
      list.append(card);
    });
    if (list.children.length) box.append(list);
    // The notes live in Details (Release Notes); the Overview links there.
    const link = el('a', 'release-notes-link', 'Release notes');
    link.href = '#details/release';
    box.append(link);
    const notesBody = $('release-notes-body');
    if (notesBody) {
      notesBody.textContent = '';
      const title = el('p', '', '');
      title.append(el('strong', '', 'Release ' + str(manifest.version, 16)));
      if (Number.isFinite(date)) title.append(el('span', 'muted', ' · ' + new Date(date).toLocaleDateString()));
      notesBody.append(title);
      const notes = el('ul');
      (Array.isArray(manifest.notes) ? manifest.notes : []).slice(0, 50).forEach((n) => {
        if (typeof n === 'string') notes.append(el('li', '', n.slice(0, 500)));
      });
      notesBody.append(notes.children.length ? notes : el('p', 'muted', 'No notes for this release.'));
    }
    // The page's own copy of these notes; the older ones stay under them.
    document.querySelectorAll('#release-notes-list section').forEach((s) => { s.hidden = s.dataset.version === manifest.version; });
    box.hidden = false;
    const none = $('release-none');
    if (none) none.hidden = true;
  }

  // --- This week's peak (/v1/stats: totals only) ------------------------

  async function loadPeak() {
    if (!$('server-peak')) return;
    let body;
    try {
      body = demo ? { ok: true, peak: { servers: 4, players: 27 } } : await fromMasters('/v1/stats?days=7');
    } catch (_) {
      return;  // an older master has no stats: the line stays hidden
    }
    const peak = body && body.peak;
    if (!peak || !Number.isFinite(peak.players) || !Number.isFinite(peak.servers) || peak.players < 1) return;
    const box = $('server-peak');
    box.textContent = 'Busiest moment this week: ' + int(peak.players) + (peak.players === 1 ? ' captain' : ' captains') +
      ' on ' + int(peak.servers) + (peak.servers === 1 ? ' server.' : ' servers.');
    box.hidden = false;
  }

  // --- Demo data (?demo): clearly made up, for previews ---------------

  function sample() {
    // Made-up servers on documentation addresses (RFC 5737), labelled as sample data.
    const base = { protocol: 3, port: 27960, password: false, verifiedSteam: false, version: '0.1.0', official: true,
                   motd: '', ruleset: { id: 'public', label: 'Public', modified: false, changed: [] } };
    const match = { id: 'match', label: 'Match 5v5', modified: false, changed: [] };
    const list = [
      ['203.0.113.10', 'Broadside Club', 'BR', 'South America', 10, 16, 'Guanabara Bay', 'Frigates', 'active', match],
      ['198.51.100.7', 'Open Waters', 'BR', 'South America', 3, 16, 'Recife', 'Line', 'picks'],
      ['203.0.113.21', 'Weather Gauge', 'PT', 'EU', 8, 16, 'Santos', 'Line', 'loadout'],
      ['192.0.2.44', 'Long clock', 'US', 'NA East', 0, 12, 'Santos', 'Line', 'waiting', null, { password: true, port: 27961,
        official: false, ruleset: { id: 'public', label: 'Public', modified: true, changed: ['format.roundMinutes'] } }],
      ['198.51.100.23', 'Frigate League', 'DE', 'EU', 10, 10, 'Santa Catarina', 'Frigates', 'active', match],
      ['203.0.113.88', 'Powder Monkeys', 'GB', 'EU', 6, 16, 'São Luís', 'Coastal', 'bans'],
      ['192.0.2.12', 'Rookie Harbour', 'PL', 'EU', 2, 16, 'Santa Catarina', 'Coastal', 'waiting', null, { protocol: 2, version: '0.0.9' }],
      ['198.51.100.61', 'Line of Battle', 'FR', 'EU', 9, 16, 'Baía de Todos os Santos', 'Line', 'active'],
      ['203.0.113.140', 'Quiet Anchorage', 'ES', 'EU', 0, 16, 'Baía de Todos os Santos', 'Coastal', 'waiting'],
      ['192.0.2.77', 'Raking Fire', 'US', 'NA South', 4, 16, 'Recife', 'Frigates', 'draft'],
      ['198.51.100.90', 'Full Sail', 'CA', 'NA East', 1, 16, 'Santos', 'Coastal', 'waiting', null, { verifiedSteam: true }],
      ['203.0.113.201', 'Night Watch', 'AU', 'Oceania', 5, 16, 'Guanabara Bay', 'Frigates', 'loading'],
      ['192.0.2.150', 'Spare Rigging', 'NL', 'EU', 0, 16, 'Santa Catarina', 'Line', 'waiting'],
      ['198.51.100.130', 'Grapeshot', 'SE', 'EU North', 7, 16, 'São Luís', 'Coastal', 'done'],
      ['203.0.113.55', 'Home lab', '', '', 0, 4, 'Recife', 'Frigates', 'waiting', null, { official: false,
        ruleset: { id: 'custom', label: 'Practice', modified: true, changed: ['format.hiddenBans', 'format.roundMinutes'] } }],
    ];
    return { ok: true, servers: list.map(([address, name, country, region, players, maxPlayers, map, modeLabel, phase, ruleset, extra]) =>
      ({ ...base, address, name, country, region, players, maxPlayers, map, modeLabel, phase,
         ...(ruleset ? { ruleset } : {}), ...(extra || {}) })) };
  }

  function sampleRelease() {
    return { ok: true, manifest: JSON.stringify({
      format: 1, version: '0.1.0', published: '2026-12-15T12:00:00Z', notes: ['Sample release notes for the preview.'],
      files: { 'promod-install-win-x64.exe': { sha256: '0'.repeat(64), size: 46000000 },
               'promod-install-linux-x64': { sha256: '0'.repeat(64), size: 41000000 } },
    }) };
  }

  // --- Start ---------------------------------------------------------------

  // The Source Code tab (and footer link) only once the code is public: source in config.js.
  if (typeof settings.source === 'string' && /^https:\/\/[^\s]+$/.test(settings.source)) {
    const link = el('a', '', 'Source code');
    link.href = settings.source;
    if ($('source-link')) $('source-link').append(link);
    $('source-tab').href = settings.source;
    $('source-tab').hidden = false;
  }
  document.querySelectorAll('#server-table th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => sortBy(th.dataset.sort));
    th.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); sortBy(th.dataset.sort); }
    });
  });
  $('hide-empty').addEventListener('change', render);
  $('filter-map').addEventListener('change', render);
  $('filter-set').addEventListener('change', render);
  $('filter-clear').addEventListener('click', () => {
    $('filter-map').value = '';
    $('filter-set').value = '';
    $('hide-empty').checked = false;
    render();
  });
  // The demo plays over the page in YouTube's privacy-enhanced player (no cookies until it plays); without
  // <dialog> its link just opens YouTube. The player is made on open and removed on close, so nothing of
  // YouTube loads for a visitor who never opens it, and closing stops the sound.
  const dialog = $('demo-dialog'), frame = $('demo-frame');
  if (dialog && frame && typeof dialog.showModal === 'function') {
    $('demo-open').addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;   // a new tab, as asked
      event.preventDefault();
      const player = document.createElement('iframe');
      player.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(dialog.dataset.youtube)}?autoplay=1&rel=0&playsinline=1`;
      player.title = 'Naval Promod demo';
      player.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
      player.allowFullscreen = true;
      // The page sends no referrer, but YouTube's player refuses to start without one: only our address.
      player.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.replaceChildren(player);
      dialog.showModal();
    });
    $('demo-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => frame.replaceChildren());
  }
  loadServers().then(loadRelease).then(loadPeak);
  setInterval(() => { if (!document.hidden) loadServers(); }, refreshMs);
  // The dates of the release notes, as the visitor's system writes them.
  document.querySelectorAll('#release-notes-list time').forEach((when) => {
    when.textContent = new Date(when.dateTime).toLocaleDateString();
  });
})();
