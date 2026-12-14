import { ApiError } from './errors.js';

/**
 * @typedef {object} HttpAdapter
 * @property {(url: string) => Promise<any>} fetchJson  GET a URL and parse JSON. Throws ApiError on non-2xx.
 * @property {(url: string) => Promise<string>} fetchText GET a URL as text. Throws ApiError on non-2xx.
 */

/**
 * Default adapter built on fetch(). Works in browser extensions (with host permissions),
 * Node 18+, and any environment with a fetch implementation.
 * Hosts that need a different transport (for example a Millennium backend call to get
 * around CORS) can pass their own adapter with the same two functions instead.
 *
 * @param {typeof fetch} [fetchImpl]
 * @returns {HttpAdapter}
 */
export function createFetchAdapter(fetchImpl = globalThis.fetch.bind(globalThis)) {
  async function get(url) {
    const res = await fetchImpl(url, { credentials: 'omit' });
    if (!res.ok) {
      let path = url;
      try { path = new URL(url).pathname; } catch (_) { /* keep url */ }
      throw new ApiError(`Steam returned HTTP ${res.status} for ${path}.`, res.status);
    }
    return res;
  }
  return {
    fetchJson: async (url) => (await get(url)).json(),
    fetchText: async (url) => (await get(url)).text(),
  };
}
