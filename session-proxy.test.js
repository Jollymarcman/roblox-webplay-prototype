import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from './server.js';
import { createSessionProxy, patchJoinResponse, joinRouteState } from './session-proxy.js';

test('join response route patch preserves unapproved responses', () => {
  const denied = JSON.stringify({ status: 12, joinScript: '{}' });
  assert.equal(patchJoinResponse(denied), denied);
  assert.equal(joinRouteState(denied, denied), 'join-not-approved');
  const approved = JSON.stringify({ status: 2, joinScript: JSON.stringify({
    UdmuxEndpoints: [{ Address: '10.0.0.33' }], MachineAddress: '10.1.2.3',
    NetStackPort: 443, NetStackTokenValue: '00112233445566778899aabbccddeeff'
  }) });
  const patched = JSON.parse(patchJoinResponse(approved));
  assert.equal(joinRouteState(approved, JSON.stringify(patched)), 'browser-route-generated');
  const supplied = JSON.stringify({ status: 2, joinScript: { gameFqdn: 'redacted.example' } });
  assert.equal(joinRouteState(supplied, supplied), 'browser-route-supplied');
  const incomplete = JSON.stringify({ status: 2, joinScript: {} });
  assert.equal(joinRouteState(incomplete, incomplete), 'missing-or-invalid-route-fields');
  assert.match(JSON.parse(patched.joinScript).gameFqdn, /^00112233445566778899aabbccddeeff-0a010203-01bb\.0a000022\.qdmux\.roblox\.com$/);
});

test('local alt session forwards only allowed joins and expires', async () => {
  let time = 0;
  const calls = [];
  const authCalls = [];
  const upstream = async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) return new Response('', { status: 403, headers: { 'x-csrf-token': 'test-csrf' } });
    return new Response(JSON.stringify({ status: 12 }), { status: 200 });
  };
  const authUpstream = async (url, options) => {
    authCalls.push({ url, options });
    return new Response(JSON.stringify({ id: 123456, name: 'private-alt-name' }), { status: 200 });
  };
  const server = createServer(async () => ({ version: 'test', clientVersionUpload: 'version-1ef59424f70d4932' }), async () => ({ status: 405, allowed: false }), createSessionProxy({ fetchImpl: upstream, authFetchImpl: authUpstream, now: () => time })).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const origin = { Origin: base };
  const secret = 'x'.repeat(80);
  try {
    assert.equal((await fetch(base + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify({ cookie: secret }) })).status, 403);
    const setup = await fetch(base + '/api/session', { method: 'POST', headers: { ...origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie: secret }) });
    assert.equal(setup.status, 204);
    assert.match(setup.headers.get('set-cookie'), /^WebPlaySession=[a-f0-9]{64}; HttpOnly; SameSite=Strict; Path=\/api$/);
    const browserCookie = setup.headers.get('set-cookie').split(';')[0];
    const browser = { Cookie: browserCookie };
    assert.deepEqual(await (await fetch(base + '/api/session')).json(), { active: false });
    assert.deepEqual(await (await fetch(base + '/api/session', { headers: browser })).json(), { active: true });
    const authCheck = await fetch(base + '/api/auth-check', { headers: browser });
    assert.equal(authCheck.status, 200);
    assert.deepEqual(await authCheck.json(), { authenticated: true, upstreamHttpStatus: 200 });
    assert.equal(authCalls[0].url, 'https://users.roblox.com/v1/users/authenticated');
    assert.equal(authCalls[0].options.headers.Cookie, `.ROBLOSECURITY=${secret}`);
    assert.equal((await fetch(base + '/api/join/v1/not-allowed', { method: 'POST', headers: { ...origin, ...browser }, body: '{}' })).status, 404);
    assert.equal((await fetch(base + '/api/join/v1/join-game', { method: 'POST', headers: origin, body: '{}' })).status, 401);
    const response = await fetch(base + '/api/join/v1/join-game', { method: 'POST', headers: { ...origin, ...browser, 'Content-Type': 'application/json', 'rbx-place-id': '189707', 'rbx-session-data': 'engine-context', 'rbx-custom-context': 'forward-me', 'rbx-user-agent': 'Roblox/Web', 'User-Agent': 'test-browser' }, body: JSON.stringify({ placeId: 189707, gameJoinAttemptId: 'private-attempt' }) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 12 });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://gamejoin.roblox.com/v1/join-game');
    assert.equal(calls[0].options.headers.Cookie, `.ROBLOSECURITY=${secret}`);
    assert.equal(calls[0].options.headers['rbx-place-id'], '189707');
    assert.equal(calls[0].options.headers['rbx-session-data'], 'engine-context');
    assert.equal(calls[0].options.headers['rbx-custom-context'], 'forward-me');
    assert.equal(calls[0].options.headers['user-agent'], 'test-browser');
    assert.equal(calls[0].options.headers['rbx-user-agent'], 'Roblox/Darwin');
    assert.equal(calls[0].options.headers.Origin, 'https://play.roblox.com');
    assert.equal(calls[1].options.headers['x-csrf-token'], 'test-csrf');
    const diagnostic = (await (await fetch(base + '/api/diagnostics', { headers: browser })).json()).lastJoin;
    assert.equal(diagnostic.path, '/v1/join-game');
    assert.equal(diagnostic.upstreamHttpStatus, 200);
    assert.equal(diagnostic.joinStatus, 12);
    assert.equal(diagnostic.routePatched, false);
    assert.equal(diagnostic.routeState, 'join-not-approved');
    assert.equal(diagnostic.csrfRetried, true);
    assert.equal(diagnostic.upstreamOrigin, 'https://play.roblox.com');
    assert.deepEqual(diagnostic.requestFields, ['gameJoinAttemptId', 'placeId']);
    assert.ok(diagnostic.requestHeaders.includes('rbx-custom-context'));
    assert.ok(diagnostic.forwardedHeaders.includes('rbx-custom-context'));
    assert.doesNotMatch(JSON.stringify(diagnostic), /engine-context|test-csrf|xxxxxxxx|forward-me|private-attempt|test-browser/);
    time = 60 * 60 * 1000 + 1;
    const expired = await fetch(base + '/api/auth-check', { headers: browser });
    assert.equal(expired.status, 401);
    assert.equal((await expired.json()).source, 'site-session');
    assert.equal((await fetch(base + '/api/join/v1/join-game', { method: 'POST', headers: { ...origin, ...browser }, body: '{}' })).status, 401);
    assert.equal((await (await fetch(base + '/api/diagnostics', { headers: browser })).json()).lastJoin, null);
  } finally { server.close(); }
});

test('invalid Roblox session is reported without exposing account data', async () => {
  const server = createServer(async () => ({ version: 'test', clientVersionUpload: 'version-1ef59424f70d4932' }),
    async () => ({ status: 405, allowed: false }),
    createSessionProxy({ authFetchImpl: async () => new Response('{}', { status: 401 }) })).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const secret = 's'.repeat(80);
    const setup = await fetch(base + '/api/session', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie: secret }) });
    assert.equal(setup.status, 204);
    const check = await fetch(base + '/api/auth-check', { headers: { Cookie: setup.headers.get('set-cookie').split(';')[0] } });
    assert.equal(check.status, 401);
    const text = await check.text();
    assert.deepEqual(JSON.parse(text), { authenticated: false, source: 'roblox-auth', upstreamHttpStatus: 401, reason: 'Roblox authentication returned HTTP 401' });
    assert.equal(text.includes(secret), false);
  } finally { server.close(); }
});

test('Roblox authentication transport failure is distinct from HTTP 401', async () => {
  const server = createServer(async () => ({ version: 'test', clientVersionUpload: 'version-1ef59424f70d4932' }),
    async () => ({ status: 405, allowed: false }),
    createSessionProxy({ authFetchImpl: async () => { throw new Error('network unavailable'); } })).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const setup = await fetch(base + '/api/session', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie: 's'.repeat(80) }) });
    const check = await fetch(base + '/api/auth-check', { headers: { Cookie: setup.headers.get('set-cookie').split(';')[0] } });
    assert.equal(check.status, 502);
    assert.deepEqual(await check.json(), { authenticated: false, source: 'roblox-network', reason: 'Roblox authentication request failed' });
  } finally { server.close(); }
});

test('clearing one browser session does not clear another', async () => {
  const server = createServer(async () => ({ version: 'test', clientVersionUpload: 'version-1ef59424f70d4932' }),
    async () => ({ status: 405, allowed: false }), createSessionProxy()).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function create(secret) {
    const response = await fetch(base + '/api/session', {
      method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ cookie: secret })
    });
    assert.equal(response.status, 204);
    return response.headers.get('set-cookie').split(';')[0];
  }
  try {
    const first = await create('a'.repeat(80));
    const second = await create('b'.repeat(80));
    assert.notEqual(first, second);
    const cleared = await fetch(base + '/api/session', { method: 'DELETE', headers: { Origin: base, Cookie: first } });
    assert.equal(cleared.status, 204);
    assert.match(cleared.headers.get('set-cookie'), /Max-Age=0/);
    assert.deepEqual(await (await fetch(base + '/api/session', { headers: { Cookie: first } })).json(), { active: false });
    assert.deepEqual(await (await fetch(base + '/api/session', { headers: { Cookie: second } })).json(), { active: true });
  } finally { server.close(); }
});

test('content proxy reaches only fixed Roblox routes without the account cookie', async () => {
  const calls = [];
  const contentUpstream = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ locations: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const server = createServer(async () => ({ version: 'test', clientVersionUpload: 'version-1ef59424f70d4932' }),
    async () => ({ status: 405, allowed: false }), createSessionProxy({ contentFetchImpl: contentUpstream })).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const secret = 's'.repeat(80);
  try {
    const setup = await fetch(base + '/api/session', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie: secret }) });
    const browserCookie = setup.headers.get('set-cookie').split(';')[0];
    const headers = { Origin: base, Cookie: browserCookie, 'Content-Type': 'application/json', 'Roblox-AssetFormat': 'test-format' };
    const body = JSON.stringify({ assets: [{ id: 189707 }] });
    assert.equal((await fetch(base + '/api/proxy/asset-batch', { method: 'POST', headers: { ...headers, Origin: 'https://evil.example' }, body })).status, 403);
    assert.equal((await fetch(base + '/api/proxy/asset-batch', { method: 'GET', headers })).status, 404);
    const asset = await fetch(base + '/api/proxy/asset-batch', { method: 'POST', headers, body });
    assert.equal(asset.status, 200);
    assert.deepEqual(await asset.json(), { locations: [] });
    const profile = await fetch(base + '/api/proxy/profiles', { method: 'POST', headers, body: '{}' });
    assert.equal(profile.status, 200);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://assetdelivery.roblox.com/v3/assets/batch');
    assert.equal(calls[1].url, 'https://apis.roblox.com/user-profile-api/v1/user/profiles/get-profiles');
    assert.equal(calls[0].options.headers.Cookie, undefined);
    assert.equal(calls[0].options.headers.cookie, undefined);
    assert.equal(calls[0].options.headers.Origin, 'https://play.roblox.com');
    assert.equal(calls[0].options.headers['roblox-assetformat'], 'test-format');
    assert.equal(Buffer.from(calls[0].options.body).toString(), body);
    const diagnostics = await (await fetch(base + '/api/diagnostics', { headers: { Cookie: browserCookie } })).json();
    assert.equal(diagnostics.contentEvents.length, 2);
    assert.deepEqual(diagnostics.contentEvents.map(event => event.upstreamHttpStatus), [200, 200]);
    assert.doesNotMatch(JSON.stringify(diagnostics), /ssssssss|test-format|189707/);
  } finally { server.close(); }
});

test('asset 429 retries and caches, gameplay reads are fixed, telemetry is discarded', async () => {
  const calls = [];
  const upstream = async (url, options) => {
    calls.push({ url, options });
    if (url.includes('/assets/batch') && calls.filter(call => call.url.includes('/assets/batch')).length === 1) return new Response('', { status: 429, headers: { 'Retry-After': '0' } });
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const server = createServer(async () => ({ version: 'test', clientVersionUpload: 'version-1ef59424f70d4932' }),
    async () => ({ status: 405, allowed: false }), createSessionProxy({ contentFetchImpl: upstream })).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const setup = await fetch(base + '/api/session', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie: 's'.repeat(80) }) });
    const Cookie = setup.headers.get('set-cookie').split(';')[0];
    const headers = { Origin: base, Cookie, 'Content-Type': 'application/json' };
    for (let n = 0; n < 2; n++) assert.equal((await fetch(base + '/api/proxy/asset-batch', { method: 'POST', headers, body: '{}' })).status, 200);
    assert.equal(calls.length, 2);
    assert.equal((await fetch(base + '/api/proxy/universes/v1/places/189707/universe', { headers: { Cookie } })).status, 200);
    assert.equal(calls.at(-1).url, 'https://apis.roblox.com/universes/v1/places/189707/universe');
    assert.equal((await fetch(base + '/api/proxy/developer-products?ids=12', { headers: { Cookie } })).status, 200);
    assert.equal(calls.at(-1).url, 'https://apis.roblox.com/developer-products/v1/developer-products/batch?ids=12');
    assert.equal(calls.at(-1).options.headers.Cookie, undefined);
    assert.equal((await fetch(base + '/api/proxy/universes/v1/universes/10768128625/is-private-playtester', { headers: { Cookie } })).status, 200);
    assert.equal(calls.at(-1).options.headers.Cookie, `.ROBLOSECURITY=${'s'.repeat(80)}`);
    const count = calls.length;
    assert.equal((await fetch(base + '/api/proxy/discard', { method: 'POST', headers, body: 'private event' })).status, 204);
    assert.equal(calls.length, count);
    assert.equal((await fetch(base + '/api/proxy/universes/v1/places/abc/universe', { headers: { Cookie } })).status, 404);
    assert.ok(calls.filter(call => !call.url.includes('is-private-playtester')).every(call => !JSON.stringify(call).includes('s'.repeat(80))));
  } finally { server.close(); }
});

test('friends and incoming requests stay within the alt session and friend writes need CSRF', async () => {
  const calls = [];
  const friendFetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (options.method === 'GET') return new Response(JSON.stringify({ data: [{ id: 44, name: 'Friend', displayName: 'Display' }], nextPageCursor: null }), { status: 200 });
    if (!options.headers['x-csrf-token']) return new Response('', { status: 403, headers: { 'x-csrf-token': 'test-csrf' } });
    return new Response('{}', { status: 200 });
  };
  const server = createServer(async () => ({ version: 'test', clientVersionUpload: 'version-1ef59424f70d4932' }),
    async () => ({ status: 405, allowed: false }), createSessionProxy({
      authFetchImpl: async () => new Response(JSON.stringify({ id: 123 }), { status: 200 }),
      lookupFetchImpl: async () => new Response(JSON.stringify({ data: [{ id: 55, name: 'Target', displayName: 'Target Display' }] }), { status: 200 }),
      friendFetchImpl
    })).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const setup = await fetch(base + '/api/session', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie: 'a'.repeat(80) }) });
    const Cookie = setup.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(base + '/api/friends')).status, 401);
    assert.deepEqual((await (await fetch(base + '/api/friends', { headers: { Cookie } })).json()).users, [{ id: 44, name: 'Friend', displayName: 'Display' }]);
    assert.equal(calls.at(-1).url, 'https://friends.roblox.com/v1/users/123/friends/find?limit=100');
    assert.equal((await (await fetch(base + '/api/friend-requests', { headers: { Cookie } })).json()).users.length, 1);
    const headers = { Cookie, Origin: base, 'Content-Type': 'application/json' };
    const lookup = await fetch(base + '/api/friend-lookup', { method: 'POST', headers, body: JSON.stringify({ username: 'Target' }) });
    assert.deepEqual(await lookup.json(), { id: 55, name: 'Target', displayName: 'Target Display', isSelf: false });
    assert.equal((await fetch(base + '/api/friend-request', { method: 'POST', headers: { ...headers, Origin: 'https://evil.example' }, body: JSON.stringify({ userId: 55 }) })).status, 403);
    assert.equal((await fetch(base + '/api/friend-request', { method: 'POST', headers, body: JSON.stringify({ userId: 123 }) })).status, 400);
    assert.equal((await fetch(base + '/api/friend-request', { method: 'POST', headers, body: JSON.stringify({ userId: 55 }) })).status, 200);
    assert.equal(calls.at(-1).url, 'https://friends.roblox.com/v1/users/55/request-friendship');
    assert.equal(calls.at(-1).options.headers['x-csrf-token'], 'test-csrf');
    assert.equal(calls.at(-1).options.headers.Cookie, `.ROBLOSECURITY=${'a'.repeat(80)}`);
    assert.equal((await fetch(base + '/api/friend-request/accept', { method: 'POST', headers, body: JSON.stringify({ userId: 44 }) })).status, 200);
    assert.equal(calls.at(-1).url, 'https://friends.roblox.com/v1/users/44/accept-friend-request');
    assert.equal((await fetch(base + '/api/friend-request/decline', { method: 'POST', headers, body: JSON.stringify({ userId: 44 }) })).status, 200);
    assert.equal(calls.at(-1).url, 'https://friends.roblox.com/v1/users/44/decline-friend-request');
  } finally { server.close(); }
});

