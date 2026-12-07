// v0.5.0 M13: pairing (a #pair link, Scan, or Share list) always requires the household passphrase first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

function fn(src, name) {
  const re = new RegExp(String.raw`(?:async )?function ${name}\s*\([^)]*\)\s*\{`);
  const m = re.exec(src);
  assert.ok(m, `${name} is defined`);
  let i = m.index + m[0].length, depth = 1;
  while (i < src.length && depth) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') depth -= 1;
    i += 1;
  }
  return src.slice(m.index, i);
}

test('M13: every pairing entry point requires unlock; a #pair hash is cleared immediately and held only in memory', () => {
  const src = read('src/app.js');
  assert.ok(!/\bpendingPair\b/.test(src), 'the old pendingPair name is gone; the hold is heldPair (memory only)');
  assert.match(src, /let heldPair = null;[\s\S]*in-memory only/);
  assert.ok(!/localStorage\.(setItem|getItem)\([^)]*heldPair/.test(src));
  assert.ok(!/sessionStorage\.(setItem|getItem)\([^)]*heldPair/.test(src));
  assert.ok(!/indexedDB[^\n]*heldPair|heldPair[^\n]*indexedDB/.test(src));

  const take = fn(src, 'takePairHash');
  const replaceAt = take.indexOf('history.replaceState');
  const parseAt = take.indexOf('parsePairing');
  assert.ok(replaceAt >= 0 && parseAt > replaceAt, 'takePairHash clears the URL (replaceState) before it parses or holds the pairing');
  assert.match(take, /heldPair = p/);
  assert.ok(!/localStorage|sessionStorage|indexedDB/.test(take));

  const join = fn(src, 'offerJoin');
  assert.match(join, /requireUnlock\(\s*'join'\s*\)/, 'offerJoin requires unlock before the confirm or sync.join');
  const joinCall = join.indexOf("requireUnlock('join')");
  const confirmAt = join.indexOf('confirmDialog');
  const syncJoin = join.indexOf('sync.join');
  assert.ok(joinCall < confirmAt && confirmAt < syncJoin, 'unlock, then confirm, then join');
  assert.match(join, /initial:\s*'cancel'/, 'Cancel is the default focus on the join confirm');
  assert.match(join, /heldPair = null/, 'a cancelled or failed unlock discards the held hash');

  const share = fn(src, 'openShare');
  assert.match(share, /requireUnlock\(\s*'share'\s*\)/);
  assert.ok(share.indexOf("requireUnlock('share')") < share.indexOf('sync.share()'), 'openShare unlocks before any QR is generated');

  const rekey = fn(src, 'rekeyFlow');
  assert.match(rekey, /requireUnlock\(\s*'share'\s*\)/);
  assert.ok(rekey.indexOf("requireUnlock('share')") < rekey.indexOf('sync.rekey()'));

  const scan = fn(src, 'onScannedQr');
  assert.match(scan, /offerJoin\(p\)/, 'a scanned pairing QR goes through offerJoin (which requires unlock)');

  const openScan = fn(src, 'openScan');
  assert.match(openScan, /if\s*\(\s*!feed\s*\)/, 'Scan itself still refuses to open the camera while locked');

  const html = read('index.html');
  assert.match(html, /id="pair-unlock-sheet"/);
  assert.match(html, /id="pair-unlock-cancel"/);
  assert.match(html, /id="pair-unlock-pass"/);
});
