# Roblox Web Play prototype v0.0.16

Experimental, self-hosted Roblox browser client. It has a live top-ten list, experience search, place-ID launch, friends, and incoming friend requests. Gameplay uses Roblox's WebClient engine and a local Node.js proxy. Visual rendering and authenticated social actions are still being tested.

## Run locally

You do **not** need administrator permission. Install [Node.js 20 or newer](https://nodejs.org/), then in PowerShell:

```powershell
git clone https://github.com/Jollymarcman/roblox-webplay-prototype.git
cd roblox-webplay-prototype
npm test
npm start
```

Open **http://127.0.0.1:4189** in a browser. Use a browser profile that has never held your main Roblox account. Enter only a disposable alt account's `.ROBLOSECURITY` value in the local page. Never paste the cookie into GitHub, chat, screenshots, issues, or the GitHub Pages site. The Roblox cookie is held only in local server memory; the browser receives an opaque HttpOnly session cookie. Click **Clear local session** or stop Node to erase the local session.

If port 4189 is occupied, set another port before starting:

```powershell
$env:PORT = '4190'
npm start
```

Then open `http://127.0.0.1:4190`. The server binds only to `127.0.0.1`; other devices cannot connect to it by default. Internet access to Roblox's API, asset CDN, and gameplay domains is still required.

## GitHub Pages

[The Pages site](https://jollymarcman.github.io/roblox-webplay-prototype/) is a static project and setup page. **It cannot run gameplay or accept a Roblox cookie.** GitHub Pages cannot host this Node.js backend, and the WebClient requires the backend for authentication, join routing, and selected content requests. Run the commands above for gameplay testing.

## Current limits

- Roblox's WebClient may render some UI, avatars, or animations differently. Diagnostics shows the selected WebGPU/WebGL renderer and asset-batch results; HTTP 200 does not guarantee every asset rendered.
- The game join uses experimental `Origin: https://play.roblox.com` and `rbx-user-agent: Roblox/Darwin` headers. Roblox may restrict this behavior or enforce account rules. Use only a disposable alt.
- The friends panel uses cookie-authenticated Roblox website endpoints. Roblox may reject actions, require verification, or change the APIs. The username lookup uses a public Roblox endpoint without the alt cookie.
- Known event and screenshot upload paths are intercepted locally. A complete no-telemetry guarantee for Roblox's proprietary engine has not been established.
- The local proxy only permits fixed Roblox destinations. No requests go to ZzzzHub. No extensions or native Roblox Player are required on the playing device.

For implementation details and access restrictions, see [SECURITY.md](SECURITY.md). Tests use mocked authenticated responses; live gameplay and social actions require manual disposable-alt testing.

