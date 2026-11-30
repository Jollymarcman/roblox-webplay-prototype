import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCatalog } from './games.js';

test('public top ten and arbitrary search use root places, safe icons, and cache', async () => {
  let time = 0;
  const calls = [];
  const catalog = createGameCatalog({ now: () => time, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    if (url.includes('/get-sort-content')) return { ok: true, json: async () => ({ games: Array.from({ length: 12 }, (_, n) => ({ universeId: n + 1, rootPlaceId: n + 101, name: `Game ${n}`, playerCount: 12 - n })) }) };
    if (url.includes('/omni-search')) return { ok: true, json: async () => ({ searchResults: [{ contentGroupType: 'Game', contents: [{ universeId: 65241, rootPlaceId: 189707, name: 'Natural Disaster Survival', creatorName: 'Creator', playerCount: 123 }] }] }) };
    return { ok: true, json: async () => ({ data: [{ targetId: 65241, imageUrl: 'https://evil.example/steal' }] }) };
  } });
  const top = await catalog.topGames();
  assert.equal(top.length, 10);
  assert.equal(top[0].placeId, '101');
  assert.equal(await catalog.topGames(), top);
  const search = await catalog.searchGames('Natural Disaster');
  assert.deepEqual(search[0], { universeId: 65241, placeId: '189707', name: 'Natural Disaster Survival', creator: 'Creator', playing: 123, icon: null });
  assert.equal(await catalog.searchGames('Natural Disaster'), search);
  assert.equal(calls.length, 4);
  assert.ok(calls.every(call => !call.options.headers && !call.url.includes('ROBLOSECURITY')));
  time = 2 * 60 * 1000;
  await catalog.topGames();
  assert.equal(calls.length, 6);
  await assert.rejects(() => catalog.searchGames('x'));
});
