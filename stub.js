const source = new URL(location.href).searchParams.get('src');
const url = source && new URL(source);
if (!url || url.origin !== 'https://setup.rbxcdn.com' || !/^\/webclient\/version-[a-f0-9]{16}-RobloxWebClient\/WebClient\.js$/.test(url.pathname)) throw new Error('Invalid worker engine source');
importScripts('/nettrace.js');
importScripts('/join-patch.js');
importScripts('/content-patch.js');
importScripts(url.href);
