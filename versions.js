// Which servers run another Promod version or game build than the one
// players should have. The game greys such a server out and refuses the
// join (its protocol, or the game build its data comes from, differs from
// the player's copy); the list says so too. The reference is the latest
// release when the page has one (release.json: protocol and gameBuild),
// else what most of the listed servers run (official ones first). With no
// clear reference, nothing is marked.
(function () {
  'use strict';
  const build = (value) => (typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) ? value : '');
  const protocol = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

  // { protocol, gameBuild } from a release manifest, or null.
  function fromRelease(manifest) {
    if (!manifest || typeof manifest !== 'object') return null;
    const ref = { protocol: protocol(manifest.protocol), gameBuild: build(manifest.gameBuild) };
    return ref.protocol || ref.gameBuild ? ref : null;
  }

  // What most servers run: among the official ones when there are any.
  function fromServers(servers) {
    const official = servers.filter((s) => s.official);
    const pool = (official.length ? official : servers).filter((s) => s.protocol);
    const counts = new Map();
    pool.forEach((s) => {
      const key = s.protocol + ' ' + s.gameBuild;
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    const ranked = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    // A tie, or a single server, says nothing about the others.
    if (!ranked.length || ranked[0][1] < 2 || (ranked.length > 1 && ranked[1][1] === ranked[0][1])) return null;
    const [p, g] = ranked[0][0].split(' ');
    return { protocol: Number(p), gameBuild: g || '' };
  }

  // 'promod', 'game' or '' for a server against the reference.
  function mismatch(server, ref) {
    if (!ref) return '';
    if (ref.protocol && server.protocol && server.protocol !== ref.protocol) return 'promod';
    if (ref.gameBuild && server.gameBuild && server.gameBuild !== ref.gameBuild) return 'game';
    return '';
  }

  window.PromodVersions = { build, protocol, fromRelease, fromServers, mismatch };
})();
