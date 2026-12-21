// navalpromod:// server links, as the game reads them (src/client/loader/
// JoinLink.cs): a host (letters, digits, dots and hyphens, an IPv4 address,
// or an IPv6 address in brackets) and a port, nothing else. The site only
// makes links to addresses that pass this check; the game checks them again
// and asks the player before joining. A link never carries a password.
(function () {
  'use strict';
  const DEFAULT_PORT = 27960;
  const SCHEME = 'navalpromod://';

  function dottedIPv4(host) {
    const parts = host.split('.');
    return parts.length === 4 && parts.every((p) => /^(0|[1-9][0-9]{0,2})$/.test(p) && Number(p) <= 255);
  }

  function hostName(host) {
    if (!host || host.length > 253) return false;
    const labels = host.split('.');
    if (!labels.every((l) => /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(l))) return false;
    return /[^0-9.]/.test(host) || dottedIPv4(host);
  }

  // "host", "host:port" or "[IPv6]:port" -> "host:port", or null.
  function address(text) {
    if (typeof text !== 'string' || !text || text.length > 300 || /[^A-Za-z0-9.:\[\]-]/.test(text)) return null;
    let host, port = String(DEFAULT_PORT), v6 = false;
    if (text[0] === '[') {
      const close = text.indexOf(']');
      if (close < 2) return null;
      host = text.slice(1, close);
      const after = text.slice(close + 1);
      if (after) {
        if (after[0] !== ':') return null;
        port = after.slice(1);
      }
      if (!host.includes(':') || /[\[\]]/.test(host)) return null;
      try { host = new URL('http://[' + host + ']/').hostname.slice(1, -1); } catch (_) { return null; }
      v6 = true;
    } else {
      if (/[\[\]]/.test(text)) return null;
      const parts = text.split(':');
      if (parts.length > 2) return null;
      host = parts[0];
      if (parts.length === 2) port = parts[1];
      if (!hostName(host)) return null;
      host = host.toLowerCase();
    }
    if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return null;
    return (v6 ? '[' + host + ']' : host) + ':' + Number(port);
  }

  // The address an invite page was opened for: #host:port, ?host:port or ?s=host:port.
  function fromLocation(loc) {
    const hash = (loc.hash || '').replace(/^#/, '');
    if (hash) return address(decodeURIComponentSafe(hash));
    const search = (loc.search || '').replace(/^\?/, '');
    if (!search) return null;
    const named = new URLSearchParams(search).get('s');
    return address(named !== null ? named : decodeURIComponentSafe(search));
  }

  function decodeURIComponentSafe(text) {
    try { return decodeURIComponent(text); } catch (_) { return null; }
  }

  window.PromodLink = {
    address,
    fromLocation,
    link: (given) => { const a = address(given); return a ? SCHEME + a : null; },
    invite: (given, base) => { const a = address(given); return a ? base + '#' + a : null; },
  };
})();
