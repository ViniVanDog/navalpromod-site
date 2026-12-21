// The invite page: the address from #host:port (or ?host:port), checked by
// joinlink.js, becomes a navalpromod:// link the page builds itself. The
// page tries it once on load (the browser asks first) and offers a button.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const address = window.PromodLink.fromLocation(window.location);
  if (!address) {
    $('join-bad').hidden = false;
    return;
  }
  const link = window.PromodLink.link(address);
  $('join-ok').hidden = false;
  $('join-address').textContent = address;
  $('join-direct').textContent = address;
  $('join-open').href = link;
  document.title = 'Join ' + address + ' · Naval Promod';
  $('join-copy').addEventListener('click', async () => {
    const button = $('join-copy');
    try { await navigator.clipboard.writeText(address); button.textContent = 'Copied'; }
    catch (_) { button.textContent = 'Select it'; }
    setTimeout(() => { button.textContent = 'Copy'; }, 1500);
  });
  // Once, a moment after the page shows; the button is there if it is blocked.
  setTimeout(() => { window.location.href = link; }, 300);
})();
