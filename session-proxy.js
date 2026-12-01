import { randomBytes, createHash } from 'node:crypto';

const joinPaths = new Set([
  '/v1/join-game',
  '/v1/join-game-instance',
  '/v1/join-reserved-game',
  '/v1/join-private-game'
]);
const contentRoutes = new Map([
  ['/api/proxy/asset-batch', 'https://assetdelivery.roblox.com/v3/assets/batch'],
  ['/api/proxy/profiles', 'https://apis.roblox.com/user-profile-api/v1/user/profiles/get-profiles']
]);
const readRoutes = new Map([
  ['/api/proxy/developer-products', 'https://apis.roblox.com/developer-products/v1/developer-products/batch']
]);
function readRoute(pathname) {
  if (readRoutes.has(pathname)) return readRoutes.get(pathname);
  if (/^\/api\/proxy\/universes\/v1\/places\/[1-9]\d*\/universe$/.test(pathname) ||
      /^\/api\/proxy\/universes\/v1\/universes\/[1-9]\d*\/is-private-playtester$/.test(pathname)) {
    return `https://apis.roblox.com${pathname.slice('/api/proxy'.length)}`;
  }
  return null;
}

async function readBody(request, limit = 1024 * 1024) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw new Error('Request body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function ipv4Parts(value) {
  if (typeof value !== 'string') throw new Error('Missing IPv4 address');
  const parts = value.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) throw new Error('Invalid IPv4 address');
  return parts;
}

function tokenHex(value) {
  if (typeof value !== 'string') throw new Error('Missing network token');
  if (/^[a-f0-9]{32}$/i.test(value)) return value.toLowerCase();
  if (!/^[A-Za-z0-9+/]{22}==$/.test(value)) throw new Error('Invalid network token');
  const decoded = Buffer.from(value, 'base64');
  if (decoded.length !== 16) throw new Error('Invalid network token length');
  return decoded.toString('hex');
}

export function patchJoinResponse(raw) {
  let response;
  try { response = JSON.parse(raw); } catch { return raw; }
  if (response?.status !== 2) return raw;
  const stringScript = typeof response.joinScript === 'string';
  let script;
  try { script = stringScript ? JSON.parse(response.joinScript) : response.joinScript; } catch { return raw; }
  if (!script || typeof script !== 'object' || script.gameFqdn) return raw;
  try {
    const nativeVip = ipv4Parts(script.UdmuxEndpoints?.[0]?.Address);
    if (nativeVip[3] % 2 !== 1 || nativeVip[3] === 255) return raw;
    const browserVip = [...nativeVip];
    browserVip[3]++;
    const machine = ipv4Parts(script.MachineAddress);
    const port = Number(script.NetStackPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return raw;
    const hex = parts => parts.map(n => n.toString(16).padStart(2, '0')).join('');
    script.gameFqdn = `${tokenHex(script.NetStackTokenValue)}-${hex(machine)}-${port.toString(16).padStart(4, '0')}.${hex(browserVip)}.qdmux.roblox.com`;
    response.joinScript = stringScript ? JSON.stringify(script) : script;
    return JSON.stringify(response);
  } catch { return raw; }
}

// Describe only the route shape. Never return the route, ticket, token, or IP.
export function joinRouteState(raw, patched) {
  let response;
  try { response = JSON.parse(raw); } catch { return 'non-json-response'; }
  if (response?.status !== 2) return 'join-not-approved';
  let script;
  try { script = typeof response.joinScript === 'string' ? JSON.parse(response.joinScript) : response.joinScript; }
  catch { return 'invalid-join-script'; }
  if (!script || typeof script !== 'object') return 'missing-join-script';
  if (typeof script.gameFqdn === 'string' && script.gameFqdn.length > 0) return 'browser-route-supplied';
  if (patched !== raw) return 'browser-route-generated';
  try {
    const vip = ipv4Parts(script.UdmuxEndpoints?.[0]?.Address);
    if (vip[3] % 2 !== 1 || vip[3] === 255) return 'unexpected-udmux-address';
    ipv4Parts(script.MachineAddress);
    tokenHex(script.NetStackTokenValue);
    const port = Number(script.NetStackPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return 'invalid-network-port';
    return 'route-not-generated';
  } catch { return 'missing-or-invalid-route-fields'; }
}

export function createSessionProxy({ fetchImpl = fetch, authFetchImpl = fetch, contentFetchImpl = fetch, friendFetchImpl = fetch, lookupFetchImpl = fetch, now = Date.now } = {}) {
  const sessions = new Map();
  const assetCache = new Map();
  const assetPending = new Map();
  const sessionName = 'WebPlaySession';
  const idleLimitMs = 60 * 60 * 1000;
  const prune = () => {
    for (const [id, session] of sessions) if (now() >= session.expiresAt) sessions.delete(id);
  };
  setInterval(prune, 60 * 1000).unref();
  function sessionId(req) {
    const value = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(`${sessionName}=`))?.slice(sessionName.length + 1);
    return /^[a-f0-9]{64}$/.test(value || '') ? value : null;
  }
  function activeSession(req) {
    const id = sessionId(req);
    const session = id && sessions.get(id);
    if (!session) return null;
    if (now() >= session.expiresAt) { sessions.delete(id); return null; }
    session.expiresAt = now() + idleLimitMs;
    return session;
  }
  function json(res, status, value) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value));
  }
  async function identity(session) {
    if (session.userId) return session.userId;
    const upstream = await authFetchImpl('https://users.roblox.com/v1/users/authenticated', {
      method: 'GET', headers: { Cookie: `.ROBLOSECURITY=${session.cookie}`, Accept: 'application/json' },
      redirect: 'manual', signal: AbortSignal.timeout(10000)
    });
    session.lastAuthHttpStatus = upstream.status;
    if (!upstream.ok) { await upstream.body?.cancel(); return null; }
    const user = await upstream.json();
    if (!Number.isSafeInteger(user?.id) || user.id <= 0) return null;
    session.userId = user.id;
    return user.id;
  }
  function friendRows(data) {
    const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.friendRequests) ? data.friendRequests : [];
    return rows.slice(0, 100).map(row => {
      const user = row.user || row.requester || row;
      const id = user.id ?? user.userId;
      if (!Number.isSafeInteger(id) || id <= 0) return null;
      return { id, name: typeof user.name === 'string' ? user.name.slice(0, 80) : null,
        displayName: typeof user.displayName === 'string' ? user.displayName.slice(0, 80) : null };
    }).filter(Boolean);
  }
  const friendPaths = new Set(['/api/friends', '/api/friend-requests', '/api/friend-lookup', '/api/friend-request', '/api/friend-request/accept', '/api/friend-request/decline']);
  async function handle(req, res, url, clientOrigin) {
    if (url.pathname !== '/api/session' && url.pathname !== '/api/auth-check' && url.pathname !== '/api/diagnostics' && !friendPaths.has(url.pathname) && !contentRoutes.has(url.pathname) && !readRoute(url.pathname) && url.pathname !== '/api/proxy/discard' && !url.pathname.startsWith('/api/join/')) return false;
    if (url.pathname === '/api/diagnostics' && req.method === 'GET') {
      const session = activeSession(req);
      json(res, 200, { lastJoin: session?.lastJoin || null, contentEvents: session?.contentEvents || [] });
      return true;
    }
    if (url.pathname === '/api/session' && req.method === 'GET') {
      json(res, 200, { active: Boolean(activeSession(req)) });
      return true;
    }
    if (url.pathname === '/api/auth-check' && req.method === 'GET') {
      const session = activeSession(req);
      if (!session) {
        json(res, 401, { authenticated: false, source: 'site-session', reason: 'Site session missing or expired. A free host restart clears sessions.' });
        return true;
      }
      try {
        const userId = await identity(session);
        json(res, userId ? 200 : 401, userId
          ? { authenticated: true, upstreamHttpStatus: 200 }
          : { authenticated: false, source: 'roblox-auth', upstreamHttpStatus: session.lastAuthHttpStatus ?? null,
            reason: session.lastAuthHttpStatus ? `Roblox authentication returned HTTP ${session.lastAuthHttpStatus}` : 'Roblox did not return an account identity' });
      } catch {
        json(res, 502, { authenticated: false, source: 'roblox-network', reason: 'Roblox authentication request failed' });
      }
      return true;
    }
    if (friendPaths.has(url.pathname)) {
      const isRead = req.method === 'GET' && (url.pathname === '/api/friends' || url.pathname === '/api/friend-requests');
      if (!isRead && (req.method !== 'POST' || req.headers.origin !== clientOrigin)) { json(res, 403, { error: 'Same-origin POST required' }); return true; }
      if (!isRead && !req.headers['content-type']?.startsWith('application/json')) { json(res, 415, { error: 'JSON required' }); return true; }
      const session = activeSession(req);
      if (!session) { json(res, 401, { error: 'Local alt session missing or expired' }); return true; }
      try {
        const userId = await identity(session);
        if (!userId) { json(res, 401, { error: 'Roblox did not validate the alt session' }); return true; }
        if (isRead) {
          const cursor = url.searchParams.get('cursor');
          if (cursor && (cursor.length > 200 || !/^[A-Za-z0-9_+=\/-]+$/.test(cursor))) { json(res, 400, { error: 'Invalid page cursor' }); return true; }
          const target = url.pathname === '/api/friends' ? `https://friends.roblox.com/v1/users/${userId}/friends/find?limit=100` : 'https://friends.roblox.com/v1/my/friends/requests?limit=100';
          const upstream = await friendFetchImpl(target + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''), {
            method: 'GET', headers: { Cookie: `.ROBLOSECURITY=${session.cookie}`, Accept: 'application/json', Origin: 'https://www.roblox.com' },
            redirect: 'manual', signal: AbortSignal.timeout(10000)
          });
          if (!upstream.ok) { await upstream.body?.cancel(); json(res, upstream.status, { error: `Roblox friends HTTP ${upstream.status}` }); return true; }
          const data = await upstream.json();
          json(res, 200, { users: friendRows(data), nextPageCursor: typeof data.nextPageCursor === 'string' && data.nextPageCursor.length <= 200 ? data.nextPageCursor : null });
          return true;
        }
        const data = JSON.parse((await readBody(req, 2048)).toString('utf8'));
        if (url.pathname === '/api/friend-lookup') {
          const username = data?.username;
          if (typeof username !== 'string' || !/^[A-Za-z0-9_]{3,20}$/.test(username)) { json(res, 400, { error: 'Enter an exact Roblox username' }); return true; }
          const upstream = await lookupFetchImpl('https://users.roblox.com/v1/usernames/users', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://www.roblox.com' },
            body: JSON.stringify({ usernames: [username], excludeBannedUsers: true }), redirect: 'manual', signal: AbortSignal.timeout(10000)
          });
          if (!upstream.ok) { await upstream.body?.cancel(); json(res, 502, { error: `Roblox user lookup HTTP ${upstream.status}` }); return true; }
          const result = (await upstream.json())?.data?.[0];
          if (!Number.isSafeInteger(result?.id) || result.id <= 0) { json(res, 404, { error: 'Username not found' }); return true; }
          json(res, 200, { id: result.id, name: String(result.name || username).slice(0, 80), displayName: String(result.displayName || result.name || username).slice(0, 80), isSelf: result.id === userId });
          return true;
        }
        const targetId = data?.userId;
        if (!Number.isSafeInteger(targetId) || targetId <= 0 || targetId === userId) { json(res, 400, { error: 'Invalid target user' }); return true; }
        const action = url.pathname === '/api/friend-request' ? 'request-friendship' : url.pathname === '/api/friend-request/accept' ? 'accept-friend-request' : url.pathname === '/api/friend-request/decline' ? 'decline-friend-request' : null;
        if (!action) { json(res, 404, { error: 'Unsupported friend action' }); return true; }
        const target = `https://friends.roblox.com/v1/users/${targetId}/${action}`;
        const headers = { Cookie: `.ROBLOSECURITY=${session.cookie}`, Origin: 'https://www.roblox.com', 'Content-Type': 'application/json' };
        let upstream = await friendFetchImpl(target, { method: 'POST', headers, body: '{}', redirect: 'manual', signal: AbortSignal.timeout(10000) });
        const csrf = upstream.status === 403 ? upstream.headers.get('x-csrf-token') : null;
        if (csrf) {
          await upstream.body?.cancel();
          headers['x-csrf-token'] = csrf;
          upstream = await friendFetchImpl(target, { method: 'POST', headers, body: '{}', redirect: 'manual', signal: AbortSignal.timeout(10000) });
        }
        await upstream.body?.cancel();
        json(res, upstream.ok ? 200 : upstream.status, upstream.ok ? { ok: true } : { error: `Roblox declined this friend action (HTTP ${upstream.status})` });
      } catch { json(res, 502, { error: 'Roblox friends request failed' }); }
      return true;
    }
    if (req.headers.origin !== clientOrigin && !(req.method === 'GET' && !req.headers.origin && readRoute(url.pathname))) {
      json(res, 403, { error: 'Same origin required' });
      return true;
    }
    if (url.pathname === '/api/proxy/discard') {
      if (req.method !== 'POST' || !activeSession(req)) { json(res, 401, { error: 'Local session required' }); return true; }
      // Do not read or forward telemetry bodies. Close after draining locally.
      for await (const _ of req) { /* discard */ }
      res.writeHead(204).end();
      return true;
    }
    if (url.pathname === '/api/session' && req.method === 'DELETE') {
      const id = sessionId(req);
      if (id) sessions.delete(id);
      res.setHeader('Set-Cookie', `${sessionName}=; HttpOnly; SameSite=Strict; Path=/api${clientOrigin.startsWith('https:') ? '; Secure' : ''}; Max-Age=0`);
      res.writeHead(204).end();
      return true;
    }
    if (url.pathname === '/api/session' && req.method === 'POST') {
      if (!req.headers['content-type']?.startsWith('application/json')) {
        json(res, 415, { error: 'JSON required' });
        return true;
      }
      try {
        const data = JSON.parse((await readBody(req, 8192)).toString('utf8'));
        let value = data?.cookie;
        if (typeof value === 'string' && value.startsWith('.ROBLOSECURITY=')) value = value.slice('.ROBLOSECURITY='.length);
        if (typeof value !== 'string' || value.length < 50 || value.length > 4096 || !/^[\x21-\x3A\x3C-\x7E]+$/.test(value)) {
          json(res, 400, { error: 'Invalid cookie format' });
          return true;
        }
        const previousId = sessionId(req);
        if (previousId) sessions.delete(previousId);
        const id = randomBytes(32).toString('hex');
        sessions.set(id, { cookie: value, expiresAt: now() + idleLimitMs, lastJoin: null, contentEvents: [], nextContentSeq: 1 });
        res.setHeader('Set-Cookie', `${sessionName}=${id}; HttpOnly; SameSite=Strict; Path=/api${clientOrigin.startsWith('https:') ? '; Secure' : ''}`);
        res.writeHead(204).end();
      } catch {
        json(res, 400, { error: 'Invalid session request' });
      }
      return true;
    }
    if (contentRoutes.has(url.pathname) || readRoute(url.pathname)) {
      const isRead = Boolean(readRoute(url.pathname));
      if (req.method !== (isRead ? 'GET' : 'POST') || url.search.length > 2048) {
        json(res, 404, { error: 'Unsupported content request' });
        return true;
      }
      const session = activeSession(req);
      if (!session) {
        json(res, 401, { error: 'Local alt session missing or expired' });
        return true;
      }
      const record = (status, outcome) => {
        session.contentEvents.push({ seq: session.nextContentSeq++, path: url.pathname, upstreamHttpStatus: status, outcome });
        if (session.contentEvents.length > 20) session.contentEvents.shift();
      };
      try {
        const body = isRead ? null : await readBody(req, 2 * 1024 * 1024);
        const headers = { Origin: 'https://play.roblox.com' };
        if (isRead && /\/is-private-playtester$/.test(url.pathname)) headers.Cookie = `.ROBLOSECURITY=${session.cookie}`;
        if (!isRead) headers['Content-Type'] = req.headers['content-type'] || 'application/json';
        for (const [name, value] of Object.entries(req.headers)) {
          if (name === 'accept' || name === 'accept-language' || name === 'user-agent' || name.startsWith('rbx-') || name.startsWith('roblox-') || name.startsWith('x-rbx-') || name.startsWith('x-roblox-')) {
            if (typeof value === 'string' && value.length <= 2048) headers[name] = value;
          }
        }
        const upstreamUrl = (isRead ? readRoute(url.pathname) : contentRoutes.get(url.pathname)) + url.search;
        async function fetchContent() {
          let upstream = await contentFetchImpl(upstreamUrl, { method: req.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(15000) });
          let retried = false;
          if (url.pathname === '/api/proxy/asset-batch' && upstream.status === 429) {
            const retryAfter = Number(upstream.headers.get('retry-after'));
            await upstream.body?.cancel();
            await new Promise(resolve => setTimeout(resolve, Number.isFinite(retryAfter) && retryAfter >= 0 ? Math.min(retryAfter * 1000, 2000) : 700));
            upstream = await contentFetchImpl(upstreamUrl, { method: req.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(15000) });
            retried = true;
          }
          if (upstream.status >= 300 && upstream.status < 400) throw new Error('Unexpected redirect');
          const chunks = [];
          let length = 0;
          for await (const chunk of upstream.body || []) {
            length += chunk.length;
            if (length > 16 * 1024 * 1024) throw new Error('Upstream response too large');
            chunks.push(chunk);
          }
          return { status: upstream.status, type: upstream.headers.get('content-type') || 'application/octet-stream', body: Buffer.concat(chunks), retried };
        }
        let result;
        if (url.pathname === '/api/proxy/asset-batch') {
          const key = createHash('sha256').update(body).update(JSON.stringify(headers)).digest('hex');
          const cached = assetCache.get(key);
          if (cached && now() < cached.expires) result = { ...cached.result, cached: true };
          else {
            let pending = assetPending.get(key);
            if (!pending) {
              pending = fetchContent().then(value => {
                if (value.status === 200) {
                  if (assetCache.size >= 100) assetCache.delete(assetCache.keys().next().value);
                  assetCache.set(key, { result: value, expires: now() + 30 * 1000 });
                }
                return value;
              }).finally(() => assetPending.delete(key));
              assetPending.set(key, pending);
            }
            result = await pending;
          }
        } else result = await fetchContent();
        let outcome = result.status >= 200 && result.status < 300 ? (result.cached ? 'cached response' : result.retried ? 'upstream response after 429 retry' : 'upstream response') : 'upstream HTTP error';
        if (url.pathname === '/api/proxy/asset-batch' && result.status === 200 && result.type.includes('json')) {
          try {
            const parsed = JSON.parse(result.body.toString('utf8'));
            const rows = Array.isArray(parsed?.locations) ? parsed.locations : [];
            const errors = Array.isArray(parsed?.errors) ? parsed.errors.length : 0;
            if (rows.length || errors) outcome += `; batch entries=${rows.length}, errors=${errors}, missing locations=${rows.filter(row => !row?.location && !row?.url && !row?.assetUrl).length}`;
          } catch { /* response shape is diagnostic only */ }
        }
        record(result.status, outcome);
        res.writeHead(result.status, { 'Content-Type': result.type }).end(result.body);
      } catch {
        record(null, 'upstream request failed');
        json(res, 502, { error: 'Roblox content request failed' });
      }
      return true;
    }
    const joinPath = url.pathname.slice('/api/join'.length);
    if (req.method !== 'POST' || !joinPaths.has(joinPath)) {
      json(res, 404, { error: 'Unsupported join path' });
      return true;
    }
    const session = activeSession(req);
    if (!session) {
      json(res, 401, { error: 'Local alt session missing or expired' });
      return true;
    }
    try {
      const body = await readBody(req);
      const requestHeaders = Object.keys(req.headers).filter(name =>
        name === 'content-type' || name === 'accept' || name === 'accept-language' ||
        name === 'user-agent' || name.startsWith('rbx-') ||
        name.startsWith('roblox-') || name.startsWith('x-roblox-') ||
        name.startsWith('x-rbx-')).sort();
      let requestFields = [];
      try {
        const parsedBody = JSON.parse(body.toString('utf8'));
        if (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
          requestFields = Object.keys(parsedBody).filter(name => /^[A-Za-z0-9_]{1,64}$/.test(name)).slice(0, 32).sort();
        }
      } catch { /* body shape is diagnostic only */ }
      const headers = {
        'Content-Type': req.headers['content-type'] || 'application/json',
        Cookie: `.ROBLOSECURITY=${session.cookie}`,
        // Controlled comparison with the extension's first-party request.
        // The incoming browser request must originate on this site's exact origin.
        Origin: 'https://play.roblox.com',
        'rbx-user-agent': 'Roblox/Darwin'
      };
      // Preserve WebClient join context, while retaining the local session as
      // the only credential and overriding the experimental client identity.
      for (const name of requestHeaders) {
        if (name === 'content-type' || name === 'rbx-user-agent' || name === 'x-csrf-token') continue;
        const value = req.headers[name];
        if (typeof value === 'string' && value.length <= 2048) headers[name] = value;
      }
      const forwardedHeaders = Object.keys(headers).filter(name => name.toLowerCase() !== 'cookie' && name.toLowerCase() !== 'x-csrf-token').map(name => name.toLowerCase()).sort();
      const upstreamUrl = `https://gamejoin.roblox.com${joinPath}`;
      let upstream = await fetchImpl(upstreamUrl, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(15000) });
      const csrf = upstream.status === 403 ? upstream.headers.get('x-csrf-token') : null;
      if (csrf) {
        await upstream.body?.cancel();
        headers['x-csrf-token'] = csrf;
        upstream = await fetchImpl(upstreamUrl, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(15000) });
      }
      const raw = await upstream.text();
      const patched = upstream.ok ? patchJoinResponse(raw) : raw;
      let joinStatus = null;
      try {
        const parsed = JSON.parse(raw);
        if (Number.isInteger(parsed?.status) && parsed.status >= 0 && parsed.status <= 9999) joinStatus = parsed.status;
      } catch { /* upstream did not return JSON */ }
      session.lastJoin = {
        path: joinPath,
        upstreamHttpStatus: upstream.status,
        joinStatus,
        routePatched: patched !== raw,
        routeState: joinRouteState(raw, patched),
        csrfRetried: Boolean(csrf),
        requestHeaders,
        forwardedHeaders,
        requestFields,
        upstreamOrigin: 'https://play.roblox.com',
        outcome: upstream.ok ? 'upstream response' : 'upstream HTTP error'
      };
      res.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8' }).end(patched);
    } catch {
      session.lastJoin = { path: joinPath, upstreamHttpStatus: null, joinStatus: null, routePatched: false, csrfRetried: false, outcome: 'upstream request failed' };
      json(res, 502, { error: 'Roblox join request failed' });
    }
    return true;
  };
  handle.hasSession = req => Boolean(activeSession(req));
  handle.hasValidatedSession = req => Boolean(activeSession(req)?.userId);
  return handle;
}
