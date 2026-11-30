// Public Roblox discovery endpoints. No Roblox session cookie is sent.
const sessionId = '00000000-0000-4000-8000-000000000014';
const topUrl = `https://apis.roblox.com/explore-api/v1/get-sort-content?sessionId=${sessionId}&sortId=top-playing-now`;

function safeIcon(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'tr.rbxcdn.com' || url.hostname.endsWith('.rbxcdn.com')) ? url.href : null;
  } catch { return null; }
}
const validId = value => Number.isSafeInteger(value) && value > 0;
function gameRows(rows, limit) {
  const seen = new Set();
  return rows.filter(row => {
    if (!validId(row?.universeId) || !validId(row?.rootPlaceId) || seen.has(row.universeId)) return false;
    seen.add(row.universeId);
    return true;
  }).slice(0, limit).map(row => ({
    universeId: row.universeId,
    placeId: String(row.rootPlaceId),
    name: typeof row.name === 'string' ? row.name.slice(0, 120) : `Place ${row.rootPlaceId}`,
    creator: typeof row.creatorName === 'string' ? row.creatorName.slice(0, 80) : null,
    playing: Number.isSafeInteger(row.playerCount) && row.playerCount >= 0 ? row.playerCount : null,
    icon: null
  }));
}

export function createGameCatalog({ fetchImpl = fetch, now = Date.now } = {}) {
  let topCache = null;
  let topExpires = 0;
  const searches = new Map();
  async function getJson(url) {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(8000), redirect: 'manual' });
    if (!response.ok) throw new Error(`Roblox discovery HTTP ${response.status}`);
    return response.json();
  }
  async function withIcons(games) {
    if (!games.length) return games;
    const ids = games.map(game => game.universeId).join(',');
    try {
      const data = await getJson(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${ids}&size=150x150&format=Png&isCircular=false`);
      const icons = new Map((Array.isArray(data?.data) ? data.data : []).map(row => [row.targetId, row.imageUrl]));
      for (const game of games) game.icon = safeIcon(icons.get(game.universeId));
    } catch { /* names and place IDs remain usable if thumbnails fail */ }
    return games;
  }
  async function topGames() {
    if (topCache && now() < topExpires) return topCache;
    const data = await getJson(topUrl);
    const games = await withIcons(gameRows(Array.isArray(data?.games) ? data.games : [], 10));
    if (!games.length) throw new Error('Roblox chart returned no games');
    topCache = games;
    topExpires = now() + 2 * 60 * 1000;
    return games;
  }
  async function searchGames(query) {
    const normalized = String(query || '').trim();
    if (normalized.length < 2 || normalized.length > 80) throw new Error('Search must be 2–80 characters');
    const cached = searches.get(normalized.toLowerCase());
    if (cached && now() < cached.expires) return cached.games;
    const url = `https://apis.roblox.com/search-api/omni-search?searchQuery=${encodeURIComponent(normalized)}&sessionId=${sessionId}&pageType=all`;
    const data = await getJson(url);
    const rows = (Array.isArray(data?.searchResults) ? data.searchResults : [])
      .filter(group => group.contentGroupType === 'Game')
      .flatMap(group => Array.isArray(group.contents) ? group.contents : []);
    const games = await withIcons(gameRows(rows, 30));
    if (searches.size >= 30) searches.delete(searches.keys().next().value);
    searches.set(normalized.toLowerCase(), { games, expires: now() + 60 * 1000 });
    return games;
  }
  return { topGames, searchGames };
}
