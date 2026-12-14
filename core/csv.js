/**
 * CSV of the whole library, most copies first.
 * @param {import('./family-api.js').FamilyApp[]} apps
 * @param {(appid: number) => (import('./sizes.js').SizeEntry|undefined)} [sizeOf]
 */
export function toCsv(apps, sizeOf = () => undefined) {
  const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const header = ['App ID', 'Game', 'Copies', 'Listed size (GB)', 'Owned by'].join(',');
  const rows = apps
    .slice()
    .sort((a, b) => b.copies - a.copies || a.name.localeCompare(b.name))
    .map((a) => {
      const e = sizeOf(a.appid);
      const gb = e && e.gb !== null ? Math.round(e.gb * 10) / 10 : '';
      return [a.appid, q(a.name), a.copies, gb, q(a.owners.join('; '))].join(',');
    });
  return [header, ...rows].join('\n');
}
