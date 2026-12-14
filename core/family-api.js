import { NotInFamilyError } from './errors.js';

export const FAMILY_API = 'https://api.steampowered.com/IFamilyGroupsService';

/**
 * @typedef {object} FamilyApp
 * @property {number}   appid
 * @property {string}   name
 * @property {number}   copies     Number of family members who own it (= licenses).
 * @property {string[]} ownerIds   SteamID64s of the owners.
 * @property {string[]} owners     Display names of the owners (same order as ownerIds).
 */

/**
 * @typedef {object} FamilyLibrary
 * @property {string}   groupName
 * @property {string}   groupId
 * @property {string[]} memberIds  Every member and owner SteamID64 seen.
 * @property {Record<string,string>} members  SteamID64 -> display name.
 * @property {FamilyApp[]} apps
 */

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decode HTML/XML character references in one pass (so "&amp;quot;" stays "&quot;"). */
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, ref) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      try { return String.fromCodePoint(code); } catch (_) { return whole; }
    }
    return NAMED_ENTITIES[ref.toLowerCase()] ?? whole;
  });
}

/**
 * Pull the persona name out of a steamcommunity.com profile XML document.
 * Steam HTML-escapes the name even inside CDATA (a quote arrives as &quot;), so decode it.
 */
export function parseProfileName(xml) {
  const s = String(xml ?? '');
  const m = s.match(/<steamID><!\[CDATA\[([\s\S]*?)\]\]><\/steamID>/) || s.match(/<steamID>([^<]*)<\/steamID>/);
  return m ? decodeEntities(m[1]).trim() : null;
}

/**
 * Client for Steam's (undocumented) family group endpoints.
 * @param {import('./http.js').HttpAdapter} http
 */
export function createFamilyClient(http) {
  async function call(method, params) {
    const qs = new URLSearchParams(params).toString();
    const json = await http.fetchJson(`${FAMILY_API}/${method}/v1/?${qs}`);
    return json?.response ?? {};
  }

  /** @param {import('./session.js').Session} session */
  async function getFamilyGroup(session) {
    const r = await call('GetFamilyGroupForUser', {
      access_token: session.token,
      steamid: session.steamid,
      include_family_group_response: 'true',
    });
    if (r.is_not_member_of_any_group || !r.family_groupid) throw new NotInFamilyError();
    return {
      groupId: String(r.family_groupid),
      name: r.family_group?.name || 'Steam Family',
      memberIds: (r.family_group?.members ?? []).map((m) => String(m.steamid)),
    };
  }

  /** @param {import('./session.js').Session} session @param {string} groupId */
  async function getSharedApps(session, groupId) {
    const r = await call('GetSharedLibraryApps', {
      access_token: session.token,
      family_groupid: groupId,
      include_own: 'true',
      include_excluded: 'false',
      include_free: 'false',
      include_non_games: 'false',
      language: 'english',
    });
    return r.apps ?? [];
  }

  /** Look up a display name; falls back to the SteamID64 if the profile can't be read. */
  async function getMemberName(steamid) {
    try {
      return parseProfileName(await http.fetchText(`https://steamcommunity.com/profiles/${steamid}/?xml=1`)) || steamid;
    } catch (_) { return steamid; }
  }

  /**
   * Load everything the UI needs in one go.
   * @param {import('./session.js').Session} session
   * @param {{ onProgress?: (step: 'family'|'library'|'names') => void }} [opts]
   * @returns {Promise<FamilyLibrary>}
   */
  async function loadLibrary(session, { onProgress } = {}) {
    onProgress?.('family');
    const group = await getFamilyGroup(session);

    onProgress?.('library');
    const rawApps = await getSharedApps(session, group.groupId);

    onProgress?.('names');
    const ids = new Set(group.memberIds);
    rawApps.forEach((a) => (a.owner_steamids ?? []).forEach((id) => ids.add(String(id))));
    const memberIds = [...ids];
    const members = Object.fromEntries(
      await Promise.all(memberIds.map(async (id) => [id, await getMemberName(id)])));

    const apps = rawApps.map((a) => {
      const ownerIds = (a.owner_steamids ?? []).map(String);
      return {
        appid: Number(a.appid),
        name: a.name || `App ${a.appid}`,
        copies: ownerIds.length,
        ownerIds,
        owners: ownerIds.map((id) => members[id] || id),
      };
    });

    return { groupName: group.name, groupId: group.groupId, memberIds, members, apps };
  }

  return { getFamilyGroup, getSharedApps, getMemberName, loadLibrary };
}
