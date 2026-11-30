import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

test('worker patch rewrites only supported gamejoin POSTs', async () => {
  const code = await readFile(new URL('./join-patch.js', import.meta.url), 'utf8');
  class FakeXHR {
    open(method, url) { this.method = method; this.url = url; }
    send() {}
    addEventListener() {}
  }
  runInNewContext(code, {
    globalThis: { XMLHttpRequest: FakeXHR, location: { href: 'http://127.0.0.1:4186/stub.js', origin: 'http://127.0.0.1:4186' } },
    URL, WeakMap, Set, String, console
  });
  const join = new FakeXHR();
  join.open('POST', 'https://gamejoin.roblox.com/v1/join-game');
  assert.equal(join.url, 'http://127.0.0.1:4186/api/join/v1/join-game');
  const other = new FakeXHR();
  other.open('GET', 'https://gamejoin.roblox.com/v1/join-game');
  assert.equal(other.url, 'https://gamejoin.roblox.com/v1/join-game');
  const unknown = new FakeXHR();
  unknown.open('POST', 'https://gamejoin.roblox.com/v1/other');
  assert.equal(unknown.url, 'https://gamejoin.roblox.com/v1/other');
});
