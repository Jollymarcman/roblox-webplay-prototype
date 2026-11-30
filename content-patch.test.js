import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

test('observed gameplay APIs are rewritten and event uploads discarded', async () => {
  const code = await readFile(new URL('./content-patch.js', import.meta.url), 'utf8');
  const fetched = [];
  class FakeXHR { open(method, url) { this.method = method; this.url = url; } }
  const scope = {
    location: { href: 'http://127.0.0.1:4186/stub.js', origin: 'http://127.0.0.1:4186' },
    XMLHttpRequest: FakeXHR,
    Request,
    fetch: async input => { fetched.push(input); return { status: 200 }; }
  };
  runInNewContext(code, { globalThis: scope, URL, Request });
  const asset = new FakeXHR();
  asset.open('POST', 'https://assetdelivery.roblox.com/v3/assets/batch');
  assert.equal(asset.url, 'http://127.0.0.1:4186/api/proxy/asset-batch');
  const profile = new FakeXHR();
  profile.open('POST', 'https://apis.roblox.com/user-profile-api/v1/user/profiles/get-profiles');
  assert.equal(profile.url, 'http://127.0.0.1:4186/api/proxy/profiles');
  const other = new FakeXHR();
  other.open('POST', 'https://assetdelivery.roblox.com/v3/assets/other');
  assert.equal(other.url, 'https://assetdelivery.roblox.com/v3/assets/other');
  const get = new FakeXHR();
  get.open('GET', 'https://assetdelivery.roblox.com/v3/assets/batch');
  assert.equal(get.url, 'https://assetdelivery.roblox.com/v3/assets/batch');
  const universe = new FakeXHR();
  universe.open('GET', 'https://apis.roblox.com/universes/v1/places/189707/universe');
  assert.equal(universe.url, 'http://127.0.0.1:4186/api/proxy/universes/v1/places/189707/universe');
  const event = new FakeXHR();
  event.open('POST', 'https://apis.roblox.com/experience-signals-public/v1/events/single');
  assert.equal(event.url, 'http://127.0.0.1:4186/api/proxy/discard');
  await scope.fetch('https://assetdelivery.roblox.com/v3/assets/batch', { method: 'POST', body: '{}' });
  assert.equal(fetched[0], 'http://127.0.0.1:4186/api/proxy/asset-batch');
  const request = new Request('https://apis.roblox.com/user-profile-api/v1/user/profiles/get-profiles', { method: 'POST', body: '{}' });
  await scope.fetch(request);
  assert.equal(fetched[1].url, 'http://127.0.0.1:4186/api/proxy/profiles');
  assert.equal(await fetched[1].text(), '{}');
});
