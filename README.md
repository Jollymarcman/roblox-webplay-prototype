# Roblox Web Play prototype v0.0.19

Experimental self-hosted Roblox WebClient with a live top-ten list, search, place-ID launch, friends, and incoming requests. Visual rendering and authenticated gameplay vary by experience and browser.

**Hosted site:** [roblox-webplay-prototype.onrender.com](https://roblox-webplay-prototype.onrender.com/). Visitors can open it directly without running Node. Use only a disposable alt account for authenticated testing.

## Host for visitors on Render

The included [`render.yaml`](render.yaml) creates one Node.js Web Service. Visitors use its HTTPS URL; they do not install Node or run a local server.

1. Sign in to [Render](https://dashboard.render.com/) with an account you control and connect the [GitHub repository](https://github.com/Jollymarcman/roblox-webplay-prototype).
2. Select **New → Blueprint**, choose this repository, and apply its `render.yaml`. The service runs `npm test` during deployment and `npm start` afterward.
3. Open the service URL shown by Render. Confirm `/healthz` responds `ok` before entering any alt cookie. Keep the service to one instance: sessions are held only in that instance's memory.

Render supplies `PORT` and `RENDER_EXTERNAL_HOSTNAME`; the app binds to `0.0.0.0`, checks the exact HTTPS site origin on session-changing requests, and sets a `Secure`, `HttpOnly`, `SameSite=Strict` browser session cookie. If you add a custom domain, set `PUBLIC_ORIGIN` in the service environment to its exact `https://` origin, with no trailing slash. Do not add a second public hostname while using cookie authentication.

**Security choice:** Every player who enters a `.ROBLOSECURITY` value sends that full Roblox session credential to the Render-hosted server. The service operator and hosting infrastructure can access it. Only use a disposable alt account; never use your main account. Do not invite other people to enter cookies unless they understand and accept that trust boundary. This prototype is not Roblox OAuth and has no official public game-join authorization. See [SECURITY.md](SECURITY.md).

Render's free service can [sleep after 15 minutes without inbound traffic](https://render.com/docs/free). A sleep, restart, or deploy erases all in-memory sessions. This also means returning visitors may need to reconnect their alt. Live gameplay on Render has not yet been verified.

**Blocked Roblox network test:** Tick **Relay engine downloads through this site** before Play. This streams versioned Roblox CDN files through Render, without forwarding the browser's cookie or other credentials to the CDN. It requires an active disposable-alt site session and limits concurrent requests. This is a partial transport test: the live game WebTransport connection still goes directly from the browser to `*.qdmux.roblox.com`, and some other engine requests still go directly to Roblox. A network blocking Roblox may still prevent gameplay. Relaying a ~100 MB engine download also uses Render bandwidth.

If startup fails, the diagnostic now distinguishes a missing site session, a Roblox authentication HTTP response, and a network failure reaching Roblox authentication. An upstream HTTP 401 means the hosted server contacted Roblox but Roblox did not accept the alt cookie; a network failure reports HTTP 502. Do not send the cookie when sharing diagnostics.

## Run locally

You do **not** need administrator permission. Install [Node.js 20 or newer](https://nodejs.org/), then in PowerShell:

```powershell
git clone https://github.com/Jollymarcman/roblox-webplay-prototype.git
cd roblox-webplay-prototype
npm test
npm start
```

Open **http://127.0.0.1:4189**. If port 4189 is occupied:

```powershell
$env:PORT = '4190'
npm start
```

The default local server binds only to `127.0.0.1`. For an external Node host other than Render, set `HOST=0.0.0.0`, the platform's `PORT`, and `PUBLIC_ORIGIN` to the exact HTTPS URL before starting. Put the server behind HTTPS. Do not expose a plain HTTP credential form.

## GitHub Pages

[The Pages site](https://jollymarcman.github.io/roblox-webplay-prototype/) is static project information. It does not run gameplay or accept a Roblox cookie. Use the [Render service](https://roblox-webplay-prototype.onrender.com/) for hosted gameplay.

## Current limits

- Roblox's WebClient may render some UI, avatars, or animations differently. HTTP 200 for an asset does not guarantee it rendered.
- The join request uses experimental `Origin: https://play.roblox.com` and `rbx-user-agent: Roblox/Darwin` headers. Roblox may restrict this behavior or enforce account rules.
- The friends panel uses cookie-authenticated Roblox website endpoints. Roblox may reject actions, require verification, or change the APIs.
- Known event and screenshot upload paths are intercepted locally. A complete no-telemetry guarantee for Roblox's proprietary engine has not been established.
- The proxy permits only fixed Roblox destinations. No requests go to ZzzzHub. No extensions or native Roblox Player are required on the playing device.
- Render's public HTTP/WebSocket port cannot directly accept the engine's HTTP/3 WebTransport connection. A WebSocket-to-WebTransport bridge would need to preserve the engine's datagrams and streams and connect onward to Roblox; this has not been implemented or validated.

Tests use mocked authenticated responses; live hosted gameplay and social actions require manual disposable-alt testing.
