// Dev-only: runs the real /sync relay (worker/src/index.js + the SyncList Durable Object) locally with
// `wrangler dev --local` (Miniflare) for the sync e2e. A throwaway config home is used, so wrangler never reads or
// needs a Cloudflare login, and nothing is deployed. Set WRANGLER_BIN if wrangler isn't on the usual path.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { REPO } from './build-site.mjs';

export async function startRelay(allowedOrigin, { port = 8700 + Math.floor(Math.random() * 80), vars = {} } = {}) {
  const bin = [process.env.WRANGLER_BIN, join(homedir(), '.local/bin/wrangler'), join(REPO, 'node_modules/.bin/wrangler')].find((p) => p && existsSync(p));
  if (!bin) throw new Error('wrangler not found (set WRANGLER_BIN)');
  const tmp = mkdtempSync(join(tmpdir(), 'hwh-relay-'));
  const cfg = join(tmp, 'wrangler.toml');
  writeFileSync(cfg, [
    'name = "hwh-sync-e2e"', `main = ${JSON.stringify(join(REPO, 'worker/src/index.js'))}`, 'compatibility_date = "2026-11-01"',
    '[vars]', `ALLOWED_ORIGIN = "${allowedOrigin}"`, 'SYNC_RATE_LIMIT = "2000"', ...Object.entries(vars).map(([k, v]) => `${k} = "${v}"`),
    '[[durable_objects.bindings]]', 'name = "SYNC_LISTS"', 'class_name = "SyncList"',
    '[[migrations]]', 'tag = "v1"', 'new_sqlite_classes = ["SyncList"]', '',
  ].join('\n'));
  const env = { ...process.env, XDG_CONFIG_HOME: join(tmp, 'cfg'), WRANGLER_SEND_METRICS: 'false', CI: '1', NO_COLOR: '1' };
  for (const k of Object.keys(env)) if (/^CLOUDFLARE_|^CF_/.test(k)) delete env[k];
  const child = spawn(bin, ['dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(port + 1000), '--persist-to', join(tmp, 'persist'), '-c', cfg, '--show-interactive-dev-session=false'], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const killAll = () => { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ } };
  process.on('exit', killAll);
  let log = '';
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`relay did not start:\n${log}`)), 60000);
    const on = (d) => { log += d; if (/Ready on/.test(log)) { clearTimeout(t); res(); } };
    child.stdout.on('data', on); child.stderr.on('data', on);
    child.on('exit', (c) => { clearTimeout(t); rej(new Error(`wrangler exited ${c}:\n${log}`)); });
  });
  return { base: `http://127.0.0.1:${port}`, persist: join(tmp, 'persist'), stop: killAll };
}

/** Sends the app's calls to the production Worker origin's /sync/* to the local relay instead. `net.offline` = no network. */
export async function routeSync(ctx, relay, net = { offline: false }) {
  await ctx.route('https://recipe-link-fetch.tommyjarvis.workers.dev/sync/**', async (route) => {
    if (net.offline) { await route.abort('internetdisconnected'); return; }
    const u = new URL(route.request().url());
    try {
      const res = await route.fetch({ url: `${relay.base}${u.pathname}${u.search}` });
      await route.fulfill({ response: res });
    } catch { await route.abort('failed'); }
  });
  return net;
}
