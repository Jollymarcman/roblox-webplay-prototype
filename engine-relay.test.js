import test from 'node:test';
import assert from 'node:assert/strict';
import { engineFileTarget } from './engine-relay.js';
import { createServer } from './server.js';
import { createSessionProxy } from './session-proxy.js';

test('engine relay accepts only versioned Roblox CDN files', () => {
  const base = '/api/engine-file/version-1ef59424f70d4932-RobloxWebClient/';
  assert.equal(engineFileTarget(base + 'WebClient.wasm'), 'https://setup.rbxcdn.com/webclient/version-1ef59424f70d4932-RobloxWebClient/WebClient.wasm');
  assert.equal(engineFileTarget(base + 'Content/fonts/My%20Font.ttf'), 'https://setup.rbxcdn.com/webclient/version-1ef59424f70d4932-RobloxWebClient/Content/fonts/My%20Font.ttf');
  for (const path of [base + '../secret', base + '%2e%2e/secret', base + 'x%3Furl=https%3A%2F%2Fevil.test', '/api/engine-file/latest/WebClient.js']) {
    assert.equal(engineFileTarget(path), false);
  }
  assert.equal(engineFileTarget('/api/other'), null);
});

test('opt-in engine relay streams CDN data without forwarding browser credentials', async () => {
  const seen = [];
  const server = createServer(
    async () => ({ version: 'test', clientVersionUpload: 'version-1ef59424f70d4932' }),
    async () => ({ allowed: false }),
    createSessionProxy(),
    { topGames: async () => [], searchGames: async () => [] },
    { engineFetch: async (url, init) => {
      seen.push({ url, init });
      if (url.endsWith('/WasmPlayer.js')) return new Response('e=="stub.js"&&Se==t', { status: 200, headers: { 'content-type': 'text/javascript' } });
      return new Response('engine-data', { status: 200, headers: { 'content-type': 'application/wasm', 'content-length': '11' } });
    } }
  ).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const config = await (await fetch(base + '/api/engine?relay=1')).json();
    assert.equal(config.base, base + '/api/engine-file/version-1ef59424f70d4932-RobloxWebClient');
    assert.equal((await fetch(config.base + '/WebClient.wasm')).status, 401);
    const setup = await fetch(base + '/api/session', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie: 'x'.repeat(80) }) });
    assert.equal(setup.status, 204);
    const reply = await fetch(config.base + '/WebClient.wasm', { headers: { Cookie: setup.headers.get('set-cookie').split(';')[0], Authorization: 'Bearer secret' } });
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get('content-type'), 'application/wasm');
    assert.equal(await reply.text(), 'engine-data');
    const loader = await fetch(config.base + '/WasmPlayer.js', { headers: { Cookie: setup.headers.get('set-cookie').split(';')[0] } });
    assert.equal(loader.status, 200);
    assert.equal(await loader.text(), 'e=="stub.js"&&!1');
    assert.equal(seen.length, 2);
    assert.equal(seen[0].init.headers['Accept-Encoding'], 'identity');
    assert.equal(seen[0].init.headers.Cookie, undefined);
    assert.equal((await fetch(base + '/api/engine-file/version-1ef59424f70d4932-RobloxWebClient/%2e%2e/secret')).status, 404);
  } finally { server.close(); }
});
