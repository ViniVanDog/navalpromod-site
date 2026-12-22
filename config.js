// Site settings. Plain values only: this file is served as is.
//
// masters: the master servers to ask for the server list and the latest
//   release, in order; the first that answers is used. The game's own
//   default is Profile.DefaultMaster in src/client/loader/Profile.cs.
//   A page served over https (GitHub Pages) can only reach an https master:
//   browsers block http requests from an https page.
// snapshot: optional folder address (https, ending in /) of the JSON
//   files the master publishes (servers.json, release.json, stats.json): the
//   data branch of the data repository, read through
//   raw.githubusercontent.com (promod_master --publish). When set, masters
//   is unused, and visitors never reach the master.
// downloads: the address every installer link must start with (https,
//   ending in /): the project's GitHub releases. The links come from the
//   signed release note's "downloads" (sign_release.py --download-base); one
//   pointing anywhere else, or a note without them, gets no link from a
//   snapshot (reading a master directly, the button uses its /v1/download).
// refreshSeconds: how often the page reads the list again, in seconds
//   (the master publishes every 120 s; GitHub caches up to 5 minutes).
// source: a link to the source code, or '' for none (no Source Code tab):
//   set it once the code repository is public.
//
// For a local preview, ?master=http://127.0.0.1:27950 in the address
// overrides masters, and ?demo shows made-up servers, labelled as such.
window.PROMOD_SITE = {
  masters: ['https://master.navalpromod.org'],
  snapshot: 'https://raw.githubusercontent.com/ViniVanDog/navalpromod-data/data/',
  downloads: 'https://github.com/ViniVanDog/navalpromod-release/releases/download/',
  refreshSeconds: 120,
  source: 'https://github.com/ViniVanDog/navalpromod-release',
};
