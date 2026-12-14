/* Family Library Tools for Steam: extension library page.
 * UI and browser-extension glue only. All Steam logic lives in ./core (shared with the
 * Millennium plugin); the build copies /core into the packaged extension. */
import {
  createFetchAdapter, parseLoginValue, createFamilyClient, createSizeService,
  ApiError, RateLimitedError, NotInFamilyError,
  filterApps, sortApps, copySummary, ownerCounts, pickRandomApp, toCsv, formatSize, sizePrefetchOrder,
} from './core/index.js';
import { SUPPORT_URL, SUPPORT_TEXT } from './config.js';
import { SIZE_CACHE_KEY, SIZE_CLEARED_KEY, PAGE_LOOKUP_KEY, loadSizeCache, saveSizeCache } from './size-store.js';
import { readCookieSession } from './cookie-session.js';
import { getSettings } from './settings.js';
import { readLibraryCache, writeLibraryCache } from './library-cache.js';

const STEAM_ORIGINS = [
  'https://store.steampowered.com/*',
  'https://steamcommunity.com/*',
  'https://api.steampowered.com/*',
];

const http = createFetchAdapter();
const family = createFamilyClient(http);
let sizes = createSizeService({ http });

const state = {
  lib: null,            // FamilyLibrary from core
  ownerSel: null,       // Set of selected steamids, or null for everyone
  sortKey: 'copies',
  sortDir: -1,
  pasted: null,         // Session from the manual fallback, memory only
  waitingForLogin: false, // on the sign-in or expired screen; continue when a new login cookie appears
  sizeJob: null,        // { cancel } while "Load sizes" runs
  picking: false,
};

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- size cache (chrome.storage)
let saveTimer = null;
function persistSizes(entries) {
  // Tell the background prefetch the page is looking sizes up, so it steps aside.
  try { chrome.storage.session.set({ [PAGE_LOOKUP_KEY]: Date.now() }); } catch (_) { /* ignore */ }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveSizeCache(entries), 500);
}

async function initSizes() {
  sizes = createSizeService({ http, initial: await loadSizeCache(), onChange: persistSizes });
}

// Show sizes the background prefetch finds while this page is open.
let mergeTimer = null;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[SIZE_CLEARED_KEY]) {
    // Cleared in Settings: start over with no sizes.
    sizes = createSizeService({ http, onChange: persistSizes });
  } else if (!changes[SIZE_CACHE_KEY] || !sizes.merge(changes[SIZE_CACHE_KEY].newValue || {})) {
    return;
  }
  clearTimeout(mergeTimer);
  mergeTimer = setTimeout(() => { if (state.lib && !$('view-library').hidden) render(); }, 2000);
});

// Background size lookups are set in the options page; this only restarts them.
function requestPrefetch() {
  chrome.runtime.sendMessage({ type: 'prefetchSizes' }).catch(() => { /* background asleep or reloading */ });
}

// ---------------------------------------------------------------- views
function show(view) {
  for (const v of ['view-library', 'view-status', 'view-paste']) $(v).hidden = v !== view;
}

function showStatus(message, { error = false, actions = [], tip = false } = {}) {
  show('view-status');
  $('status-tip').hidden = !tip;
  const msg = $('status-msg');
  msg.textContent = message;
  msg.className = error ? 'err' : '';
  const extra = $('status-extra');
  extra.replaceChildren();
  for (const a of actions) {
    const b = document.createElement(a.href ? 'a' : 'button');
    b.className = 'btn' + (a.primary ? ' primary' : '');
    b.textContent = a.label;
    if (a.href) { b.href = a.href; b.target = '_blank'; b.rel = 'noopener'; }
    else { b.type = 'button'; b.addEventListener('click', a.onClick); }
    extra.append(b);
  }
}

// ---------------------------------------------------------------- session (extension-specific)
async function hasPermissions() {
  try { return await chrome.permissions.contains({ origins: STEAM_ORIGINS }); }
  catch (_) { return true; }
}

async function readSession() {
  return state.pasted || readCookieSession();
}

// ---------------------------------------------------------------- filtering
function currentFilters() {
  return {
    mode: $('mode').value,
    n: parseInt($('n').value, 10) || 0,
    query: $('q').value,
    ownerIds: state.ownerSel,
  };
}
const shownApps = () => filterApps(state.lib.apps, currentFilters());

function setFilter(mode, n) {
  $('mode').value = mode;
  $('n').value = n;
  render();
}

// ---------------------------------------------------------------- owner menu
function renderOwnerMenu() {
  const { memberIds, members, apps } = state.lib;
  const counts = ownerCounts(apps);
  const list = $('owner-list');
  list.replaceChildren();
  const ids = memberIds.slice().sort((a, b) => (members[a] || a).localeCompare(members[b] || b));
  for (const id of ids) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = id;
    box.checked = !state.ownerSel || state.ownerSel.has(id);
    box.addEventListener('change', onOwnerToggle);
    const name = document.createElement('span');
    name.textContent = members[id] || id;
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = counts[id] || 0;
    label.append(box, name, n);
    list.append(label);
  }
}

function onOwnerToggle() {
  const checked = [...$('owner-list').querySelectorAll('input:checked')].map((b) => b.value);
  state.ownerSel = checked.length === state.lib.memberIds.length ? null : new Set(checked);
  render();
}

function setAllOwners(on) {
  state.ownerSel = on ? null : new Set();
  renderOwnerMenu();
  render();
}

function toggleOwnerMenu(open) {
  const menu = $('owner-menu');
  const willOpen = open ?? menu.hidden;
  menu.hidden = !willOpen;
  $('owners-btn').setAttribute('aria-expanded', String(willOpen));
}

// ---------------------------------------------------------------- render
function renderChips() {
  const s = copySummary(state.lib.apps);
  const chips = [
    { label: 'All games', value: s.all, mode: 'gte', n: 0 },
    { label: '1 copy', value: s.one, mode: 'eq', n: 1 },
    { label: '2 copies', value: s.two, mode: 'eq', n: 2 },
    { label: '3+ copies', value: s.threePlus, mode: 'gte', n: 3 },
  ];
  const wrap = $('chips');
  wrap.replaceChildren();
  for (const c of chips) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.dataset.mode = c.mode;
    b.dataset.n = c.n;
    const num = document.createElement('b');
    num.textContent = c.value;
    b.append(num, document.createTextNode(c.label));
    b.addEventListener('click', () => setFilter(c.mode, c.n));
    wrap.append(b);
  }
}

function capsule(appid, kind = 'capsule_184x69') {
  const img = document.createElement('img');
  img.loading = 'lazy';
  img.alt = '';
  img.src = `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appid}/${kind}.jpg`;
  img.addEventListener('error', () => { img.style.visibility = 'hidden'; }, { once: true });
  return img;
}

function render() {
  const f = currentFilters();
  const rows = sortApps(filterApps(state.lib.apps, f), {
    key: state.sortKey, dir: state.sortDir, sizeOf: sizes.known,
  });

  document.querySelectorAll('#chips .chip').forEach((c) =>
    c.classList.toggle('active', c.dataset.mode === f.mode && Number(c.dataset.n) === f.n));
  const labels = { name: 'Game', copies: 'Copies', size: 'Size' };
  document.querySelectorAll('th.sortable').forEach((th) => {
    const k = th.dataset.k;
    th.textContent = labels[k] + (k === state.sortKey ? (state.sortDir > 0 ? ' ▲' : ' ▼') : '');
  });

  const ob = $('owners-btn');
  ob.textContent = state.ownerSel ? `Owned by (${state.ownerSel.size} of ${state.lib.memberIds.length})` : 'Owned by';
  ob.classList.toggle('filtered', !!state.ownerSel);

  $('count').textContent = `${rows.length} of ${state.lib.apps.length} games`;
  $('empty').hidden = rows.length > 0;

  const frag = document.createDocumentFragment();
  for (const a of rows) {
    const tr = document.createElement('tr');

    const tdGame = document.createElement('td');
    const game = document.createElement('div');
    game.className = 'game';
    const link = document.createElement('a');
    link.href = `https://store.steampowered.com/app/${a.appid}`;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = a.name;
    game.append(capsule(a.appid), link);
    tdGame.append(game);

    const tdCopies = document.createElement('td');
    const pill = document.createElement('span');
    pill.className = `pill c${Math.min(a.copies, 3)}`;
    pill.textContent = a.copies;
    tdCopies.append(pill);

    const tdSize = document.createElement('td');
    tdSize.className = 'size';
    const entry = sizes.known(a.appid);
    tdSize.textContent = formatSize(entry);
    if (entry && entry.gb === null) tdSize.title = 'No storage requirement listed on the store page';

    const tdOwners = document.createElement('td');
    tdOwners.className = 'owners';
    tdOwners.textContent = a.owners.join(', ');

    tr.append(tdGame, tdCopies, tdSize, tdOwners);
    frag.append(tr);
  }
  $('rows').replaceChildren(frag);
}

// ---------------------------------------------------------------- sizes
async function loadSizesForShown() {
  const btn = $('load-sizes');
  if (state.sizeJob) { state.sizeJob.cancel = true; return; }
  // Same order as the background lookups: most copies first, whatever the table's sort.
  const todo = sizePrefetchOrder(shownApps(), sizes.known);
  if (!todo.length) { $('size-progress').textContent = 'All shown sizes are loaded.'; return; }
  const job = { cancel: false };
  state.sizeJob = job;
  btn.textContent = 'Stop';
  let done = 0;
  try {
    for (const appid of todo) {
      if (job.cancel) break;
      const mins = Math.ceil(((todo.length - done) * sizes.gapMs) / 60000);
      $('size-progress').textContent = `Loading sizes: ${done} of ${todo.length} (about ${mins} min left)`;
      await sizes.lookup(appid);
      done++;
      if (done % 5 === 0) render();
    }
    $('size-progress').textContent = job.cancel ? `Stopped after ${done} games.` : `Loaded ${done} sizes.`;
  } catch (e) {
    $('size-progress').textContent = e.message;
  } finally {
    state.sizeJob = null;
    btn.textContent = 'Load sizes for shown games';
    render();
  }
}

// ---------------------------------------------------------------- random picker
function showPickMessage(text) {
  const box = $('pick-result');
  box.className = 'pick-result msg';
  box.replaceChildren(document.createTextNode(text));
  box.hidden = false;
}

function showPick(a) {
  const box = $('pick-result');
  box.className = 'pick-result';
  const info = document.createElement('div');
  const h = document.createElement('h3');
  const link = document.createElement('a');
  link.href = `https://store.steampowered.com/app/${a.appid}`;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = a.name;
  h.append(link);
  const meta = document.createElement('div');
  meta.className = 'meta';
  const size = formatSize(sizes.known(a.appid));
  meta.textContent = [
    `${a.copies} ${a.copies === 1 ? 'copy' : 'copies'}`,
    `owned by ${a.owners.join(', ')}`,
    size && size !== '?' ? `about ${size}` : '',
  ].filter(Boolean).join(' · ');
  const btns = document.createElement('div');
  btns.className = 'btns';
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'btn primary';
  again.textContent = 'Pick again';
  again.addEventListener('click', onPick);
  const play = document.createElement('a');
  play.className = 'btn';
  play.href = `steam://run/${a.appid}`;
  play.textContent = 'Play in Steam';
  btns.append(again, play);
  info.append(h, meta, btns);
  box.replaceChildren(capsule(a.appid, 'header'), info);
  box.hidden = false;
}

async function onPick() {
  if (state.picking) return;
  const limitOn = $('size-on').checked;
  const maxGb = limitOn ? parseFloat($('size-max').value) : null;
  if (limitOn && !(maxGb > 0)) { showPickMessage('Enter a max install size above 0 GB.'); return; }

  state.picking = true;
  $('pick').disabled = true;
  try {
    const r = await pickRandomApp(shownApps(), {
      maxGb,
      allowUnknown: $('size-unknown').checked,
      sizes,
      onProgress: (n) => showPickMessage(`Checking install sizes... (${n} checked)`),
    });
    if (r.lookups) render();
    if (r.app) showPick(r.app);
    else if (r.reason === 'empty') showPickMessage('No games match the current filters.');
    else if (r.reason === 'lookup-limit') showPickMessage(`No game under ${maxGb} GB found in the ${r.lookups} checked so far. Pick again to keep looking.`);
    else showPickMessage(`None of the shown games are listed at ${maxGb} GB or less.`);
  } catch (e) {
    showPickMessage(e instanceof RateLimitedError ? e.message : `Something went wrong: ${e.message}`);
  } finally {
    state.picking = false;
    $('pick').disabled = false;
  }
}

// ---------------------------------------------------------------- library view
function showLibrary() {
  $('group-name').textContent = state.lib.groupName;
  state.ownerSel = null;
  $('pick-result').hidden = true;
  renderOwnerMenu();
  renderChips();
  show('view-library');
  render();
}

function exportCsv() {
  const blob = new Blob([toCsv(state.lib.apps, sizes.known)], { type: 'text/csv' });
  const link = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(blob),
    download: 'steam-family-library.csv',
  });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// ---------------------------------------------------------------- flow
function showPaste(message) {
  show('view-paste');
  $('paste').value = '';
  $('paste-err').textContent = message || '';
}

const PROGRESS = {
  family: 'Finding your Steam Family...',
  library: 'Loading the shared library...',
  names: 'Looking up member names...',
};

/** @param {{ fresh?: boolean }} [opts] fresh: skip the library loaded at browser start */
async function start(opts) {
  const fresh = opts?.fresh === true;
  state.waitingForLogin = false;
  $('refresh').hidden = true;

  if (!(await hasPermissions())) {
    showStatus('This extension needs access to Steam to read your family library.', {
      actions: [{
        label: 'Grant access', primary: true,
        onClick: async () => { if (await chrome.permissions.request({ origins: STEAM_ORIGINS })) start(); },
      }],
    });
    return;
  }

  const session = await readSession();
  if (!session) {
    showStatus('You do not appear to be signed in to Steam in this browser. Once you sign in, this page continues on its own.', {
      actions: [
        { label: 'Sign in on the Steam store', href: 'https://store.steampowered.com/login/', primary: true },
        { label: 'Paste session instead', onClick: () => showPaste() },
      ],
    });
    state.waitingForLogin = true;
    return;
  }

  try {
    const keep = !state.pasted && (await getSettings()).backgroundLibrary;
    const cached = keep && !fresh ? await readLibraryCache(session.steamid) : null;
    // While loading, point to the startup setting if it's off (not for a pasted login, which it can't use).
    const tip = !keep && !state.pasted;
    state.lib = cached || await family.loadLibrary(session, { onProgress: (step) => showStatus(PROGRESS[step], { tip }) });
    if (keep && !cached) writeLibraryCache(session.steamid, state.lib);
    $('refresh').hidden = false;
    showLibrary();
    requestPrefetch();
  } catch (e) {
    $('refresh').hidden = false;
    if (e instanceof NotInFamilyError) {
      showStatus(e.message, { actions: [
        { label: 'About Steam Families', href: 'https://store.steampowered.com/account/familymanagement' },
      ] });
    } else if (e instanceof ApiError && e.isAuthError) {
      state.pasted = null;
      showStatus('Your Steam login has expired. Open the Steam store once so Steam refreshes it, and this page continues on its own.', {
        error: true,
        actions: [
          { label: 'Open the Steam store', href: 'https://store.steampowered.com/', primary: true },
        ],
      });
      state.waitingForLogin = true;
    } else {
      showStatus(`Something went wrong: ${e.message}`, {
        error: true, actions: [{ label: 'Try again', onClick: start }],
      });
    }
  }
}

// ---------------------------------------------------------------- sign-in and sign-out
// Watch Steam's login cookie while this page is open. On the sign-in or expired screen,
// continue as soon as a new login appears (Steam refreshes an expired one when the store opens). If the user signs out, drop the library and show the sign-in
// screen. A pasted login isn't tied to the cookie, so it's left alone.
chrome.cookies.onChanged.addListener(async ({ cookie, removed, cause }) => {
  if (cookie.name !== 'steamLoginSecure' || (removed && cause === 'overwrite')) return;
  if (state.pasted) return;
  const session = await readCookieSession();
  if (state.waitingForLogin) {
    if (session) start();
    return;
  }
  if (!state.lib || session) return;
  if (state.sizeJob) state.sizeJob.cancel = true;
  state.lib = null;
  $('rows').replaceChildren();
  start();
});

// ---------------------------------------------------------------- wiring
function init() {
  $('version').textContent = 'v' + chrome.runtime.getManifest().version;

  if (/^https:\/\//.test(SUPPORT_URL) && !SUPPORT_URL.includes('YOUR_')) {
    $('donate-text').textContent = SUPPORT_TEXT;
    $('donate-link').href = SUPPORT_URL;
    $('donate').hidden = false;
    $('donate-top').href = SUPPORT_URL;
    $('donate-top').hidden = false;
  }

  ['mode', 'n', 'q'].forEach((id) => $(id).addEventListener('input', render));
  $('csv').addEventListener('click', exportCsv);
  $('refresh').addEventListener('click', () => start({ fresh: true }));
  for (const id of ['settings', 'status-tip-link']) {
    $(id).addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
  }
  document.querySelectorAll('th.sortable').forEach((th) => th.addEventListener('click', () => {
    const key = th.dataset.k;
    state.sortDir = state.sortKey === key ? -state.sortDir : (key === 'copies' ? -1 : 1);
    state.sortKey = key;
    render();
  }));

  $('pick').addEventListener('click', onPick);
  $('size-on').addEventListener('change', () => {
    const on = $('size-on').checked;
    $('size-max').disabled = !on;
    $('size-unknown').disabled = !on;
  });
  $('load-sizes').addEventListener('click', loadSizesForShown);

  $('owners-btn').addEventListener('click', (e) => { e.stopPropagation(); toggleOwnerMenu(); });
  $('owner-menu').addEventListener('click', (e) => e.stopPropagation());
  $('owners-all').addEventListener('click', () => setAllOwners(true));
  $('owners-none').addEventListener('click', () => setAllOwners(false));
  document.addEventListener('click', () => toggleOwnerMenu(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleOwnerMenu(false); });

  $('paste-go').addEventListener('click', () => {
    const s = parseLoginValue($('paste').value);
    if (!s) { showPaste('That does not look like a steamLoginSecure value.'); return; }
    state.pasted = s;
    start();
  });

  initSizes().finally(start);
}

init();
