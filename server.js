import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSessionProxy } from './session-proxy.js';
import { createGameCatalog } from './games.js';
import { createEngineRelay } from './engine-relay.js';
import { attachGameRelay } from './game-relay.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/nettrace.js', ['nettrace.js', 'text/javascript; charset=utf-8']],
  ['/join-patch.js', ['join-patch.js', 'text/javascript; charset=utf-8']],
  ['/content-patch.js', ['content-patch.js', 'text/javascript; charset=utf-8']],
  ['/stub.js', ['stub.js', 'text/javascript; charset=utf-8']],
  ['/game-transport.js', ['game-transport.js', 'text/javascript; charset=utf-8']]
]);
export const validPlaceId = value => typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
export const engineBase = upload => {
  if (!/^version-[a-f0-9]{16}$/.test(upload)) throw new Error('Unexpected Roblox version');
  return `https://setup.rbxcdn.com/webclient/${upload}-RobloxWebClient`;
};
export function createServer(versionProvider = async () => {
  const response = await fetch('https://clientsettings.roblox.com/v2/client-version/WebClientApp', { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Roblox version service returned ${response.status}`);
  return response.json();
}, accessProvider = async origin => {
  const response = await fetch('https://gamejoin.roblox.com/v1/join-game', {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'rbx-user-agent,content-type'
    },
    signal: AbortSignal.timeout(10000)
  });
  return {
    status: response.status,
    allowed: response.headers.get('access-control-allow-origin') === origin &&
      response.headers.get('access-control-allow-credentials') === 'true'
  };
}, sessionProxy = createSessionProxy(), catalogProvider = createGameCatalog(), { publicOrigin = null, engineFetch = fetch } = {}) {
  if (publicOrigin) {
    const parsed = new URL(publicOrigin);
    if (parsed.protocol !== 'https:' || parsed.origin !== publicOrigin || parsed.username || parsed.password) {
      throw new Error('PUBLIC_ORIGIN must be an HTTPS origin without a path');
    }
  }
  const relayEngine = createEngineRelay(engineFetch, req => sessionProxy.hasSession?.(req));
  const server = http.createServer(async (req, res) => {
    const clientOrigin = publicOrigin || `http://127.0.0.1:${req.socket.localPort}`;
    const socketOrigin = clientOrigin.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'self' https://setup.rbxcdn.com 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' ${socketOrigin} https://setup.rbxcdn.com https://clientsettingscdn.roblox.com https://clientsettings.roblox.com https://www.roblox.com https://users.roblox.com https://locale.roblox.com https://gamejoin.roblox.com https://apis.roblox.com https://economy.roblox.com https://thumbnails.roblox.com https://assetdelivery.roblox.com https://*.rbxcdn.com https://*.qdmux.roblox.com:*; img-src 'self' data: blob: https://*.rbxcdn.com; style-src 'self'; base-uri 'none'; form-action 'none'; frame-src 'none'`);
    const url = new URL(req.url, 'http://localhost');
    if (publicOrigin) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    if (await sessionProxy(req, res, url, clientOrigin)) return;
    if (await relayEngine(req, res, url)) return;
    if (req.method !== 'GET') return void res.writeHead(405).end('Method not allowed');
    if (url.pathname === '/healthz') return void res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('ok');
    if (url.pathname === '/api/games' || url.pathname === '/api/search') {
      try {
        const query = url.searchParams.get('q') || '';
        if (url.pathname === '/api/search' && (query.trim().length < 2 || query.length > 80)) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: 'Search must be 2–80 characters' }));
          return;
        }
        const games = url.pathname === '/api/search' ? await catalogProvider.searchGames(query) : await catalogProvider.topGames();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ games }));
      } catch {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: 'Roblox discovery unavailable' }));
      }
      return;
    }
    if (url.pathname === '/api/access') {
      try {
        const result = await accessProvider(clientOrigin);
        res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(result));
      } catch (error) {
        res.writeHead(502, {'Content-Type':'application/json'}).end(JSON.stringify({error:error.message}));
      }
      return;
    }
    if (url.pathname === '/api/engine') {
      try {
        const data = await versionProvider();
        const cdnBase = engineBase(data.clientVersionUpload);
        const base = url.searchParams.get('relay') === '1'
          ? `${clientOrigin}/api/engine-file/${data.clientVersionUpload}-RobloxWebClient`
          : cdnBase;
        res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({version:data.version,base}));
      } catch (error) {
        res.writeHead(502, {'Content-Type':'application/json'}).end(JSON.stringify({error:error.message}));
      }
      return;
    }
    const entry = files.get(url.pathname);
    if (!entry) return void res.writeHead(404).end('Not found');
    try {
      res.writeHead(200, {'Content-Type':entry[1]}).end(await readFile(path.join(root, entry[0])));
    } catch {
      res.writeHead(500).end('Local file unavailable');
    }
  });
  attachGameRelay(server, sessionProxy, publicOrigin);
  return server;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4189);
  const host = process.env.HOST || '127.0.0.1';
  const publicOrigin = process.env.PUBLIC_ORIGIN || (process.env.RENDER_EXTERNAL_HOSTNAME ? `https://${process.env.RENDER_EXTERNAL_HOSTNAME}` : null);
  if (host !== '127.0.0.1' && !publicOrigin) throw new Error('PUBLIC_ORIGIN is required when HOST is not loopback');
  createServer(undefined, undefined, undefined, undefined, { publicOrigin }).listen(port, host, () =>
    console.log(`Web Play alt test v0.0.22: ${publicOrigin || `http://127.0.0.1:${port}`}`));
}
