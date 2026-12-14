/* Family Library Tools for Steam: read the signed-in Steam session from the steamLoginSecure cookie.
 * The token is only held in memory by the caller and only sent to Steam. */
import { parseLoginValue } from './core/index.js';

export async function readCookieSession() {
  for (const url of ['https://store.steampowered.com/', 'https://steamcommunity.com/']) {
    try {
      const c = await chrome.cookies.get({ url, name: 'steamLoginSecure' });
      const s = c && parseLoginValue(c.value);
      if (s) return s;
    } catch (_) { /* try next */ }
  }
  return null;
}
