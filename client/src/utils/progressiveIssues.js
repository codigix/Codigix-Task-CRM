/**
 * Loads the work-item list in pages and hands each growing result to `onData` as soon as it arrives,
 * so a screen can draw the first tickets straight away instead of waiting for the whole list.
 * A newer call cancels an older one that is still loading, so stale data never overwrites fresh data.
 */
let latest = 0;
const FIRST = 250;   // small first page: shows quickly
const NEXT = 1000;   // later pages: fewer round trips

export async function loadIssuesProgressively(apiBase, onData, { extra = '' } = {}) {
  const mine = ++latest;
  let all = [];
  let offset = 0;
  let size = FIRST;
  for (;;) {
    const res = await fetch(`${apiBase}/it-kanban/issues?limit=${size}&offset=${offset}&_t=${Date.now()}${extra}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Failed to load work items');
    const rows = await res.json();
    if (mine !== latest) return; // a newer load started
    const list = Array.isArray(rows) ? rows : [];
    all = offset === 0 ? list : all.concat(list);
    onData(all, { done: list.length < size });
    if (list.length < size) return;
    offset += size;
    size = NEXT;
  }
}
