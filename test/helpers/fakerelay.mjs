// Test-only: an in-memory stand-in for the /sync/<listId> relay (same request/response shapes and rules as
// worker/src/sync.js, minus Durable Objects), plus a fetch() that talks to it. `offline` makes fetch throw.
export function fakeRelay({ maxRecords = 2000, maxBytes = 8 * 1024 * 1024, tombDays = 30, clock = () => Date.now() } = {}) {
  const lists = new Map();
  const relay = { lists, offline: false, calls: [], bodies: [] };
  const hash = (t) => `h:${t}`;
  const reply = (status, j) => ({ status, json: async () => j });
  relay.fetch = async (url, init = {}) => {
    if (relay.offline) throw new TypeError('Failed to fetch');
    const u = new URL(url);
    const id = /^\/sync\/([A-Za-z0-9_-]{22})$/.exec(u.pathname)?.[1];
    const method = init.method ?? 'GET';
    relay.calls.push(`${method} ${id}`);
    if (init.body) relay.bodies.push(String(init.body));
    if (!id) return reply(404, { error: 'not_found' });
    const tok = /^Bearer (.+)$/.exec(init.headers?.authorization ?? '')?.[1];
    let L = lists.get(id);
    if (!L) {
      if (method !== 'POST') return reply(404, { error: 'no_list' });
      L = { token: hash(tok), seq: 0, recs: new Map(), devs: new Set(), closed: false, purged: 0 };
      lists.set(id, L);
    }
    if (L.token !== hash(tok)) return reply(403, { error: 'bad_token' });
    if (L.closed) return reply(410, { error: 'list_closed' });
    L.devs.add(init.headers?.['x-sync-device']);
    const now = clock();
    const usage = () => ({ count: L.recs.size, bytes: [...L.recs.values()].reduce((n, r) => n + r.ct.length, 0) });
    if (method === 'GET') {
      const after = Number(u.searchParams.get('after')) || 0;
      const resync = after > 0 && after < L.purged;
      const from = resync ? 0 : after;
      const rows = [...L.recs.entries()].map(([k, r]) => ({ k, ...r })).filter((r) => r.seq > from).sort((a, b) => a.seq - b.seq);
      const page = rows.slice(0, 400);
      return reply(200, { head: L.seq, recs: page.map(({ k, rev, seq, ct, tomb }) => ({ k, rev, seq, ct, tomb })), next: page.length ? page[page.length - 1].seq : from, more: rows.length > 400, resync, devices: L.devs.size, ...usage() });
    }
    if (method === 'POST') {
      const body = JSON.parse(init.body);
      for (const [k, r] of L.recs) if (r.tomb && r.at < now - tombDays * 86400000) { L.recs.delete(k); L.purged = Math.max(L.purged, r.seq); }
      const u0 = usage();
      let add = 0; let bytes = 0;
      for (const r of body.recs) { const cur = L.recs.get(r.k); if (!cur) add += 1; bytes += r.ct.length - (cur ? cur.ct.length : 0); }
      if (u0.count + add > maxRecords || u0.bytes + bytes > maxBytes) return reply(413, { error: 'list_full', ...u0 });
      const results = [];
      for (const r of body.recs) {
        const cur = L.recs.get(r.k);
        const rev = cur ? cur.rev : 0;
        if (rev !== r.base) { results.push({ k: r.k, ok: false, rev, seq: cur?.seq ?? 0, ct: cur?.ct ?? null }); continue; }
        L.seq += 1;
        L.recs.set(r.k, { rev: rev + 1, seq: L.seq, ct: r.ct, tomb: !!r.tomb, at: now });
        results.push({ k: r.k, ok: true, rev: rev + 1, seq: L.seq });
      }
      return reply(200, { head: L.seq, results, devices: L.devs.size, ...usage() });
    }
    if (method === 'DELETE') { L.recs.clear(); L.closed = true; return reply(200, { closed: true }); }
    return reply(405, { error: 'method_not_allowed' });
  };
  return relay;
}
