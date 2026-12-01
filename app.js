const form = document.getElementById('launch-form');
const input = document.getElementById('place-id');
const cookieInput = document.getElementById('alt-cookie');
const cookieLabel = document.getElementById('cookie-label');
const sessionState = document.getElementById('session-state');
const gameList = document.getElementById('game-list');
const gameSearch = document.getElementById('game-search');
const gameListStatus = document.getElementById('game-list-status');
const friendsStatus = document.getElementById('friends-status');
const friendsList = document.getElementById('friends-list');
const requestsList = document.getElementById('requests-list');
const friendLookupForm = document.getElementById('friend-lookup-form');
const friendUsername = document.getElementById('friend-username');
const friendLookupResult = document.getElementById('friend-lookup-result');
const friendCursors = { friends: null, requests: null };
const clearSessionButton = document.getElementById('clear-session');
const diagnostics = document.getElementById('diagnostics');
const diagnosticsPanel = document.getElementById('diagnostics-panel');
const viewport = document.getElementById('viewport');
const status = document.getElementById('status');
const events = [];
let hasLocalSession = false;
let listedGames = [];
let searchTimer;
let searchGeneration = 0;
function log(message) { events.push(`${new Date().toLocaleTimeString()}  ${message}`); diagnostics.textContent = events.slice(-60).join('\n'); }
function setSessionState(active) {
  const wasActive = hasLocalSession;
  hasLocalSession = active;
  cookieInput.hidden = active;
  cookieLabel.hidden = active;
  cookieInput.required = !active;
  sessionState.textContent = active ? 'Disposable alt connected for this browser session. Choose a game to play.' : 'Enter a disposable alt cookie once, then choose a game.';
  if (active && !wasActive) void loadSocial();
  if (!active) { friendsStatus.textContent = 'Connect your disposable alt to see friends and requests.'; friendsList.replaceChildren(); requestsList.replaceChildren(); friendLookupResult.replaceChildren(); }
}
async function socialJson(path, options) {
  const response = await fetch(path, { cache: 'no-store', ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Roblox HTTP ${response.status}`);
  return data;
}
function personRow(user, incoming) {
  const row = document.createElement('div');
  row.className = 'person-row';
  const name = document.createElement('div');
  const display = document.createElement('strong');
  display.textContent = user.displayName || user.name || `User ${user.id}`;
  name.appendChild(display);
  if (user.name && user.name !== user.displayName) {
    const handle = document.createElement('small');
    handle.textContent = `@${user.name}`;
    name.appendChild(handle);
  }
  row.appendChild(name);
  if (incoming) {
    const actions = document.createElement('div');
    actions.className = 'person-actions';
    for (const [label, action] of [['Accept', 'accept'], ['Decline', 'decline']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await socialJson(`/api/friend-request/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: user.id }) });
          friendsStatus.textContent = `${action === 'accept' ? 'Accepted' : 'Declined'} request for @${user.name || user.id}.`;
          await loadSocial();
        } catch (error) { friendsStatus.textContent = error.message; button.disabled = false; }
      });
      actions.appendChild(button);
    }
    row.appendChild(actions);
  }
  return row;
}
async function loadPeople(kind, append = false) {
  const list = kind === 'friends' ? friendsList : requestsList;
  const more = document.getElementById(kind === 'friends' ? 'friends-more' : 'requests-more');
  if (!append) { list.replaceChildren(); friendCursors[kind] = null; }
  const path = kind === 'friends' ? '/api/friends' : '/api/friend-requests';
  const cursor = append && friendCursors[kind] ? `?cursor=${encodeURIComponent(friendCursors[kind])}` : '';
  const data = await socialJson(path + cursor);
  for (const user of data.users || []) list.appendChild(personRow(user, kind === 'requests'));
  friendCursors[kind] = data.nextPageCursor;
  more.hidden = !data.nextPageCursor;
  if (!list.children.length) list.textContent = kind === 'friends' ? 'No friends to show.' : 'No incoming requests.';
}
async function loadSocial() {
  if (!hasLocalSession) return;
  friendsStatus.textContent = 'Loading friends and requests…';
  const results = await Promise.allSettled([loadPeople('friends'), loadPeople('requests')]);
  const errors = results.filter(result => result.status === 'rejected').map(result => result.reason.message);
  friendsStatus.textContent = errors.length ? errors.join(' · ') : 'Friends and incoming requests are up to date.';
}
document.getElementById('friends-refresh').addEventListener('click', () => void loadSocial());
document.getElementById('friends-more').addEventListener('click', () => void loadPeople('friends', true).catch(error => { friendsStatus.textContent = error.message; }));
document.getElementById('requests-more').addEventListener('click', () => void loadPeople('requests', true).catch(error => { friendsStatus.textContent = error.message; }));
friendLookupForm.addEventListener('submit', async event => {
  event.preventDefault();
  friendLookupResult.replaceChildren();
  if (!hasLocalSession) { friendsStatus.textContent = 'Connect your disposable alt first.'; return; }
  try {
    const user = await socialJson('/api/friend-lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: friendUsername.value.trim() }) });
    const label = document.createElement('span');
    label.textContent = `${user.displayName} (@${user.name}) `;
    friendLookupResult.appendChild(label);
    if (user.isSelf) { label.textContent += '— this is your alt account.'; return; }
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Send friend request';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await socialJson('/api/friend-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: user.id }) });
        button.textContent = 'Request sent';
      } catch (error) { friendsStatus.textContent = error.message; button.disabled = false; }
    });
    friendLookupResult.appendChild(button);
  } catch (error) { friendsStatus.textContent = error.message; }
});
function selectGame(placeId) {
  input.value = placeId;
  if (hasLocalSession) form.requestSubmit();
  else {
    cookieInput.focus();
    log(`Selected place ${placeId}. Enter the disposable alt cookie, then press Play here.`);
  }
}
function renderGames() {
  gameList.replaceChildren();
  for (const game of listedGames) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'game-card';
    button.addEventListener('click', () => selectGame(game.placeId));
    if (game.icon) {
      const icon = document.createElement('img');
      icon.crossOrigin = 'anonymous';
      icon.src = game.icon;
      icon.alt = '';
      button.appendChild(icon);
    }
    const title = document.createElement('strong');
    title.textContent = game.name;
    button.appendChild(title);
    const details = document.createElement('span');
    details.textContent = [game.creator ? `By ${game.creator}` : '', game.playing === null ? '' : `${game.playing.toLocaleString()} playing`].filter(Boolean).join(' · ');
    button.appendChild(details);
    gameList.appendChild(button);
  }
  gameListStatus.textContent = listedGames.length ? '' : 'No games found. You can still enter a place ID below.';
}
async function loadGames(query = '') {
  const generation = ++searchGeneration;
  gameListStatus.textContent = query ? `Searching Roblox for “${query}”…` : 'Loading Roblox Top Playing Now…';
  try {
    const path = query ? `/api/search?q=${encodeURIComponent(query)}` : '/api/games';
    const response = await fetch(path, { cache: 'no-store' });
    if (!response.ok) throw new Error('Roblox discovery unavailable');
    const games = (await response.json()).games;
    if (generation !== searchGeneration) return;
    listedGames = Array.isArray(games) ? games : [];
    renderGames();
    if (listedGames.length) gameListStatus.textContent = query ? `Search results for “${query}”` : 'Roblox Top Playing Now · live top 10';
  } catch {
    if (generation === searchGeneration) gameListStatus.textContent = 'Roblox discovery unavailable. Enter a place ID below.';
  }
}
gameSearch.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const query = gameSearch.value.trim();
  if (!query) { void loadGames(); return; }
  if (query.length < 2) { ++searchGeneration; gameListStatus.textContent = 'Type at least 2 characters to search Roblox.'; return; }
  searchTimer = setTimeout(() => void loadGames(query), 350);
});
void (async () => {
  try {
    const response = await fetch('/api/session', { cache: 'no-store' });
    setSessionState(response.ok && Boolean((await response.json()).active));
  } catch { setSessionState(false); }
})();
void loadGames();
let lastJoinKey = '';
let lastContentSeq = 0;
async function readJoinDiagnostics() {
  try {
    const response = await fetch('/api/diagnostics', { cache: 'no-store' });
    if (!response.ok) return;
    const result = await response.json();
    for (const event of result.contentEvents || []) {
      if (event.seq > lastContentSeq) {
        lastContentSeq = event.seq;
        log(`Content proxy ${event.path}: upstream HTTP ${event.upstreamHttpStatus ?? 'none'}, ${event.outcome}`);
      }
    }
    const join = result.lastJoin;
    if (!join) return;
    const key = JSON.stringify(join);
    if (key === lastJoinKey) return;
    lastJoinKey = key;
    log(`Roblox join: ${join.path}, upstream HTTP ${join.upstreamHttpStatus ?? 'none'}, join status ${join.joinStatus ?? 'none'}, route patched=${join.routePatched}, route state=${join.routeState || 'unknown'}, CSRF retry=${join.csrfRetried}, ${join.outcome}`);
    if (join.requestHeaders) log(`Join shape: request headers=${join.requestHeaders.join(',') || 'none'}; forwarded headers=${join.forwardedHeaders.join(',') || 'none'}; body fields=${join.requestFields.join(',') || 'none'}; upstream origin=${join.upstreamOrigin || 'none'}`);
  } catch { /* diagnostics must not interfere with engine startup */ }
}
globalThis.addEventListener('probe-network', event => log(event.detail));
if (typeof BroadcastChannel === 'function') {
  const workerNetwork = new BroadcastChannel('webplay-network');
  workerNetwork.onmessage = event => {
    if (typeof event.data === 'string' && event.data.startsWith('Network ') && event.data.length <= 300) log(`Worker ${event.data}`);
  };
  window.addEventListener('pagehide', () => workerNetwork.close(), { once: true });
}
log(`Secure context=${isSecureContext}, cross-origin isolated=${crossOriginIsolated}, WebAssembly=${typeof WebAssembly}, WebTransport=${typeof WebTransport}, WebGPU=${typeof globalThis.navigator?.gpu}`);
if (window === globalThis) {
  const originalConsoleInfo = console.info;
  console.info = function(...args) {
    if (typeof args[0] === 'string' && args[0].startsWith('[WasmPlayer] Selected ')) log(`Renderer: ${args[0].slice('[WasmPlayer] Selected '.length)}`);
    return originalConsoleInfo.apply(this, args);
  };
}
log('Disposable alt only. The site server holds the Roblox cookie in memory for up to 60 minutes idle.');
window.addEventListener('error', event => log(`Page error: ${event.message}`));
window.addEventListener('unhandledrejection', event => log(`Promise error: ${String(event.reason)}`));
let exitHandler;
let returningToLauncher = false;
function returnToLauncher() {
  if (returningToLauncher) return;
  returningToLauncher = true;
  location.replace('/');
}
Object.defineProperty(window, '__resolveGameExit', {
  configurable: true,
  get: () => exitHandler,
  set: handler => {
    if (typeof handler !== 'function') { exitHandler = handler; return; }
    exitHandler = result => {
      if (result?.reason === 'leave' || result?.reason === 'native_exit') {
        log(`Engine exit: ${result.reason}`);
        try { handler(result); } finally { returnToLauncher(); }
        return;
      }
      handler(result);
    };
  }
});
document.addEventListener('click', event => {
  if (event.target instanceof Element && event.target.closest('#loading-cancel, #loading-error-leave')) {
    event.preventDefault();
    event.stopImmediatePropagation();
    returnToLauncher();
  }
}, true);
let loadingStatusHandler;
Object.defineProperty(window, '__onEngineLoadingStatus', {
  configurable: true,
  get: () => loadingStatusHandler,
  set: handler => {
    loadingStatusHandler = event => {
      if (event?.kind === 'failure') {
        diagnosticsPanel.open = true;
        log(`Join failure: ${event.message || 'Unknown error'} (code ${event.errorCode ?? 'unknown'}, source ${event.source || 'unknown'}, status ${event.statusCode ?? 'unknown'})`);
        void readJoinDiagnostics();
      }
      else if (event?.message) log(`Engine: ${event.message}`);
      handler(event);
    };
  }
});
clearSessionButton.addEventListener('click', async () => {
  clearSessionButton.disabled = true;
  cookieInput.value = '';
  try {
    await fetch('/api/session', { method: 'DELETE' });
    setSessionState(false);
    lastJoinKey = '';
    log('Alt session cleared.');
  } catch { log('Could not clear the session; try again or wait for server session expiry.'); }
  finally { clearSessionButton.disabled = false; }
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  const id = input.value.trim();
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) { log('Invalid place ID'); return; }
  if (!crossOriginIsolated || typeof WebAssembly !== 'object') { log('Browser lacks required cross-origin isolation or WebAssembly.'); return; }
  if (window.__engineStarted) { log('Engine already started. Reload to try another place.'); return; }
  let secret = cookieInput.value;
  cookieInput.value = '';
  if (!secret && !hasLocalSession) { log('Enter the disposable alt cookie.'); cookieInput.focus(); return; }
  window.__engineStarted = true;
  form.querySelector('button').disabled = true;
  history.replaceState(null, '', `/?placeId=${encodeURIComponent(id)}`);
  status.textContent = 'Preparing alt session…';
  try {
    if (secret) {
      const sessionResponse = await fetch('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie: secret }) });
      secret = '';
      if (!sessionResponse.ok) throw new Error((await sessionResponse.json()).error || 'Session setup failed');
    }
    const siteSession = await (await fetch('/api/session', { cache: 'no-store' })).json();
    if (!siteSession.active) throw new Error('Site session was not retained. Check browser cookie settings or wait for the free server to finish waking, then try again.');
    lastJoinKey = '';
    status.textContent = 'Checking the disposable alt session with Roblox…';
    const authResponse = await fetch('/api/auth-check', { cache: 'no-store' });
    const auth = await authResponse.json();
    if (!authResponse.ok || !auth.authenticated) {
      await fetch('/api/session', { method: 'DELETE' });
      setSessionState(false);
      const cause = auth.source === 'site-session' ? 'The site lost its session' : auth.source === 'roblox-network' ? 'The server could not reach Roblox authentication' : 'Roblox rejected the disposable alt session';
      const hint = auth.source === 'roblox-auth' && auth.upstreamHttpStatus === 401
        ? ' Check that you copied the complete .ROBLOSECURITY value from the signed-in disposable alt, including the _|WARNING prefix. If the same value works locally but not on Render, Roblox may be rejecting this hosted connection.'
        : '';
      throw new Error(`${cause}: ${auth.reason || `HTTP ${auth.upstreamHttpStatus ?? authResponse.status}`}.${hint}`);
    }
    setSessionState(true);
    log('Roblox validated the session cookie. Account identity is intentionally hidden.');
    const diagnosticTimer = setInterval(readJoinDiagnostics, 2500);
    window.addEventListener('pagehide', () => clearInterval(diagnosticTimer), { once: true });
    log('Disposable alt session accepted; join requests use this site’s proxy.');
    status.textContent = 'Resolving Roblox WebClient version…';
    const relayEngine = document.getElementById('relay-engine').checked;
    const relayGame = document.getElementById('relay-game').checked;
    const response = await fetch(`/api/engine${relayEngine ? '?relay=1' : ''}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    log(`Engine version ${data.version}; source ${data.base}`);
    if (relayEngine) log('Engine files pass through this site.');
    if (relayGame) {
      log('Experimental live game route: browser WebSocket → this site → Roblox WebTransport. Gameplay has not been verified.');
      await new Promise((resolve, reject) => {
        const shim = document.createElement('script');
        shim.src = '/game-transport.js';
        shim.onload = resolve;
        shim.onerror = () => reject(new Error('Game transport shim failed to load'));
        document.head.appendChild(shim);
      });
    }
    document.body.classList.add('playing');
    diagnosticsPanel.open = false;
    requestAnimationFrame(() => log(`Viewport ${viewport.clientWidth}x${viewport.clientHeight}; window ${innerWidth}x${innerHeight}; pixel ratio ${devicePixelRatio}`));
    window.__wasmLoaderContext = {engineBase:data.base,channel:'',server:'prod',workerStubUrl:`${location.origin}/stub.js${relayGame ? '?relayGame=1' : ''}`};
    const script = document.createElement('script');
    script.crossOrigin = 'anonymous';
    script.src = `${data.base}/WasmPlayer.js`;
    script.onload = () => log('WasmPlayer.js loaded; watching engine status.');
    script.onerror = () => { status.textContent='Engine script failed to load.'; diagnosticsPanel.open=true; log('WasmPlayer.js load failed.'); };
    document.head.appendChild(script);
  } catch (error) { secret = ''; status.textContent='Engine startup failed.'; log(`Startup error: ${error.message}`); window.__engineStarted = false; form.querySelector('button').disabled = false; }
});
