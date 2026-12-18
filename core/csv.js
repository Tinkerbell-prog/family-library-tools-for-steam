import { byAvailability } from './filters.js';

/**
 * CSV of the library, most copies first. New columns go at the end so existing positions stay put.
 * @param {import('./family-api.js').FamilyApp[]} apps
 * @param {(appid: number) => (import('./sizes.js').SizeEntry|undefined)} [sizeOf]
 * @param {{ excluded?: import('./filters.js').ExcludedMode }} [opts]  Games that can't be borrowed: hide (default), show or only.
 */
export function toCsv(apps, sizeOf = () => undefined, { excluded = 'hide' } = {}) {
  // Text fields are quoted, and a leading = + - @ tab or CR gets a ' so spreadsheets don't run it as a
  // formula (member names are chosen by each member).
  const q = (s) => `"${String(s).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
  const header = [
    'App ID', 'Game', 'Copies', 'Listed size (GB)', 'Owned by',
    'Date added', 'Your playtime (hours)', 'Available', 'Why not available',
  ].join(',');
  const rows = byAvailability(apps, excluded)
    .slice()
    .sort((a, b) => b.copies - a.copies || a.name.localeCompare(b.name))
    .map((a) => {
      const e = sizeOf(a.appid);
      const gb = e && e.gb !== null ? Math.round(e.gb * 10) / 10 : '';
      const added = a.acquiredAt != null ? new Date(a.acquiredAt).toISOString().slice(0, 10) : '';
      const hours = a.playtimeMin != null ? Math.round(a.playtimeMin / 6) / 10 : '';
      return [
        a.appid, q(a.name), a.copies, gb, q(a.owners.join('; ')),
        added, hours, a.excluded ? 'No' : 'Yes', a.excluded ? q(a.excludeReason ?? '') : '',
      ].join(',');
    });
  return [header, ...rows].join('\n');
}
