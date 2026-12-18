import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseLoginValue, tokenExpiry, createFamilyClient, parseProfileName, NotInFamilyError,
  parseStorageGb, gbFromAppDetails, formatSize, createSizeService, RateLimitedError, ApiError,
  mergeSizeEntries, sizePrefetchOrder,
  filterApps, sortApps, copySummary, ownerCounts, pickRandomApp, toCsv,
  mapSharedApp, excludeReasonText, EXCLUDE_REASON_FALLBACK, isNew, NEW_DAYS,
  catsFromAppDetails, matchesMultiplayer, needsCategories, multiplayerCandidates,
  familyStatusFor, familyBadgeText, bundleBadge, DLC_NOTE, newSince, seenMark, badgeText,
} from '../index.js';

// Trimmed, anonymized GetSharedLibraryApps responses captured 2026-12-15.
// The response's owner_steamid is the signed-in user. shared-apps.json is include_excluded=false, the other =true.
const fixture = (f) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8')).response;
const FX = fixture('shared-apps.json');
const FX_ALL = fixture('shared-apps-with-excluded.json');
const DETAILS = JSON.parse(readFileSync(new URL('./fixtures/appdetails-categories.json', import.meta.url), 'utf8'));
const fxApps = () => FX_ALL.apps.map((a) => mapSharedApp(a));
const byId = (apps, id) => apps.find((a) => a.appid === id);

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const ME = '76561198000000001', SIS = '76561198000000002', DAD = '76561198000000003';
const JWT = `${b64({ typ: 'JWT', alg: 'EdDSA' })}.${b64({ sub: ME, exp: 1900000000 })}.sig`;

const APPS = [
  { appid: 1, name: 'Alpha', copies: 3, ownerIds: [ME, SIS, DAD], owners: ['T', 'Sis', 'Dad'] },
  { appid: 2, name: 'Bravo', copies: 2, ownerIds: [ME, SIS], owners: ['T', 'Sis'] },
  { appid: 3, name: 'Charlie', copies: 1, ownerIds: [DAD], owners: ['Dad'] },
  { appid: 4, name: 'Delta', copies: 1, ownerIds: [ME], owners: ['T'] },
];

// ---------------------------------------------------------------- session
test('parseLoginValue reads an encoded steamLoginSecure value', () => {
  assert.deepEqual(parseLoginValue(`${ME}%7C%7C${JWT}`), { steamid: ME, token: JWT });
});
test('parseLoginValue reads a bare token using its subject', () => {
  assert.deepEqual(parseLoginValue(JWT), { steamid: ME, token: JWT });
});
test('parseLoginValue rejects junk', () => {
  assert.equal(parseLoginValue('hello'), null);
  assert.equal(parseLoginValue(''), null);
});
test('tokenExpiry', () => assert.equal(tokenExpiry(JWT), 1900000000));

// ---------------------------------------------------------------- family api
function fakeHttp(routes) {
  const calls = [];
  const find = (url) => {
    calls.push(url);
    for (const [frag, val] of routes) if (url.includes(frag)) return typeof val === 'function' ? val(url) : val;
    throw new ApiError('not found', 404);
  };
  return { calls, fetchJson: async (u) => find(u), fetchText: async (u) => find(u) };
}

test('loadLibrary combines family, apps and member names', async () => {
  const http = fakeHttp([
    ['GetFamilyGroupForUser', { response: { family_groupid: '9', family_group: { name: 'Fam', members: [{ steamid: ME }, { steamid: SIS }] } } }],
    ['GetSharedLibraryApps', { response: { apps: [
      { appid: 10, name: 'Game', owner_steamids: [ME, SIS] },
      { appid: 11, name: 'Other', owner_steamids: [DAD] },
    ] } }],
    [`/profiles/${ME}/`, '<profile><steamID><![CDATA[T]]></steamID></profile>'],
    [`/profiles/${SIS}/`, '<profile><steamID>Sis</steamID></profile>'],
  ]);
  const lib = await createFamilyClient(http).loadLibrary({ steamid: ME, token: JWT });
  assert.equal(lib.groupName, 'Fam');
  assert.deepEqual(lib.memberIds, [ME, SIS, DAD]);
  assert.equal(lib.members[DAD], DAD, 'unreadable profile falls back to id');
  assert.deepEqual(lib.apps[0], {
    appid: 10, name: 'Game', copies: 2, ownerIds: [ME, SIS], owners: ['T', 'Sis'],
    acquiredAt: null, lastPlayedAt: null, playtimeMin: null, excluded: false, excludeCode: 0, excludeReason: null,
  });
  assert.ok(http.calls[0].includes(`access_token=${JWT}`));
  assert.ok(http.calls.find((u) => u.includes('GetSharedLibraryApps')).includes('include_excluded=true'));
});

test('mapSharedApp reads dates, playtime and exclusion from a live response', () => {
  const apps = fxApps();
  const finals = byId(apps, 2073850);
  assert.equal(finals.acquiredAt, 1702078062 * 1000);
  assert.equal(finals.lastPlayedAt, 1797048521 * 1000);
  assert.equal(finals.playtimeMin, 19547);
  assert.equal(finals.excluded, true);
  assert.equal(finals.excludeCode, 3);
  assert.match(finals.excludeReason, /Free to play/);

  const knight = byId(apps, 208650);
  assert.equal(knight.lastPlayedAt, null, 'rt_last_played 0 means never played');
  assert.equal(knight.playtimeMin, 0);
  assert.equal(knight.excluded, false);
  assert.equal(knight.excludeReason, null);

  assert.equal(byId(apps, 1426210).excludeCode, 1);
  assert.equal(byId(apps, 1536610).excludeReason, EXCLUDE_REASON_FALLBACK, 'unknown code 10');
  assert.ok(apps.every((a) => a.acquiredAt > 0));
});

test('mapSharedApp leaves missing fields null', () => {
  const a = mapSharedApp({ appid: '5', owner_steamids: [ME] }, { [ME]: 'T' });
  assert.deepEqual(a, {
    appid: 5, name: 'App 5', copies: 1, ownerIds: [ME], owners: ['T'],
    acquiredAt: null, lastPlayedAt: null, playtimeMin: null, excluded: false, excludeCode: 0, excludeReason: null,
  });
});

test('excludeReasonText', () => {
  assert.equal(excludeReasonText(0), null);
  assert.equal(excludeReasonText(undefined), null);
  assert.match(excludeReasonText(1), /publisher/);
  assert.equal(excludeReasonText(99), EXCLUDE_REASON_FALLBACK);
});

test('free games come back even without include_excluded, with owners trimmed', () => {
  // Why the client asks for excluded games: TF2 lists one owner here and two with them.
  const tf2 = (r) => r.apps.find((a) => a.appid === 440);
  assert.equal(tf2(FX).exclude_reason, 3);
  assert.ok(tf2(FX).owner_steamids.length < tf2(FX_ALL).owner_steamids.length);
});

test('loadLibrary throws NotInFamilyError', async () => {
  const http = fakeHttp([['GetFamilyGroupForUser', { response: { is_not_member_of_any_group: true } }]]);
  await assert.rejects(createFamilyClient(http).loadLibrary({ steamid: ME, token: JWT }), NotInFamilyError);
});

test('parseProfileName', () => {
  assert.equal(parseProfileName('<steamID><![CDATA[ A & B ]]></steamID>'), 'A & B');
  assert.equal(parseProfileName('<x/>'), null);
});

test('parseProfileName decodes escaped characters', () => {
  assert.equal(parseProfileName('<steamID><![CDATA[&quot;Doc&quot; Brown]]></steamID>'), '"Doc" Brown');
  assert.equal(parseProfileName('<steamID>Tom &amp; Jerry&#39;s &#x2665;</steamID>'), "Tom & Jerry's ♥");
  assert.equal(parseProfileName('<steamID><![CDATA[&amp;quot; &bogus; &]]></steamID>'), '&quot; &bogus; &');
});

// ---------------------------------------------------------------- sizes
test('parseStorageGb handles common store formats', () => {
  assert.equal(parseStorageGb('<strong>Storage:</strong> 50 GB available space'), 50);
  assert.equal(parseStorageGb('<strong>Hard Drive:</strong> 500 MB HD space'), 500 / 1024);
  assert.equal(parseStorageGb('Storage: 1,5 GB'), 1.5);
  assert.equal(parseStorageGb('Hard Disk Space: 1 TB'), 1024);
  assert.equal(parseStorageGb('OS: Windows 10'), null);
});

test('gbFromAppDetails tolerates empty requirement arrays', () => {
  assert.equal(gbFromAppDetails({ 5: { success: true, data: { pc_requirements: [] } } }, 5), null);
  assert.equal(gbFromAppDetails({ 5: { success: true, data: { pc_requirements: { minimum: 'Storage: 2 GB' } } } }, 5), 2);
  assert.equal(gbFromAppDetails({ 5: { success: false } }, 5), null);
});

test('formatSize', () => {
  assert.equal(formatSize(undefined), '');
  assert.equal(formatSize({ gb: null, t: 0 }), '?');
  assert.equal(formatSize({ gb: 0.5, t: 0 }), '512 MB');
  assert.equal(formatSize({ gb: 4.25, t: 0 }), '4.3 GB');
  assert.equal(formatSize({ gb: 149.6, t: 0 }), '150 GB');
});

test('size service caches, throttles, expires and maps rate limits', async () => {
  let clock = 1_000_000;
  const slept = [];
  let saved = null;
  const http = fakeHttp([['appids=7', { 7: { success: true, data: { pc_requirements: { minimum: 'Storage: 3 GB' } } } }],
    ['appids=8', () => { throw new ApiError('slow down', 429); }]]);
  const svc = createSizeService({
    http, gapMs: 1000, ttlMs: 10_000, now: () => clock,
    sleep: async (ms) => { slept.push(ms); clock += ms; },
    onChange: (e) => { saved = e; },
    initial: { 6: { gb: 1, t: clock - 20_000 }, 9: { gb: 2, t: clock - 1 } },
  });
  assert.equal(svc.known(6), undefined, 'stale entry dropped');
  assert.equal(await svc.lookup(9), 2, 'fresh cache hit');
  assert.equal(await svc.lookup(7), 3);
  assert.equal(await svc.lookup(7), 3);
  assert.equal(http.calls.filter((u) => u.includes('appids=7')).length, 1, 'second lookup cached');
  assert.equal(saved[7].gb, 3);
  await assert.rejects(svc.lookup(8), RateLimitedError);
  assert.deepEqual(slept, [1000], 'waited between the two network lookups');
});

test('catsFromAppDetails reads category ids from a store response', () => {
  assert.deepEqual(catsFromAppDetails(DETAILS, 1086940), [2, 1, 9, 38, 48, 22, 62]);
  assert.deepEqual(catsFromAppDetails(DETAILS, 219890), [2, 29, 62]);
  assert.deepEqual(catsFromAppDetails(DETAILS, 400), [], 'store page with no categories');
  assert.equal(catsFromAppDetails(DETAILS, 12345), null, 'no store data');
  assert.equal(gbFromAppDetails(DETAILS, 1086940), 150);
});

test('size service keeps categories and refetches older entries saved without them', async () => {
  const clock = 1_000_000;
  const http = fakeHttp([['appids=1086940', DETAILS], ['appids=219890', DETAILS]]);
  const svc = createSizeService({
    http, gapMs: 0, now: () => clock, sleep: async () => {},
    // An entry saved before categories were kept, and one with them.
    initial: { 1086940: { gb: 140, t: clock - 5 }, 219890: { gb: 2, cats: [2], t: clock - 5 } },
  });
  assert.equal(svc.categoriesOf(1086940), undefined, 'old entry: categories unknown');
  assert.equal(await svc.lookup(1086940), 140, 'size still served from the old entry');
  assert.equal(http.calls.length, 0);
  assert.deepEqual(await svc.lookupCategories(1086940), [2, 1, 9, 38, 48, 22, 62]);
  assert.equal(svc.known(1086940).gb, 150, 'size refreshed by the same request');
  assert.deepEqual(await svc.lookupCategories(219890), [2], 'cached categories used');
  assert.deepEqual(await svc.lookupCategories(1086940), [2, 1, 9, 38, 48, 22, 62]);
  assert.equal(http.calls.length, 1, 'one request in all');
});

test('size service sends one store request at a time', async () => {
  let clock = 10_000;
  const slept = [];
  const http = fakeHttp([['appids=', DETAILS]]);
  const svc = createSizeService({
    http, gapMs: 1000, now: () => clock,
    sleep: async (ms) => { slept.push(ms); clock += ms; },
  });
  await Promise.all([svc.lookup(1086940), svc.lookupCategories(219890), svc.lookup(400)]);
  assert.deepEqual(slept, [1000, 1000], 'each request waited its turn');
});

test('size service shares one request between callers asking for the same game', async () => {
  const http = fakeHttp([['appids=', DETAILS]]);
  const svc = createSizeService({ http, gapMs: 0, sleep: async () => {} });
  const [gb, cats] = await Promise.all([svc.lookup(1086940), svc.lookupCategories(1086940)]);
  assert.equal(gb, 150);
  assert.deepEqual(cats, [2, 1, 9, 38, 48, 22, 62]);
  assert.equal(http.calls.length, 1);
});

test('mergeSizeEntries keeps the newer lookup and drops expired ones', () => {
  const now = 100_000;
  const a = { 1: { gb: 1, t: now - 50 }, 2: { gb: 2, t: now - 10 }, 3: { gb: 3, t: now - 99_999 } };
  const b = { 1: { gb: 9, t: now - 5 }, 2: { gb: 8, t: now - 20 }, 4: { gb: null, t: now - 1 } };
  assert.deepEqual(mergeSizeEntries(a, b, { ttlMs: 1000, now }), {
    1: { gb: 9, t: now - 5 }, 2: { gb: 2, t: now - 10 }, 4: { gb: null, t: now - 1 },
  });
});

test('size service merge takes newer entries from elsewhere', () => {
  const clock = 50_000;
  const svc = createSizeService({ http: fakeHttp([]), now: () => clock, initial: { 1: { gb: 1, t: clock - 10 } } });
  assert.equal(svc.merge({ 1: { gb: 5, t: clock - 20 }, 2: { gb: 2, t: clock - 1 } }), 1);
  assert.equal(svc.known(1).gb, 1, 'older entry ignored');
  assert.equal(svc.known(2).gb, 2);
});

test('sizePrefetchOrder puts the most copies first and skips cached games', () => {
  assert.deepEqual(sizePrefetchOrder(APPS, (id) => (id === 1 ? { gb: 1, t: 0 } : undefined)), [2, 3, 4]);
  const raw = [
    { appid: 9, name: 'Free', owner_steamids: [ME, SIS, DAD, ME], exclude_reason: 3 },
    { appid: 10, name: 'Solo', owner_steamids: [ME] },
    { appid: 11, name: 'Trio', owner_steamids: [ME, SIS, DAD] },
    { appid: 12, name: 'Another trio', owner_steamids: [ME, SIS, DAD] },
  ];
  assert.deepEqual(sizePrefetchOrder(raw), [12, 11, 10], 'excluded raw app skipped');
  const mapped = fxApps();
  const order = sizePrefetchOrder(mapped);
  assert.ok(order.length && order.every((id) => !byId(mapped, id).excluded), 'excluded mapped apps skipped');
});

// ---------------------------------------------------------------- filters
test('filterApps by copies, query and owners', () => {
  assert.deepEqual(filterApps(APPS, { mode: 'gte', n: 2 }).map((a) => a.appid), [1, 2]);
  assert.deepEqual(filterApps(APPS, { mode: 'eq', n: 1 }).map((a) => a.appid), [3, 4]);
  assert.deepEqual(filterApps(APPS, { mode: 'lte', n: 2 }).map((a) => a.appid), [2, 3, 4]);
  assert.deepEqual(filterApps(APPS, { query: 'ALP' }).map((a) => a.appid), [1]);
  assert.deepEqual(filterApps(APPS, { ownerIds: [DAD] }).map((a) => a.appid), [1, 3]);
  assert.deepEqual(filterApps(APPS, { ownerIds: new Set() }), []);
});

test('filterApps default hides excluded games and changes nothing else', () => {
  const apps = fxApps();
  const shown = filterApps(apps);
  assert.ok(shown.length > 0 && shown.every((a) => !a.excluded));
  assert.equal(shown.length, apps.filter((a) => !a.excluded).length);
  assert.equal(filterApps(apps, { excluded: 'show' }).length, apps.length);
  const only = filterApps(apps, { excluded: 'only' });
  assert.ok(only.length > 0 && only.every((a) => a.excluded));
  assert.equal(only.length + shown.length, apps.length);
  // Apps without the new fields (older cached libraries) behave as before.
  assert.deepEqual(filterApps(APPS), APPS);
});

test('matchesMultiplayer by store category', () => {
  const bg3 = catsFromAppDetails(DETAILS, 1086940), solo = catsFromAppDetails(DETAILS, 219890);
  assert.equal(matchesMultiplayer(solo, 'any'), true);
  assert.equal(matchesMultiplayer(undefined, 'any'), true);
  assert.equal(matchesMultiplayer(bg3, 'coop'), true);
  assert.equal(matchesMultiplayer(bg3, 'onecopy'), false, 'online and LAN co-op need a copy each');
  assert.equal(matchesMultiplayer(bg3, 'multi'), true);
  assert.equal(matchesMultiplayer(solo, 'multi'), false);
  assert.equal(matchesMultiplayer([2, 1, 9], 'coop'), true, 'plain co-op with no place (Borderlands 2)');
  assert.equal(matchesMultiplayer([36], 'coop'), false, 'online PvP is not co-op');
  assert.equal(matchesMultiplayer([37], 'onecopy'), true, 'split screen PvP');
  assert.equal(matchesMultiplayer([2, 44], 'onecopy'), true, 'Remote Play Together');
  assert.equal(matchesMultiplayer([2, 44], 'multi'), false, 'Remote Play Together alone is not multiplayer');
  assert.equal(matchesMultiplayer([36], 'multi'), true);
  assert.equal(matchesMultiplayer([44], ['coop', 'onecopy']), true, 'several: any of them');
  assert.equal(matchesMultiplayer([2], ['coop', 'onecopy']), false);
  assert.equal(matchesMultiplayer(undefined, []), true, 'none checked: no filter');
  assert.equal(matchesMultiplayer(undefined, new Set(['any'])), true);
  assert.equal(matchesMultiplayer(null, 'multi'), false, 'no store data');
  assert.equal(matchesMultiplayer(undefined, 'multi'), false, 'not looked up yet');
});

test('filterApps multiplayer leaves out games with unknown categories', () => {
  const cats = { 1: [1, 38], 2: [2], 3: null };  // 4 not looked up yet
  const catsOf = (id) => cats[id];
  assert.deepEqual(filterApps(APPS, { multiplayer: 'multi', catsOf }).map((a) => a.appid), [1]);
  assert.deepEqual(filterApps(APPS, { multiplayer: 'any', catsOf }), APPS);
  assert.deepEqual(filterApps(APPS, { multiplayer: 'coop' }), [], 'no categories known');
  assert.deepEqual(needsCategories(APPS, catsOf), [4]);
  const more = { ...cats, 2: [44] };
  assert.deepEqual(filterApps(APPS, { multiplayer: new Set(['coop', 'onecopy']), catsOf: (id) => more[id] }).map((a) => a.appid), [1, 2],
    'checked rows add up');
});

test('multiplayerCandidates keeps matches and games still waiting for categories', () => {
  const cats = { 1: [1, 38], 2: [2], 3: null };  // 4 not looked up yet
  const catsOf = (id) => cats[id];
  assert.deepEqual(multiplayerCandidates(APPS, { multiplayer: 'multi', catsOf }).map((a) => a.appid), [1, 4]);
  assert.deepEqual(multiplayerCandidates(APPS, { multiplayer: 'multi', catsOf, mode: 'eq', n: 1 }).map((a) => a.appid), [4],
    'other filters still apply');
  assert.deepEqual(multiplayerCandidates(APPS, { catsOf }), APPS, 'no multiplayer filter: every shown game');
});

test('filterApps played filter uses the signed-in user\'s history', () => {
  const apps = fxApps();
  const played = filterApps(apps, { played: 'played', excluded: 'show' }).map((a) => a.appid);
  const never = filterApps(apps, { played: 'never', excluded: 'show' }).map((a) => a.appid);
  assert.ok(played.includes(2073850) && !never.includes(2073850));
  assert.ok(never.includes(208650) && !played.includes(208650));
  assert.equal(played.length + never.length, apps.length);
  assert.deepEqual(filterApps(APPS, { played: 'never' }), APPS, 'missing data counts as never played');
});

test('isNew', () => {
  const now = Date.UTC(2026, 11, 15);
  const day = 86_400_000;
  assert.equal(isNew({ acquiredAt: now - day }, { now }), true);
  assert.equal(isNew({ acquiredAt: now - (NEW_DAYS * day - 1) }, { now }), true);
  assert.equal(isNew({ acquiredAt: now - NEW_DAYS * day }, { now }), false);
  assert.equal(isNew({ acquiredAt: now - 3 * day }, { now, days: 2 }), false);
  assert.equal(isNew({ acquiredAt: null }, { now }), false);
  assert.equal(isNew({}, { now }), false);
  assert.equal(isNew({ acquiredAt: now + day }, { now }), false, 'future dates are not new');
});

test('sortApps by date added, newest first, undated last', () => {
  const apps = [
    { appid: 1, name: 'A', copies: 1, acquiredAt: 100 },
    { appid: 2, name: 'B', copies: 1, acquiredAt: null },
    { appid: 3, name: 'C', copies: 1, acquiredAt: 300 },
  ];
  assert.deepEqual(sortApps(apps, { key: 'added', dir: -1 }).map((a) => a.appid), [3, 1, 2]);
  assert.deepEqual(sortApps(apps, { key: 'added', dir: 1 }).map((a) => a.appid), [1, 3, 2]);
});

test('sortApps by copies, name and size', () => {
  assert.deepEqual(sortApps(APPS).map((a) => a.appid), [1, 2, 3, 4]);
  assert.deepEqual(sortApps(APPS, { key: 'name', dir: -1 }).map((a) => a.appid), [4, 3, 2, 1]);
  const sizes = { 1: { gb: 50 }, 2: { gb: null }, 4: { gb: 2 } };
  const sizeOf = (id) => sizes[id];
  assert.deepEqual(sortApps(APPS, { key: 'size', dir: 1, sizeOf }).map((a) => a.appid), [4, 1, 2, 3]);
  assert.deepEqual(sortApps(APPS, { key: 'size', dir: -1, sizeOf }).map((a) => a.appid), [1, 4, 2, 3]);
});

test('copySummary and ownerCounts', () => {
  assert.deepEqual(copySummary(APPS), { all: 4, one: 2, two: 1, threePlus: 1 });
  assert.deepEqual(ownerCounts(APPS), { [ME]: 3, [SIS]: 2, [DAD]: 2 });
});

test('copySummary and ownerCounts leave out excluded games unless asked', () => {
  const apps = [...APPS, { appid: 9, name: 'Free', copies: 2, ownerIds: [ME, DAD], owners: ['T', 'Dad'], excluded: true }];
  assert.deepEqual(copySummary(apps), copySummary(APPS));
  assert.deepEqual(ownerCounts(apps), ownerCounts(APPS));
  assert.equal(copySummary(apps, { excluded: 'show' }).two, 2);
  assert.equal(ownerCounts(apps, { excluded: 'show' })[DAD], 3);
  assert.deepEqual(copySummary(apps, { excluded: 'only' }), { all: 1, one: 0, two: 1, threePlus: 0 });
  assert.deepEqual(ownerCounts(apps, { excluded: 'only' }), { [ME]: 1, [DAD]: 1 });
});

// ---------------------------------------------------------------- picker
function fakeSizes(map) {
  const cache = {};
  const looked = [];
  return {
    looked,
    known: (id) => cache[id],
    lookup: async (id) => { looked.push(id); cache[id] = { gb: map[id] ?? null }; return cache[id].gb; },
  };
}

test('pickRandomApp without a limit makes no lookups', async () => {
  const sizes = fakeSizes({});
  const r = await pickRandomApp(APPS, { sizes, random: () => 0.6 });
  assert.equal(r.app.appid, 3);
  assert.equal(sizes.looked.length, 0);
});

test('pickRandomApp with a limit only returns games that fit, fairly', async () => {
  const map = { 1: 50, 2: 3, 3: null, 4: 4 };
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const r = await pickRandomApp(APPS, { maxGb: 5, sizes: fakeSizes(map) });
    seen.add(r.app.appid);
  }
  assert.deepEqual([...seen].sort(), [2, 4]);
  const withUnknown = new Set();
  for (let i = 0; i < 200; i++) {
    withUnknown.add((await pickRandomApp(APPS, { maxGb: 5, allowUnknown: true, sizes: fakeSizes(map) })).app.appid);
  }
  assert.deepEqual([...withUnknown].sort(), [2, 3, 4]);
});

test('pickRandomApp never picks excluded games', async () => {
  const apps = fxApps();
  for (let i = 0; i < 200; i++) {
    const r = await pickRandomApp(apps, { sizes: fakeSizes({}) });
    assert.equal(r.app.excluded, false);
  }
  const onlyExcluded = apps.filter((a) => a.excluded);
  assert.equal((await pickRandomApp(onlyExcluded, { sizes: fakeSizes({}) })).reason, 'empty');
});

test('pickRandomApp reports none-fit, empty and lookup-limit', async () => {
  assert.equal((await pickRandomApp([], { maxGb: 5, sizes: fakeSizes({}) })).reason, 'empty');
  assert.equal((await pickRandomApp(APPS, { maxGb: 1, sizes: fakeSizes({ 1: 9, 2: 9, 3: 9, 4: 9 }) })).reason, 'none-fit');
  const r = await pickRandomApp(APPS, { maxGb: 1, maxLookups: 2, sizes: fakeSizes({ 1: 9, 2: 9, 3: 9, 4: 9 }) });
  assert.equal(r.reason, 'lookup-limit');
  assert.equal(r.lookups, 2);
});

// ---------------------------------------------------------------- csv
const CSV_HEADER = 'App ID,Game,Copies,Listed size (GB),Owned by,Date added,Your playtime (hours),Available,Why not available';

test('toCsv escapes and includes sizes', () => {
  const apps = [{ appid: 5, name: 'Say "Hi", World', copies: 1, ownerIds: [ME], owners: ['T'] }];
  assert.equal(toCsv(apps, () => ({ gb: 1.26 })),
    `${CSV_HEADER}\n5,"Say ""Hi"", World",1,1.3,"T",,,Yes,`);
});

test('toCsv keeps text fields from running as spreadsheet formulas', () => {
  const apps = [{ appid: 7, name: '-Minus', copies: 2, ownerIds: [ME, SIS], owners: ['=HYPERLINK("x")', 'Sis'] }];
  assert.equal(toCsv(apps), `${CSV_HEADER}\n7,"'-Minus",2,,"'=HYPERLINK(""x""); Sis",,,Yes,`);
  for (const lead of ['+', '@', '\t', '\r']) {
    assert.ok(toCsv([{ ...apps[0], name: `${lead}x`, owners: ['T'] }]).includes(`"'${lead}x"`), JSON.stringify(lead));
  }
  assert.ok(toCsv([{ ...apps[0], name: 'Mid = fine', owners: ['T'] }]).includes('"Mid = fine"'));
});

test('toCsv adds date and playtime, and excluded games only when asked', () => {
  const apps = [
    { appid: 1, name: 'A', copies: 2, ownerIds: [ME, SIS], owners: ['T', 'Sis'],
      acquiredAt: Date.UTC(2026, 11, 11, 1), playtimeMin: 125, excluded: false },
    { appid: 2, name: 'B', copies: 1, ownerIds: [ME], owners: ['T'],
      acquiredAt: Date.UTC(2023, 11, 8), playtimeMin: 0, excluded: true, excludeReason: 'Free to play' },
  ];
  assert.equal(toCsv(apps), `${CSV_HEADER}\n1,"A",2,,"T; Sis",2026-12-11,2.1,Yes,`);
  assert.equal(toCsv(apps, undefined, { excluded: 'show' }),
    `${CSV_HEADER}\n1,"A",2,,"T; Sis",2026-12-11,2.1,Yes,\n2,"B",1,,"T",2023-12-08,0,No,"Free to play"`);
  assert.equal(toCsv(apps, undefined, { excluded: 'only' }),
    `${CSV_HEADER}\n2,"B",1,,"T",2023-12-08,0,No,"Free to play"`);
});

// ---------------------------------------------------------------- store badge
test('familyStatusFor finds a game and its owners', () => {
  const lib = { apps: APPS };
  assert.deepEqual(familyStatusFor(lib, '2'), { name: 'Bravo', copies: 2, owners: ['T', 'Sis'], excluded: false, excludeReason: null });
  assert.equal(familyStatusFor(lib, 999), null, 'not in the library (DLC, for example)');
  assert.equal(familyStatusFor(null, 1), null);
  const apps = fxApps();
  const ex = apps.find((a) => a.excluded);
  assert.equal(familyStatusFor({ apps }, ex.appid).excludeReason, ex.excludeReason);
});

test('familyBadgeText', () => {
  assert.equal(familyBadgeText({ copies: 2, owners: ['Ana', 'Ben'], excluded: false }), '2 copies (Ana, Ben)');
  assert.equal(familyBadgeText({ copies: 1, owners: ['Ana'], excluded: false }), '1 copy (Ana)');
  assert.equal(familyBadgeText({ copies: 1, owners: ['Ana'], excluded: true, excludeReason: 'Nope' }), 'Nope');
  assert.equal(familyBadgeText({ copies: 0, owners: [], excluded: false }), '');
  assert.equal(familyBadgeText(null), '');
});

test('bundleBadge gives a copy range and a line per item', () => {
  const lib = { apps: [...APPS, { appid: 5, name: 'Echo', copies: 2, ownerIds: [ME], owners: ['T'], excluded: true, excludeReason: 'Nope' }] };
  const b = bundleBadge(lib, [{ appid: 1 }, { appid: 3 }, { appid: 5 }, { appid: 99, name: 'Alpha Season Pass' }]);
  assert.equal(b.tag, '1–3 copies');
  assert.deepEqual(b.lines, [
    'Alpha: 3 copies (T, Sis, Dad)', 'Charlie: 1 copy (Dad)', 'Echo: Nope', 'Alpha Season Pass: not counted', DLC_NOTE,
  ]);
  assert.equal(bundleBadge(lib, [{ appid: 3 }, { appid: 4 }]).tag, '1 copy', 'same count for all');
  assert.deepEqual(bundleBadge(lib, [{ appid: 2 }]).lines, ['Bravo: 2 copies (T, Sis)'], 'no DLC note when everything is counted');
  assert.equal(bundleBadge(lib, [{ appid: 99 }, { appid: 5 }]), null, 'nothing counted');
  assert.equal(bundleBadge(null, [{ appid: 1 }]), null);
});

test('newSince lists games that joined after the mark, newest first', () => {
  const t = 1_700_000_000_000;
  const apps = [
    { appid: 1, name: 'Old', acquiredAt: t - 1000, excluded: false },
    { appid: 2, name: 'At the mark', acquiredAt: t, excluded: false },
    { appid: 3, name: 'Newer', acquiredAt: t + 5000, excluded: false },
    { appid: 4, name: 'Newest', acquiredAt: t + 9000, excluded: false },
    { appid: 5, name: 'Free', acquiredAt: t + 9000, excluded: true },
    { appid: 6, name: 'No date', acquiredAt: null, excluded: false },
  ];
  assert.deepEqual(newSince(apps, t).map((a) => a.appid), [4, 3], "can't-borrow games and undated ones are left out");
  assert.deepEqual(newSince(apps, null), [], 'first visit: nothing is new');
  assert.deepEqual(newSince(apps, 0), []);
  assert.deepEqual(newSince(apps, t + 9000), []);
});

test('newSince works on a live response', () => {
  const apps = fxApps();
  const mark = seenMark(apps);
  assert.ok(mark > 0);
  assert.deepEqual(newSince(apps, mark), [], 'nothing is newer than the newest');
  const newest = apps.filter((a) => !a.excluded && a.acquiredAt === mark);
  assert.deepEqual(newSince(apps, mark - 1).map((a) => a.appid).sort(), newest.map((a) => a.appid).sort());
});

test('seenMark is the newest date, or null', () => {
  assert.equal(seenMark([{ acquiredAt: 5 }, { acquiredAt: null }, { acquiredAt: 9 }, {}]), 9);
  assert.equal(seenMark([{ acquiredAt: null }]), null);
  assert.equal(seenMark([]), null);
});

test('badgeText', () => {
  assert.equal(badgeText(0), '');
  assert.equal(badgeText(-2), '');
  assert.equal(badgeText(undefined), '');
  assert.equal(badgeText(3), '3');
  assert.equal(badgeText(99), '99');
  assert.equal(badgeText(100), '99+');
});

test('filterApps keeps only the given appids', () => {
  const apps = [
    { appid: 1, name: 'A', copies: 1, ownerIds: [], excluded: false },
    { appid: 2, name: 'B', copies: 3, ownerIds: [], excluded: false },
    { appid: 3, name: 'C', copies: 2, ownerIds: [], excluded: true },
  ];
  assert.deepEqual(filterApps(apps, { appids: new Set([1, 3]) }).map((a) => a.appid), [1]);
  assert.deepEqual(filterApps(apps, { appids: [2], mode: 'gte', n: 2 }).map((a) => a.appid), [2]);
  assert.deepEqual(filterApps(apps, { appids: null }).map((a) => a.appid), [1, 2]);
});
