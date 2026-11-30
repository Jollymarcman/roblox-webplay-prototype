import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, validPlaceId, engineBase } from './server.js';
import { createSessionProxy } from './session-proxy.js';
test('validates place IDs and engine uploads', () => {
  assert.equal(validPlaceId('189707'), true);
  for (const value of ['0','-1','1e3','9007199254740992']) assert.equal(validPlaceId(value), false);
  assert.equal(engineBase('version-1ef59424f70d4932'),'https://setup.rbxcdn.com/webclient/version-1ef59424f70d4932-RobloxWebClient');
  assert.throws(() => engineBase('../invalid'));
});
test('serves local canvas, engine version, and join access result', async () => {
  const server=createServer(async()=>({version:'test',clientVersionUpload:'version-1ef59424f70d4932'}),async origin=>({status:405,allowed:false,origin}),createSessionProxy(),{topGames:async()=>[{placeId:'189707',name:'Natural Disaster Survival'}],searchGames:async()=>[{placeId:'2753915549',name:'Blox Fruits'}]}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try { const base=`http://127.0.0.1:${server.address().port}`;
    const page=await fetch(base); assert.equal(page.status,200); assert.match(await page.text(),/id="canvas"/);
    assert.equal(page.headers.get('cross-origin-embedder-policy'),'require-corp');
    const engine=await fetch(base+'/api/engine'); assert.equal(engine.status,200); assert.match((await engine.json()).base,/setup\.rbxcdn\.com/);
    const access=await fetch(base+'/api/access'); assert.equal(access.status,200); assert.equal((await access.json()).allowed,false);
    const games=await fetch(base+'/api/games'); assert.equal(games.status,200); assert.deepEqual((await games.json()).games,[{placeId:'189707',name:'Natural Disaster Survival'}]);
    const search=await fetch(base+'/api/search?q=Blox'); assert.equal(search.status,200); assert.deepEqual((await search.json()).games,[{placeId:'2753915549',name:'Blox Fruits'}]);
    assert.equal((await fetch(base+'/api/search?q=B')).status,400);
    assert.equal((await fetch(base+'/server.js')).status,404);
  } finally { server.close(); }
});

test('hosted origin uses HTTPS session cookies and rejects foreign origins', async () => {
  let checkedOrigin;
  const server = createServer(async () => ({ version: 'test', clientVersionUpload: 'version-1ef59424f70d4932' }),
    async origin => { checkedOrigin = origin; return { status: 403, allowed: false }; },
    createSessionProxy(), { topGames: async () => [], searchGames: async () => [] },
    { publicOrigin: 'https://webplay.example.com' }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const health = await fetch(base + '/healthz');
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('strict-transport-security'), 'max-age=31536000');
    await fetch(base + '/api/access');
    assert.equal(checkedOrigin, 'https://webplay.example.com');
    const body = JSON.stringify({ cookie: 'x'.repeat(80) });
    assert.equal((await fetch(base + '/api/session', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body })).status, 403);
    const setup = await fetch(base + '/api/session', { method: 'POST', headers: { Origin: 'https://webplay.example.com', 'Content-Type': 'application/json' }, body });
    assert.equal(setup.status, 204);
    assert.match(setup.headers.get('set-cookie'), /; Secure$/);
    const cleared = await fetch(base + '/api/session', { method: 'DELETE', headers: { Origin: 'https://webplay.example.com', Cookie: setup.headers.get('set-cookie').split(';')[0] } });
    assert.match(cleared.headers.get('set-cookie'), /; Secure; Max-Age=0$/);
  } finally { server.close(); }
  assert.throws(() => createServer(undefined, undefined, undefined, undefined, { publicOrigin: 'http://webplay.example.com' }));
});

