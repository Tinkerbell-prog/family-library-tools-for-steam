// Adds a "Family Library" button to Steam web pages. Clicking it opens the library page.
(function () {
  if (document.getElementById('ffc-open-btn')) return;
  const btn = document.createElement('button');
  btn.id = 'ffc-open-btn';
  btn.type = 'button';
  btn.title = 'Family Library Tools (unofficial)';
  const img = document.createElement('img');
  img.src = chrome.runtime.getURL('icons/icon32.png');
  img.alt = '';
  btn.append(img, document.createTextNode('Family Library'));
  btn.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openLibrary' }));
  document.body.appendChild(btn);
})();

// On Steam store pages, add copy counts to Steam's own family markers. Only ever adds to
// Steam's markup, and adds nothing if anything goes wrong.
// - The "A member of your Steam Family already owns this game" banner on a game page gets the
//   game's copy count and owners.
// - The "In Steam Family Library" tag on a purchase box holding several items (a collection or
//   bundle) gets the range of copies, with each item listed in a tooltip.
(function () {
  if (location.hostname !== 'store.steampowered.com') return;
  const BANNER = '#game_area_purchase .game_purchase_area_owned_by_family .family_info p';
  const TAG = '.game_area_purchase_game .package_in_library_flag.in_family_library';
  const OURS = 'Added by Family Library Tools (unofficial)';
  const WAIT_MS = 10000;

  // Call cb once the selector matches, watching briefly in case Steam renders it late.
  function whenFound(selector, cb) {
    if (document.querySelector(selector)) { cb(); return; }
    const obs = new MutationObserver(() => {
      if (document.querySelector(selector)) { obs.disconnect(); clearTimeout(timer); cb(); }
    });
    const timer = setTimeout(() => obs.disconnect(), WAIT_MS);
    obs.observe(document.documentElement, { childList: true, subtree: true });
  }

  function ask(msg) {
    try { return chrome.runtime.sendMessage(msg).catch(() => null); }
    catch (_) { return Promise.resolve(null); }  // extension reloaded: add nothing
  }

  // A store-style tooltip, like the ones Steam shows on its own pages. Lines are kept.
  function addTooltip(el, text) {
    let tip = null;
    el.addEventListener('mouseenter', (e) => {
      tip = document.createElement('div');
      tip.className = 'ffc-store-tip';
      tip.textContent = text;
      document.body.append(tip);
      const r = el.getBoundingClientRect();
      const left = Math.max(8, Math.min(e.clientX - 12, innerWidth - tip.offsetWidth - 8));
      const top = r.bottom + 6 + tip.offsetHeight <= innerHeight ? r.bottom + 6 : r.top - tip.offsetHeight - 6;
      tip.style.left = `${left + scrollX}px`;
      tip.style.top = `${top + scrollY}px`;
    });
    el.addEventListener('mouseleave', () => { tip?.remove(); tip = null; });
  }

  function ourText(text) {
    const span = document.createElement('span');
    span.className = 'ffc-family';
    const img = document.createElement('img');
    img.src = chrome.runtime.getURL('icons/icon32.png');
    img.alt = '';
    span.append(' · ', img, text);
    return span;
  }

  // Game page banner.
  const appid = location.pathname.match(/^\/app\/(\d+)/)?.[1];
  if (appid) {
    whenFound(BANNER, async () => {
      const p = document.querySelector(BANNER);
      const status = await ask({ type: 'familyStatus', appid });
      if (!status?.text || !p || p.querySelector('.ffc-family')) return;
      const span = ourText(status.text);
      addTooltip(span, OURS);
      p.append(span);
    });
  }

  // The items a purchase box lists, from its capsules and "Includes N items" links, in order.
  // Names come from the capsule images first: Steam shortens the link list until "Show more"
  // is clicked, cutting names off mid-word.
  function boxItems(box) {
    const items = new Map();
    const add = (id, name, full) => {
      if (!/^\d+$/.test(id || '')) return;
      const prev = items.get(id);
      if (!prev) items.set(id, { appid: id, name: name || '', full });
      else if (name && (!prev.name || (full && !prev.full))) Object.assign(prev, { name, full });
    };
    for (const el of box.querySelectorAll('.package_contents_capsule[data-ds-appid], .package_contents a[href*="/app/"]')) {
      const fromLink = el.getAttribute('href')?.match(/\/app\/(\d+)/)?.[1];
      if (fromLink) { add(fromLink, el.textContent.trim(), false); continue; }
      const ids = String(el.dataset.dsAppid).split(',');
      const alt = el.querySelector('img')?.alt?.trim();
      for (const id of ids) add(id.trim(), ids.length === 1 ? alt : '', true);
    }
    return [...items.values()].map(({ appid, name }) => ({ appid, name }));
  }

  // Purchase box tags. A box with a single item is the page's own game, which the banner covers.
  whenFound(TAG, () => {
    for (const flag of document.querySelectorAll(TAG)) {
      const box = flag.closest('.game_area_purchase_game');
      const items = box ? boxItems(box) : [];
      if (items.length < 2 || flag.querySelector('.ffc-family')) continue;
      ask({ type: 'bundleStatus', items }).then((badge) => {
        if (!badge?.tag || flag.querySelector('.ffc-family')) return;
        const span = ourText(badge.tag);
        flag.append(span);
        addTooltip(flag, [...badge.lines, '', OURS].join('\n'));
      });
    }
  });
})();
