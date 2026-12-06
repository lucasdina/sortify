import { normalizeTag, uniqueTags } from "./tags.js";
import { createLogger } from "./logger.js";
import { createRateLimiter } from "./rate-limiter.js";
import { lastFmIntervalMs } from "./config.js";
import { readPersistentTags, writePersistentTags } from "./tag-cache.js";

const log = createLogger("lastfm");
const rateLimit = createRateLimiter(lastFmIntervalMs);

async function fetchLastFmTagsFromApi(apiKey: string, params: URLSearchParams): Promise<string[]> {
  if (!apiKey) {
    return [];
  }
  params.set("api_key", apiKey);
  params.set("format", "json");
  params.set("autocorrect", "1");
  const url = `https://ws.audioscrobbler.com/2.0/?${params.toString()}`;
  try {
    const response = await rateLimit(() => fetch(url, { signal: AbortSignal.timeout(3500) }));
    if (!response.ok) {
      log.warn("lastfm request non-200", { status: response.status, method: params.get("method"), artist: params.get("artist") });
      return [];
    }
    const payload = (await response.json()) as {
      toptags?: { tag?: Array<{ name?: string; count?: number | string }> };
    };
    return uniqueTags(
      (payload.toptags?.tag ?? [])
        .map((tag) => ({
          name: tag.name ?? "",
          count: typeof tag.count === "number" ? tag.count : Number.parseInt(String(tag.count ?? "0"), 10)
        }))
        .filter((entry) => entry.name.length > 0)
        .sort((a, b) => b.count - a.count)
        .map((entry) => entry.name)
    );
  } catch (err) {
    log.warn("lastfm tags fetch failed", { method: params.get("method"), artist: params.get("artist"), track: params.get("track"), err });
    return [];
  }
}

type LastFmTagResult = {
  trackTags: string[];
  artistTags: string[];
  albumTags: string[];
};

type LastFmTagCaches = {
  trackTags: Map<string, string[]>;
  artistTags: Map<string, string[]>;
  albumTags: Map<string, string[]>;
};

// L1 (in-memory) + L2 (SQLite tag_cache) lookup. Empty lists only exist in L1,
// so a failed/empty fetch is retried on the next scan or server restart.
function cachedLookup(cache: Map<string, string[]>, key: string): string[] | null {
  if (cache.has(key)) {
    return cache.get(key) ?? [];
  }
  const persisted = readPersistentTags(key);
  if (persisted) {
    cache.set(key, persisted);
    return persisted;
  }
  return null;
}

function cachedStore(cache: Map<string, string[]>, key: string, tags: string[]): void {
  cache.set(key, tags);
  writePersistentTags(key, tags);
}

export async function fetchLastFmTags(
apiKey: string,
  artist: string,
  title: string,
  album: string | null | undefined,
  caches: LastFmTagCaches
): Promise<LastFmTagResult> {
  if (!artist || !title) {
    return { trackTags: [], artistTags: [], albumTags: [] };
  }
  const normalizedArtist = normalizeTag(artist);
  const normalizedTitle = normalizeTag(title);
  const normalizedAlbum = album ? normalizeTag(album) : "";

  const trackTagsPromise = (async () => {
    const key = `lastfm:track:${normalizedArtist}::${normalizedTitle}`;
    const cached = cachedLookup(caches.trackTags, key);
    if (cached) {
      return cached;
    }
    const tags = await fetchLastFmTagsFromApi(
      apiKey,
      new URLSearchParams({ method: "track.getTopTags", artist, track: title })
    );
    cachedStore(caches.trackTags, key, tags);
    return tags;
  })();

  const artistTagsPromise = (async () => {
    const key = `lastfm:artist:${normalizedArtist}`;
    const cached = cachedLookup(caches.artistTags, key);
    if (cached) {
      return cached;
    }
    const tags = await fetchLastFmTagsFromApi(
      apiKey,
      new URLSearchParams({ method: "artist.getTopTags", artist })
    );
    cachedStore(caches.artistTags, key, tags);
    return tags;
  })();

  const albumTagsPromise = (async () => {
    if (!album || album === "Unknown Album") {
      return [] as string[];
    }
    const key = `lastfm:album:${normalizedArtist}::${normalizedAlbum}`;
    const cached = cachedLookup(caches.albumTags, key);
    if (cached) {
      return cached;
    }
    const tags = await fetchLastFmTagsFromApi(
      apiKey,
      new URLSearchParams({ method: "album.getTopTags", artist, album })
    );
    cachedStore(caches.albumTags, key, tags);
    return tags;
  })();

  const [trackTags, artistTags, albumTags] = await Promise.all([trackTagsPromise, artistTagsPromise, albumTagsPromise]);
  return { trackTags, artistTags, albumTags };
}
