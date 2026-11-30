import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

test('worker reports failed asset requests without query values', async () => {
  const code = await readFile(new URL('./nettrace.js', import.meta.url), 'utf8');
  const messages = [];
  class FakeChannel { postMessage(value) { messages.push(value); } }
  class FakeXHR {
    open() {}
    send() {}
    addEventListener() {}
  }
  const scope = {
    location: { href: 'http://127.0.0.1:4186/stub.js' },
    XMLHttpRequest: FakeXHR,
    fetch: async () => ({ status: 403 })
  };
  runInNewContext(code, { globalThis: scope, BroadcastChannel: FakeChannel, URL, console });
  await scope.fetch('https://assetdelivery.roblox.com/v1/asset?id=private-value');
  assert.deepEqual(messages, ['Network GET assetdelivery.roblox.com/v1/asset: HTTP 403']);
});

test('observed event and screenshot uploads never reach Roblox', async () => {
  const code = await readFile(new URL('./nettrace.js', import.meta.url), 'utf8');
  const calls = [];
  class FakeXHR { open(method, url) { this.url = url; } send() {} addEventListener() {} }
  const scope = {
    location: { href: 'http://127.0.0.1:4188/stub.js', origin: 'http://127.0.0.1:4188' },
    XMLHttpRequest: FakeXHR,
    fetch: async url => { calls.push(url); return new Response(null, { status: 200 }); }
  };
  runInNewContext(code, { globalThis: scope, URL, Response, console });
  const response = await scope.fetch('https://apis.roblox.com/experience-signals-public/v1/events/single', { method: 'POST' });
  assert.equal(response.status, 204);
  assert.equal(calls.length, 0);
  const xhr = new FakeXHR();
  xhr.open('POST', 'https://apis.roblox.com/rm3-evidence-filter/v1/upload-screenshot');
  assert.equal(xhr.url, 'http://127.0.0.1:4188/api/proxy/discard');
});
