// Beside Save in both product editors (WO-15): when search engines and AI assistants will read
// what is being saved. Visitors see a save at once; the built pages follow at the next update
// of the website, or the next morning while the nightly refresh runs (GET /api/team/pages-refresh).
import { api, $$ } from '../admin/api.js';

export const REFRESH_LINE = { night: 'Search engines see this from tomorrow.', update: 'Search engines see this at the next update.' };

/** Writes the line into every [data-pages-refresh] on the screen; without an answer the careful one stays. */
export async function pagesRefresh() {
  let nightly = false;
  try { nightly = (await api('/api/team/pages-refresh'))?.nightly === true; } catch { /* the careful line stays */ }
  for (const el of $$('[data-pages-refresh]')) el.textContent = nightly ? REFRESH_LINE.night : REFRESH_LINE.update;
}
