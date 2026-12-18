/* Family Library Tools for Steam: extension library page.
 * UI and browser-extension glue only. All Steam logic lives in ./core (shared with the
 * Millennium plugin); the build copies /core into the packaged extension. */
import {
  createFetchAdapter, parseLoginValue, createFamilyClient, createSizeService,
  ApiError, RateLimitedError, NotInFamilyError,
  filterApps, sortApps, copySummary, ownerCounts, pickRandomApp, toCsv, formatSize, sizePrefetchOrder,
  isNew, hasPlayed, byAvailability, needsCategories, multiplayerCandidates, newSince, seenMark,
} from './core/index.js';
import { SUPPORT_URL, SUPPORT_TEXT } from './config.js';
import { SIZE_CACHE_KEY, SIZE_CLEARED_KEY, PAGE_LOOKUP_KEY, loadSizeCache, saveSizeCache, clearSizeCache } from './size-store.js';
import { readCookieSession } from './cookie-session.js';
import { getSettings } from './settings.js';
import { readLibraryCache, writeLibraryCache } from './library-cache.js';
import { readLastVisit, writeLastVisit, writeLastOpened, setToolbarCount } from './last-visit.js';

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
  ownerSel: null,       // Set of checked steamids, or null (nothing checked) for everyone
  sortKey: 'copies',
  sortDir: -1,
  played: 'any',        // 'any' | 'never' | 'played'
  players: new Set(),   // checked multiplayer rows: 'multi' | 'coop' | 'onecopy'; none = any
  avail: new Set(['ok']), // checked availability rows: 'ok' can be borrowed, 'no' can't
  newIds: new Set(),    // games that joined since the last visit
  newMark: null,        // what to save as the last visit once they're dismissed
  onlyNew: false,       // "Show them": only the games in newIds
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
  mergeTimer = setTimeout(() => { if (state.lib && !$('view-library').hidden) { renderPlayers(); render(); } }, 2000);
});

// Background size lookups are set in the options page; this only restarts them.
function requestPrefetch() {
  chrome.runtime.sendMessage({ type: 'prefetchSizes' }).catch(() => { /* background asleep or reloading */ });
}

// ---------------------------------------------------------------- tooltips
// Store-style tooltips for anything with data-tip, in place of the browser's own title tooltips.
// Shown under the hovered element at the pointer, or above it when there's no room below.
const tip = Object.assign(document.createElement('div'), { className: 'store-tip', hidden: true });
let tipFor = null;
function hideTip() { tip.hidden = true; tipFor = null; }
document.addEventListener('mouseover', (e) => {
  const el = e.target instanceof Element ? e.target.closest('[data-tip]') : null;
  if (el === tipFor) return;
  if (!el) { hideTip(); return; }
  tipFor = el;
  if (!tip.isConnected) document.body.append(tip);
  tip.textContent = el.dataset.tip;
  tip.hidden = false;
  const r = el.getBoundingClientRect();
  const w = tip.offsetWidth, h = tip.offsetHeight;
  const left = Math.max(8, Math.min(e.clientX - 12, innerWidth - w - 8));
  const top = r.bottom + 6 + h <= innerHeight ? r.bottom + 6 : r.top - h - 6;
  tip.style.left = `${left + scrollX}px`;
  tip.style.top = `${top + scrollY}px`;
});
document.addEventListener('mouseleave', hideTip);
addEventListener('scroll', hideTip, { passive: true });

// ---------------------------------------------------------------- views
function show(view) {
  for (const v of ['view-library', 'view-status', 'view-paste']) $(v).hidden = v !== view;
}

function showStatus(message, { error = false, actions = [], tip = false } = {}) {
  show('view-status');
  $('status-tip').hidden = !tip;
  $('status-spinner').hidden = error || actions.length > 0;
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
    played: state.played,
    excluded: excludedMode(),
    multiplayer: state.players,
    catsOf,
    appids: state.onlyNew ? state.newIds : null,
  };
}
const catsOf = (appid) => sizes.categoriesOf(appid);
const shownApps = () => filterApps(state.lib.apps, currentFilters());

function setFilter(mode, n) {
  $('mode').value = mode;
  $('n').value = n;
  render();
}

// ---------------------------------------------------------------- sidebar checkboxes
/** A checkbox row with a name and its game count (null for none), like the store's tag filters. */
function checkRow(text, count, onChange) {
  const row = document.createElement('label');
  row.className = 'cb';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.addEventListener('change', () => onChange(box.checked));
  const label = document.createElement('span');
  label.className = 'label';
  const name = document.createElement('span');
  name.textContent = text;
  label.append(name);
  if (count != null) {
    const n = document.createElement('i');
    n.className = 'count';
    n.textContent = count.toLocaleString();
    label.append(n);
  }
  row.append(box, label);
  return { row, box };
}

// Like the store's tag filters: nothing checked shows every game, and each checked member
// narrows to the games any of them own.
function renderOwners() {
  const { memberIds, members, apps } = state.lib;
  const counts = ownerCounts(apps, { excluded: excludedMode() });
  const list = $('owner-list');
  list.replaceChildren();
  const ids = memberIds.slice().sort((a, b) => (members[a] || a).localeCompare(members[b] || b));
  for (const id of ids) {
    const { row, box } = checkRow(members[id] || id, counts[id] || 0, (on) => {
      const next = new Set(state.ownerSel ?? []);
      if (on) next.add(id); else next.delete(id);
      state.ownerSel = next.size ? next : null;
      render();
    });
    box.value = id;
    list.append(row);
  }
}

function showEveryOwner() {
  state.ownerSel = null;
  render();
}

// Copy count shortcuts. Checking one applies it; unchecking it shows every game again.
function renderChips() {
  const s = copySummary(state.lib.apps, { excluded: excludedMode() });
  const chips = [
    { label: 'All games', value: s.all, mode: 'gte', n: 0 },
    { label: '1 copy', value: s.one, mode: 'eq', n: 1 },
    { label: '2 copies', value: s.two, mode: 'eq', n: 2 },
    { label: '3+ copies', value: s.threePlus, mode: 'gte', n: 3 },
  ];
  const wrap = $('chips');
  wrap.replaceChildren();
  for (const c of chips) {
    const { row, box } = checkRow(c.label, c.value, (on) => (on ? setFilter(c.mode, c.n) : setFilter('gte', 0)));
    box.dataset.mode = c.mode;
    box.dataset.n = c.n;
    wrap.append(row);
  }
}

// Play history (the signed-in user's) and games that can't be borrowed.
function renderMore() {
  const pool = byAvailability(state.lib.apps, excludedMode());
  const played = pool.filter(hasPlayed).length;
  const playList = $('play-list');
  playList.replaceChildren();
  for (const [value, label, count] of [['never', 'Never played by you', pool.length - played], ['played', 'Played by you', played]]) {
    const { row, box } = checkRow(label, count, (on) => { state.played = on ? value : 'any'; render(); });
    box.dataset.played = value;
    playList.append(row);
  }
}

// Multiplayer, from store categories. Like the owner list, each checked row adds its games and
// nothing checked shows every game. Counts appear once every game's categories are known.
const PLAYER_ROWS = [
  ['multi', 'Multiplayer', 'Any game you can play with others, on the same team or against each other.'],
  ['coop', 'Co-op', 'Play on the same team: online, on a LAN or on one screen.'],
  ['onecopy', 'One copy is enough', 'Split screen on one PC, or Remote Play Together, where the host streams the game to friends. Choose All games under Narrow by copies to include games only one person owns.'],
];
function renderPlayers() {
  const pool = byAvailability(state.lib.apps, excludedMode());
  const known = needsCategories(pool, catsOf).length === 0;
  const list = $('players-list');
  list.replaceChildren();
  for (const [value, label, tipText] of PLAYER_ROWS) {
    const count = known ? filterApps(pool, { excluded: 'show', multiplayer: value, catsOf }).length : null;
    const { row, box } = checkRow(label, count, (on) => {
      if (on) state.players.add(value); else state.players.delete(value);
      catBlocked = false;
      render();
    });
    box.dataset.players = value;
    // A "(?)" marks the explanation, like the store's bundle label.
    const hint = Object.assign(document.createElement('span'), { className: 'info-tip', textContent: '(?)' });
    row.querySelector('.label').append(hint);
    row.dataset.tip = tipText;
    list.append(row);
  }
}

// Look up store categories for the games the other filters show, most copies first like the
// size lookups, one at a time through the size service (throttled and cached), while a
// multiplayer row is checked. The list fills in as they arrive.
let catJob = null;
let catBlocked = false;  // stopped by an error; tried again when the multiplayer filter changes
function checkCategories() {
  if (catJob || catBlocked || !state.players.size || !state.lib || state.lib.apps.length === 0) return;
  catJob = runCategoryJob().finally(() => { catJob = null; });
}

async function runCategoryJob() {
  await null;  // let the render that started this finish first
  $('players-spinner').hidden = false;
  $('clear-sizes').disabled = true;
  let done = 0;
  try {
    for (;;) {
      if (!state.players.size || !state.lib) break;
      const unknown = multiplayerCandidates(state.lib.apps, currentFilters()).filter((a) => catsOf(a.appid) === undefined);
      const todo = sortApps(unknown, { key: 'copies', dir: -1 }).map((a) => a.appid);
      if (!todo.length) break;
      const mins = Math.ceil((todo.length * sizes.gapMs) / 60000);
      $('players-progress').textContent = `Checking ${todo.length} ${todo.length === 1 ? 'game' : 'games'}...${todo.length > 30 ? ` (about ${mins} min)` : ''}`;
      await sizes.lookupCategories(todo[0]);
      if (++done % 5 === 0) render();
    }
    $('players-progress').textContent = '';
  } catch (e) {
    catBlocked = true;
    $('players-progress').textContent = e.message;
  } finally {
    $('players-spinner').hidden = true;
    $('clear-sizes').disabled = !!state.sizeJob || state.picking;
    if (state.lib) { renderPlayers(); render(); }
  }
}

// Like the other lists: each checked row narrows to those games, and nothing checked (or both)
// shows every game. Starts with only "Can be borrowed" checked, so those games are hidden.
function excludedMode() {
  if (state.avail.size !== 1) return 'show';
  return state.avail.has('ok') ? 'hide' : 'only';
}

function renderAvailability() {
  const { apps } = state.lib;
  const excluded = apps.filter((a) => a.excluded).length;
  const list = $('avail-list');
  list.replaceChildren();
  for (const [value, label, count] of [['ok', 'Can be borrowed', apps.length - excluded], ['no', "Can't be borrowed", excluded]]) {
    const { row, box } = checkRow(label, count, (on) => {
      if (on) state.avail.add(value); else state.avail.delete(value);
      renderOwners();
      renderChips();
      renderMore();
      renderPlayers();
      render();
    });
    box.dataset.avail = value;
    list.append(row);
  }
}

// ---------------------------------------------------------------- render

function capsule(appid, kind = 'capsule_184x69') {
  const img = document.createElement('img');
  img.loading = 'lazy';
  img.alt = '';
  img.src = `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appid}/${kind}.jpg`;
  img.addEventListener('error', () => { img.style.visibility = 'hidden'; }, { once: true });
  return img;
}

// Each render rebuilds the rows. Reusing each game's image element (moving it into the new row)
// keeps it painted, so images don't flicker when sizes or categories fill in.
const rowCapsules = new Map();
function rowCapsule(appid) {
  let img = rowCapsules.get(appid);
  if (!img) rowCapsules.set(appid, img = capsule(appid));
  return img;
}

function render() {
  const f = currentFilters();
  const rows = sortApps(filterApps(state.lib.apps, f), {
    key: state.sortKey, dir: state.sortDir, sizeOf: sizes.known,
  });

  document.querySelectorAll('#chips input').forEach((box) => {
    box.checked = box.dataset.mode === f.mode && Number(box.dataset.n) === f.n;
  });
  document.querySelectorAll('#owner-list input').forEach((box) => {
    box.checked = !!state.ownerSel?.has(box.value);
  });
  document.querySelectorAll('#avail-list input').forEach((box) => {
    box.checked = state.avail.has(box.dataset.avail);
  });
  document.querySelectorAll('#play-list input').forEach((box) => {
    box.checked = box.dataset.played === state.played;
  });
  document.querySelectorAll('#players-list input').forEach((box) => {
    box.checked = state.players.has(box.dataset.players);
  });
  $('owners-all').hidden = !state.ownerSel;
  $('sort').value = `${state.sortKey}:${state.sortDir}`;

  const total = byAvailability(state.lib.apps, excludedMode()).length;
  $('count').textContent = `${rows.length.toLocaleString()} of ${total.toLocaleString()} games`;
  $('empty').hidden = rows.length > 0;

  const frag = document.createDocumentFragment();
  for (const a of rows) {
    // The whole row links to the store page, like the store's own search results.
    const row = document.createElement('a');
    row.className = 'result';
    row.href = `https://store.steampowered.com/app/${a.appid}`;
    row.target = '_blank';
    row.rel = 'noopener';

    const main = document.createElement('div');
    main.className = 'r-main';
    const name = document.createElement('div');
    name.className = 'r-name';
    name.textContent = a.name;
    if (isNew(a) || state.newIds.has(a.appid)) {
      const tag = document.createElement('span');
      tag.className = 'r-tag new';
      tag.textContent = 'New';
      name.append(tag);
    }
    const owners = document.createElement('div');
    owners.className = 'r-owners';
    owners.textContent = a.owners.join(', ');
    // Steam gives one date per game: when the newest copy joined.
    if (a.acquiredAt) owners.textContent += ` · Latest copy ${new Date(a.acquiredAt).toLocaleDateString()}`;
    main.append(name, owners);
    if (a.excluded) {
      row.classList.add('excluded');
      const reason = document.createElement('div');
      reason.className = 'r-reason';
      reason.textContent = a.excludeReason;
      main.append(reason);
    }
    if (a.playtimeMin > 0) row.dataset.tip = `You've played ${Math.round(a.playtimeMin / 6) / 10} h`;

    const size = document.createElement('div');
    size.className = 'r-size';
    const entry = sizes.known(a.appid);
    size.textContent = formatSize(entry);
    if (entry && entry.gb === null) size.dataset.tip = 'No storage requirement listed on the store page';

    const copies = document.createElement('div');
    copies.className = 'r-copies';
    const num = document.createElement('b');
    num.textContent = a.copies;
    copies.append(num, ` ${a.copies === 1 ? 'copy' : 'copies'}`);

    row.append(rowCapsule(a.appid), main, size, copies);
    frag.append(row);
  }
  $('rows').replaceChildren(frag);
  renderWhatsNew();
  checkCategories();
}

// ---------------------------------------------------------------- since your last visit
// Games whose newest copy joined after the saved mark (one timestamp per family). The mark
// moves on when the line is dismissed, or right away when nothing is new, so a reload or a
// refresh shows the same games again until then. The first visit only sets the mark.
async function checkWhatsNew() {
  setToolbarCount('');
  const { apps, groupId } = state.lib;
  const mark = seenMark(apps) ?? Date.now();
  const fresh = newSince(apps, await readLastVisit(groupId));
  state.newIds = new Set(fresh.map((a) => a.appid));
  state.newMark = mark;
  state.onlyNew = false;
  if (!fresh.length) await writeLastVisit(groupId, mark);
  await writeLastOpened(groupId, mark);  // the toolbar count starts after what's shown here
}

function renderWhatsNew() {
  const n = state.newIds.size;
  $('whats-new').hidden = n === 0;
  if (!n) return;
  $('whats-new-text').textContent =
    `${n.toLocaleString()} ${n === 1 ? 'game' : 'games'} joined your family library since your last visit.`;
  $('whats-new-show').textContent = state.onlyNew ? 'Show all games' : (n === 1 ? 'Show it' : 'Show them');
}

// Show only the new games, clearing the other filters so none of them is hidden.
function toggleOnlyNew() {
  state.onlyNew = !state.onlyNew;
  if (state.onlyNew) {
    $('mode').value = 'gte';
    $('n').value = 0;
    $('q').value = '';
    state.ownerSel = null;
    state.played = 'any';
    state.players.clear();
    state.avail = new Set(['ok']);
    renderOwners();
    renderChips();
    renderMore();
    renderPlayers();
    renderAvailability();
  }
  render();
}

async function dismissWhatsNew() {
  const { groupId } = state.lib;
  state.newIds = new Set();
  state.onlyNew = false;
  render();
  await writeLastVisit(groupId, state.newMark);
}

// ---------------------------------------------------------------- sizes
async function loadSizesForShown() {
  const btn = $('load-sizes');
  if (state.sizeJob) { state.sizeJob.cancel = true; return; }
  // Same order as the background lookups: most copies first, whatever the table's sort.
  // With a multiplayer row checked, this includes games still waiting for their categories.
  const todo = sizePrefetchOrder(multiplayerCandidates(state.lib.apps, currentFilters()), sizes.known);
  if (!todo.length) { $('size-progress').textContent = 'All shown sizes are loaded.'; return; }
  const job = { cancel: false };
  state.sizeJob = job;
  btn.textContent = 'Stop';
  $('clear-sizes').disabled = true;
  $('size-spinner').hidden = false;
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
    $('clear-sizes').disabled = state.picking || !!catJob;
    $('size-spinner').hidden = true;
    render();
  }
}

let clearedTimer = null;
async function onClearSizes() {
  if (state.sizeJob || state.picking || catJob) return;
  const count = Object.keys(await loadSizeCache()).length;
  // The storage listener above then starts this page over with no sizes.
  await clearSizeCache();
  requestPrefetch();
  const msg = count ? `Cleared ${count} saved ${count === 1 ? 'size' : 'sizes'}.` : 'No sizes were saved.';
  $('size-progress').textContent = msg;
  clearTimeout(clearedTimer);
  clearedTimer = setTimeout(() => {
    if ($('size-progress').textContent === msg) $('size-progress').textContent = '';
  }, 4000);
}

// ---------------------------------------------------------------- random picker
function showPickMessage(text, { busy = false } = {}) {
  const box = $('pick-result');
  box.className = 'pick-result msg';
  box.replaceChildren(document.createTextNode(text));
  if (busy) {
    const spin = document.createElement('span');
    spin.className = 'spinner';
    box.prepend(spin);
  }
  box.hidden = false;
}

function showPick(a) {
  const box = $('pick-result');
  box.className = 'pick-result';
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
  const play = document.createElement('a');
  play.className = 'btn wide';
  play.href = `steam://run/${a.appid}`;
  play.textContent = 'Play in Steam';
  box.replaceChildren(capsule(a.appid, 'header'), h, meta, play);
  box.hidden = false;
  $('pick').textContent = 'Pick again';
}

async function onPick() {
  if (state.picking) return;
  const limitOn = $('size-on').checked;
  const maxGb = limitOn ? parseFloat($('size-max').value) : null;
  if (limitOn && !(maxGb > 0)) { showPickMessage('Enter a max install size above 0 GB.'); return; }

  state.picking = true;
  $('pick').disabled = true;
  $('clear-sizes').disabled = true;
  try {
    const r = await pickRandomApp(shownApps(), {
      maxGb,
      allowUnknown: $('size-unknown').checked,
      sizes,
      onProgress: (n) => showPickMessage(`Checking install sizes... (${n} checked)`, { busy: true }),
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
    $('clear-sizes').disabled = !!state.sizeJob || !!catJob;
  }
}

// ---------------------------------------------------------------- library view
function showLibrary() {
  $('group-name').textContent = state.lib.groupName;
  state.ownerSel = null;
  $('pick-result').hidden = true;
  $('pick').textContent = 'Pick a random game';
  renderOwners();
  renderChips();
  renderMore();
  renderPlayers();
  renderAvailability();
  show('view-library');
  render();
}

function exportCsv() {
  const blob = new Blob([toCsv(state.lib.apps, sizes.known, { excluded: excludedMode() })], { type: 'text/csv' });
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

// Opened again within this long (for example after a store page), the page shows the library
// already loaded instead of asking Steam again.
const PAGE_REUSE_MS = 10 * 60 * 1000;

/** @param {{ fresh?: boolean }} [opts] fresh: ask Steam even if a library is kept in memory (Refresh) */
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
    // With the startup setting on, open with the kept library however old. Otherwise reuse one loaded
    // moments ago (by this page or a store page). Refresh always asks Steam.
    const reuse = !state.pasted && !fresh;
    const cached = reuse ? await readLibraryCache(session.steamid, { maxAgeMs: keep ? Infinity : PAGE_REUSE_MS }) : null;
    // While loading, point to the startup setting if it's off (not for a pasted login, which it can't use).
    const tip = !keep && !state.pasted;
    state.lib = cached || await family.loadLibrary(session, { onProgress: (step) => showStatus(PROGRESS[step], { tip }) });
    // Shared with store pages and the new games check; only for the browser's own login.
    if (!state.pasted && !cached) writeLibraryCache(session.steamid, state.lib);
    $('refresh').hidden = false;
    await checkWhatsNew();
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
  $('sort').addEventListener('change', () => {
    const [key, dir] = $('sort').value.split(':');
    state.sortKey = key;
    state.sortDir = dir === '1' ? 1 : -1;
    render();
  });

  $('pick').addEventListener('click', onPick);
  $('size-on').addEventListener('change', () => {
    const on = $('size-on').checked;
    $('size-max').disabled = !on;
    $('size-unknown').disabled = !on;
  });
  $('load-sizes').addEventListener('click', loadSizesForShown);
  $('clear-sizes').addEventListener('click', onClearSizes);
  $('owners-all').addEventListener('click', showEveryOwner);
  $('whats-new-show').addEventListener('click', toggleOnlyNew);
  $('whats-new-dismiss').addEventListener('click', dismissWhatsNew);

  $('paste-go').addEventListener('click', () => {
    const s = parseLoginValue($('paste').value);
    if (!s) { showPaste('That does not look like a steamLoginSecure value.'); return; }
    state.pasted = s;
    start();
  });

  initSizes().finally(start);
}

init();
