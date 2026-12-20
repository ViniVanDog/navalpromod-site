// Tabs: the address's #part picks the tab, and in Docs the page and section
// (#docs/players/game-rules/battle-sets). Links, Back and Forward all work
// through the address, so there is nothing else to keep in step. Without
// this script every tab shows, one under the other.
(function () {
  'use strict';
  document.documentElement.classList.add('js');
  // On a big screen the Overview grows to fill it: fitOverview (at the end)
  // raises this scale while everything still fits; the title, the cards' text
  // cap and the Overview's spacing follow it.
  let overviewScale = 1;
  let fitTitle = () => {};
  const tabs = ['overview', 'details', 'servers', 'docs'];
  // Old addresses that moved to another tab.
  const renamed = {
    credits: 'docs/credits', play: 'overview', installing: 'overview', 'installing/install': 'overview',
    'installing/advanced': 'details/install', rules: 'details', game: 'details', playing: 'details',
    'installing/rules': 'details', host: 'details/host', 'host/quick': 'details/host', 'host/advanced': 'details/host-advanced',
  };
  // Docs has a tab for each audience; a page belongs to the one its address starts with.
  const groups = ['players', 'hosts', 'devs'];
  const groupOf = (key) => { const g = key.split('/')[0]; return groups.includes(g) ? g : null; };
  const nav = document.querySelector('.doc-nav');
  const navBlocks = nav ? Array.from(nav.children).map((el) => {
    const list = el.tagName === 'UL' ? el : el.nextElementSibling;
    const first = list ? list.querySelector('a[href^="#docs/"]') : null;
    return { el, group: first ? groupOf(first.getAttribute('href').slice(6)) : null };
  }) : [];
  const articles = Array.from(document.querySelectorAll('article[data-doc]'));
  const tocs = Array.from(document.querySelectorAll('[data-toc-for]'));
  const view = document.getElementById('doc-view');
  let shownDoc = null;

  // Details has guides to switch between. Most are Docs articles, moved into
  // the tab while it's open so the docs script stays the only source; Quick
  // Start and Release Notes are written for the tab (marked data-guide).
  const modes = {
    details: { first: 'rules', list: ['rules', 'install', 'host', 'host-advanced', 'release'] },
  };
  const borrowed = [
    { tab: 'details', mode: 'rules', doc: 'players/game-rules', viewId: 'details-guide', tocId: 'details-toc' },
    { tab: 'details', mode: 'install', doc: 'players/installing-the-client', viewId: 'details-guide', tocId: 'details-toc' },
    { tab: 'details', mode: 'host-advanced', doc: 'hosts/hosting-a-server', viewId: 'details-guide', tocId: 'details-toc' },
  ].map((b) => {
    const article = articles.find((a) => a.dataset.doc === b.doc) || null;
    const slot = document.getElementById(b.viewId);
    if (!article || !slot) return null;
    const fallback = slot.querySelector('.guide-fallback');
    if (fallback) fallback.remove();
    // Its "On this page" list moves with it, into the tab's side panel.
    const toc = tocs.find((x) => x.dataset.tocFor === b.doc) || null;
    const tocSlot = document.getElementById(b.tocId);
    return { tab: b.tab, mode: b.mode, doc: b.doc, article, slot, home: article.parentNode, next: article.nextSibling,
      toc, tocSlot, tocHome: toc ? toc.parentNode : null, tocNext: toc ? toc.nextSibling : null };
  }).filter(Boolean);

  // An old Docs address of a moved article opens it in its tab.
  function guideFor(rest) {
    return borrowed.find((b) => rest === b.doc || rest.startsWith(b.doc + '/')) || null;
  }

  // Links to a shown guide's own sections, and the "On this page" lists,
  // scroll within the tab instead of changing it.
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#docs/"], a[href^="#hq-"], a[href^="#pp-"]');
    if (!link) return;
    const id = link.getAttribute('href').slice(1);
    const target = document.getElementById(id);
    if (!target) return;
    const tab = target.closest('.tab');
    if (!tab || !tab.classList.contains('active') || tab.id === 'docs' || target.closest('[hidden]')) return;
    event.preventDefault();
    target.scrollIntoView({ block: 'start' });
  });

  function placeGuides(tab) {
    borrowed.forEach((b) => {
      if (b.tab === tab) {
        if (b.article.parentNode !== b.slot) b.slot.appendChild(b.article);
        if (b.toc && b.tocSlot && b.toc.parentNode !== b.tocSlot) b.tocSlot.appendChild(b.toc);
      } else {
        if (b.article.parentNode !== b.home) b.home.insertBefore(b.article, b.next);
        if (b.toc && b.toc.parentNode !== b.tocHome) b.tocHome.insertBefore(b.toc, b.tocNext);
      }
    });
  }

  function showMode(tab, mode, section) {
    const m = modes[tab];
    if (!m) return;
    if (!m.list.includes(mode)) mode = m.first;
    borrowed.forEach((b) => {
      if (b.tab !== tab) return;
      b.article.hidden = b.mode !== mode;
      if (b.toc) b.toc.hidden = b.mode !== mode;
    });
    document.querySelectorAll('[data-guide^="' + tab + ':"]').forEach((el) => {
      el.hidden = el.dataset.guide !== tab + ':' + mode;
    });
    document.querySelectorAll('.guide-modes[data-tab="' + tab + '"] a').forEach((a) => {
      a.setAttribute('aria-selected', String(a.dataset.mode === mode));
    });
    const panel = document.getElementById(tab);
    if (panel) panel.dataset.mode = mode;
    const view = panel ? panel.querySelector('.doc-view') : null;
    const target = section ? document.getElementById(section) : null;
    if (target && panel.contains(target)) target.scrollIntoView({ block: 'start' });
    else if (view) view.scrollTop = 0;
  }

  function showTab(name) {
    tabs.forEach((tab) => {
      const panel = document.getElementById(tab);
      const link = document.getElementById('tab-' + tab);
      if (panel) panel.classList.toggle('active', tab === name);
      if (link) {
        link.setAttribute('aria-selected', String(tab === name));
        link.tabIndex = tab === name ? 0 : -1;
      }
    });
  }

  function showDoc(rest) {
    // A bare audience opens its first page, in the order the docs list has them.
    if (groups.includes(rest)) {
      const first = nav ? nav.querySelector('a[href^="#docs/' + rest + '/"]') : null;
      if (first) rest = first.getAttribute('href').slice(6);
    }
    // The longest page key the address starts with; the remainder is the section.
    let doc = null;
    articles.forEach((a) => {
      const key = a.dataset.doc;
      if ((rest === key || rest.startsWith(key + '/')) && (!doc || key.length > doc.dataset.doc.length)) doc = a;
    });
    if (!doc) doc = articles.find((a) => a.dataset.doc === 'index') || null;
    if (!doc) return;
    const key = doc.dataset.doc;
    articles.forEach((a) => { a.hidden = a !== doc; });
    tocs.forEach((t) => { t.hidden = t.dataset.tocFor !== key; });
    const group = groupOf(key);
    document.querySelectorAll('.doc-groups a').forEach((a) => {
      a.setAttribute('aria-selected', String(a.dataset.group === group));
    });
    navBlocks.forEach((b) => { b.el.hidden = group !== null && b.group !== group; });
    document.querySelectorAll('.doc-nav a').forEach((a) => {
      if (a.getAttribute('href') === '#docs/' + key) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    const section = rest.length > key.length ? document.getElementById('docs/' + rest) : null;
    if (section) section.scrollIntoView({ block: 'start' });
    else if (view && shownDoc !== key) view.scrollTop = 0;
    shownDoc = key;
  }

  function route() {
    let hash = '';
    try { hash = decodeURIComponent(location.hash.slice(1)); } catch (_) { hash = ''; }
    if (renamed[hash] && renamed[hash].startsWith('docs/')) hash = renamed[hash];
    const moved = hash.startsWith('docs/') ? guideFor(hash.slice(5)) : null;
    if (moved) {
      placeGuides(moved.tab);
      showTab(moved.tab);
      showMode(moved.tab, moved.mode, hash.length > moved.doc.length + 5 ? hash : null);
    } else if (hash === 'docs' || hash.startsWith('docs/')) {
      placeGuides(null);
      showTab('docs');
      showDoc(hash === 'docs' ? 'players' : hash.slice(5));
    } else {
      const wanted = renamed[hash] || hash;
      const [first, mode] = wanted.split('/');
      const tab = tabs.includes(first) ? first : 'overview';
      placeGuides(tab);
      showTab(tab);
      showMode(tab, mode || '');
    }
    // The page never scrolls; undo the jump a browser makes to a #target.
    window.scrollTo(0, 0);
    const area = document.querySelector('.tab-area');
    if (area && !hash.startsWith('docs/')) area.scrollTop = 0;
  }

  // Arrow keys move between tabs, as in any tab bar.
  const bar = document.querySelector('.tabs');
  if (bar) {
    bar.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const links = Array.from(bar.querySelectorAll('[role="tab"]'));
      const at = links.indexOf(document.activeElement);
      if (at < 0) return;
      const next = links[(at + (event.key === 'ArrowRight' ? 1 : links.length - 1)) % links.length];
      next.focus();
      next.click();
      event.preventDefault();
    });
  }

  // The Overview title is sized to fill its panel's width exactly, whatever
  // the font: measured at a known size, then scaled. It runs again whenever
  // the panel changes width, including when the Overview tab opens.
  const title = document.querySelector('.pitch-title');
  if (title && title.parentElement) {
    const box = title.parentElement;
    const fit = () => {
      const room = box.clientWidth;
      if (!room) return;
      title.style.fontSize = '100px';
      const natural = title.getBoundingClientRect().width;
      // Fill the width, but no taller than about an eighth of the window
      // (more on a big screen, as the Overview's scale grows).
      if (natural) title.style.fontSize = Math.floor(Math.min((100 * room * 0.6) / natural, window.innerHeight * 0.08 * overviewScale)) + 'px';
    };
    fitTitle = fit;
    if ('ResizeObserver' in window) new ResizeObserver(fit).observe(box);
    window.addEventListener('resize', fit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
    fit();
  }

  // The pitch text stays on one line, its size lowered until it fits the panel.
  const pitchText = document.querySelector('.pitch-text');
  if (pitchText) {
    const fitText = () => {
      const room = pitchText.clientWidth;
      if (!room || window.matchMedia('(max-width: 900px)').matches) { pitchText.style.fontSize = ''; return; }
      pitchText.classList.remove('wrap');
      pitchText.style.fontSize = '16px';
      const widest = Math.max(...Array.from(pitchText.querySelectorAll('.pitch-line')).map((l) => l.getBoundingClientRect().width));
      const size = widest > 0 ? Math.floor((16 * room * 0.98) / widest * 10) / 10 : 16;
      // Too narrow for one readable line: let it wrap instead.
      pitchText.classList.toggle('wrap', size < 11);
      pitchText.style.fontSize = Math.max(11, Math.min(17, size)) + 'px';
    };
    if ('ResizeObserver' in window) new ResizeObserver(fitText).observe(pitchText);
    window.addEventListener('resize', fitText);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitText);
    fitText();
  }

  // The Overview cards: every line of a card stays on one line, the card's
  // text sized so its longest line fits the card.
  const cardBodies = Array.from(document.querySelectorAll('.pitch-cards .card-body'));
  const fitCards = () => {
    const narrow = window.matchMedia('(max-width: 900px)').matches;
    cardBodies.forEach((body) => {
      body.classList.toggle('one-line', !narrow);
      body.style.fontSize = '';
      if (narrow) return;
      const card = body.parentElement;
      const pad = parseFloat(getComputedStyle(card).paddingLeft || 0) + parseFloat(getComputedStyle(card).paddingRight || 0)
        + parseFloat(getComputedStyle(card).borderLeftWidth || 0) + parseFloat(getComputedStyle(card).borderRightWidth || 0);
      const room = card.parentElement.clientWidth - pad;
      body.style.fontSize = '16px';
      const wide = body.scrollWidth;
      if (room > 0 && wide > 0) body.style.fontSize = Math.max(10, Math.min(16 * overviewScale, Math.floor((16 * room * 0.98) / wide * 10) / 10)) + 'px';
    });
  };
  if (cardBodies.length) {
    if ('ResizeObserver' in window) cardBodies.forEach((b) => new ResizeObserver(fitCards).observe(b.parentElement.parentElement));
    window.addEventListener('resize', fitCards);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitCards);
    fitCards();
  }

  // The Overview fills a big screen: its title, card text (within the width)
  // and spacing grow in steps of 5% for as long as the whole tab still fits
  // the window, up to twice the size. Narrow screens keep the normal size.
  const overview = document.getElementById('overview');
  const setScale = (s) => {
    overviewScale = s;
    if (overview) overview.style.setProperty('--ov-scale', String(s));
    fitTitle();
    fitCards();
  };
  const fitOverview = () => {
    if (!overview || !overview.classList.contains('active')) return;
    setScale(1);
    if (window.matchMedia('(max-width: 900px)').matches) return;
    const fits = () => overview.scrollHeight <= overview.clientHeight + 1;
    let s = 1;
    while (s < 2 && fits()) {
      const next = Math.round((s + 0.05) * 100) / 100;
      setScale(next);
      if (!fits()) { setScale(s); break; }
      s = next;
    }
  };
  let fitQueued = false;
  const queueFit = () => {
    if (fitQueued) return;
    fitQueued = true;
    requestAnimationFrame(() => { fitQueued = false; fitOverview(); });
  };
  window.addEventListener('resize', queueFit);
  window.addEventListener('hashchange', queueFit);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(queueFit);
  // The installers arrive later from the master; their row changes the height.
  const plug = document.getElementById('release');
  if (plug && 'MutationObserver' in window) new MutationObserver(queueFit).observe(plug, { attributes: true, childList: true });

  window.addEventListener('hashchange', route);
  route();
  queueFit();
})();
