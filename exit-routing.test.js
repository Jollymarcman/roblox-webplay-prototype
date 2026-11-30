import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

async function loadApp(fetchImpl = async () => { throw new Error('offline test'); }) {
  const code = await readFile(new URL('./app.js', import.meta.url), 'utf8');
  const clicks = [];
  const navigations = [];
  const elements = new Map();
  function makeElement() {
    return {
      listeners: {}, children: [], textContent: '', value: '',
      addEventListener(type, handler) { this.listeners[type] = handler; },
      replaceChildren() { this.children = []; },
      appendChild(child) { this.children.push(child); },
      requestSubmit() { this.submitted = true; }
    };
  }
  for (const id of ['launch-form', 'place-id', 'alt-cookie', 'cookie-label', 'session-state', 'game-list', 'game-search', 'game-list-status', 'friends-status', 'friends-list', 'requests-list', 'friend-lookup-form', 'friend-username', 'friend-lookup-result', 'friends-refresh', 'friends-more', 'requests-more', 'clear-session', 'diagnostics', 'diagnostics-panel', 'viewport', 'status']) {
    elements.set(id, makeElement());
  }
  class FakeElement {
    constructor(selector) { this.selector = selector; }
    closest() { return this.selector; }
  }
  const document = {
    getElementById: id => elements.get(id),
    createElement: () => makeElement(),
    addEventListener: (type, handler) => { if (type === 'click') clicks.push(handler); }
  };
  const window = { addEventListener() {} };
  const location = { replace: url => navigations.push(url) };
  runInNewContext(code, {
    window, document, location, Element: FakeElement,
    globalThis: { addEventListener() {} },
    isSecureContext: true, crossOriginIsolated: true,
    WebAssembly, Date, Object, JSON, String, console,
    fetch: fetchImpl
  });
  await new Promise(resolve => setImmediate(resolve));
  return { window, clicks, navigations, FakeElement, elements };
}

test('in-game Leave returns to the local launcher', async () => {
  const { window, navigations } = await loadApp();
  let delivered;
  window.__resolveGameExit = result => { delivered = result; };
  window.__resolveGameExit({ reason: 'leave' });
  assert.equal(delivered.reason, 'leave');
  assert.deepEqual(navigations, ['/']);
});

test('saved browser session launches a listed game with one click', async () => {
  const fetchImpl = async url => {
    if (url === '/api/session') return { ok: true, json: async () => ({ active: true }) };
    if (url === '/api/games') return { ok: true, json: async () => ({ games: [{ placeId: '189707', name: 'Natural Disaster Survival', creator: 'Creator', playing: 10, icon: null }] }) };
    throw new Error('Unexpected request');
  };
  const { elements } = await loadApp(fetchImpl);
  assert.equal(elements.get('alt-cookie').hidden, true);
  const card = elements.get('game-list').children[0];
  card.listeners.click();
  assert.equal(elements.get('place-id').value, '189707');
  assert.equal(elements.get('launch-form').submitted, true);
});

test('error Leave intercepts the engine close-tab listener', async () => {
  const { clicks, navigations, FakeElement } = await loadApp();
  let prevented = false;
  let stopped = false;
  clicks[0]({
    target: new FakeElement('#loading-error-leave'),
    preventDefault() { prevented = true; },
    stopImmediatePropagation() { stopped = true; }
  });
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.deepEqual(navigations, ['/']);
});

test('adding a friend requires a separate Send friend request click', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url === '/api/session') return { ok: true, json: async () => ({ active: true }) };
    if (url === '/api/games') return { ok: true, json: async () => ({ games: [] }) };
    if (url === '/api/friends' || url === '/api/friend-requests') return { ok: true, json: async () => ({ users: [], nextPageCursor: null }) };
    if (url === '/api/friend-lookup') return { ok: true, json: async () => ({ id: 55, name: 'Target', displayName: 'Target', isSelf: false }) };
    if (url === '/api/friend-request') return { ok: true, json: async () => ({ ok: true }) };
    throw new Error(`Unexpected request ${url}`);
  };
  const { elements } = await loadApp(fetchImpl);
  elements.get('friend-username').value = 'Target';
  await elements.get('friend-lookup-form').listeners.submit({ preventDefault() {} });
  assert.equal(calls.filter(call => call.url === '/api/friend-lookup').length, 1);
  assert.equal(calls.filter(call => call.url === '/api/friend-request').length, 0);
  await elements.get('friend-lookup-result').children[1].listeners.click();
  assert.equal(calls.filter(call => call.url === '/api/friend-request').length, 1);
});
