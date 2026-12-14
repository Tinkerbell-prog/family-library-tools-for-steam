/**
 * @typedef {object} Session
 * @property {string} steamid  The signed-in account's SteamID64.
 * @property {string} token    Steam web access token (a JWT).
 */

const JWT_RE = /ey[AJ][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;

function decodeBase64Url(part) {
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  return atob(padded);
}

/**
 * Turn a steamLoginSecure cookie value ("<steamid64>||<jwt>", usually URL-encoded),
 * or a bare access token, into a Session. Returns null if nothing usable is found.
 *
 * @param {string} raw
 * @returns {Session | null}
 */
export function parseLoginValue(raw) {
  let v = String(raw ?? '').trim();
  try { v = decodeURIComponent(v); } catch (_) { /* already decoded */ }
  const token = (v.match(JWT_RE) || [])[0];
  if (!token) return null;
  let steamid = (v.match(/^(\d{17})\|\|/) || [])[1];
  if (!steamid) {
    try { steamid = JSON.parse(decodeBase64Url(token.split('.')[1])).sub; } catch (_) { return null; }
  }
  if (!/^\d{17}$/.test(String(steamid))) return null;
  return { steamid: String(steamid), token };
}

/**
 * Read the expiry (seconds since epoch) from an access token, or null.
 * @param {string} token
 */
export function tokenExpiry(token) {
  try {
    const exp = JSON.parse(decodeBase64Url(token.split('.')[1])).exp;
    return Number.isFinite(exp) ? exp : null;
  } catch (_) { return null; }
}
