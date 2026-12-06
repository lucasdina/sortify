import { normalizeTag, uniqueTags } from "./tags.js";
import { createLogger } from "./logger.js";
import { createRateLimiter } from "./rate-limiter.js";
import { musicBrainzIntervalMs } from "./config.js";
import { readPersistentJson, writePersistentJson, readPersistentTags, writePersistentTags } from "./tag-cache.js";

const log = createLogger("musicbrainz");
const rateLimit = createRateLimiter(musicBrainzIntervalMs);

type MusicBrainzTagResult = {
  recordingTags: string[];
  artistTags: string[];
  year: number | null;
};

type RecordingCacheEntry = {
  recordingTags: string[];
  year: number | null;
  artistMbid: string;
};

const musicBrainzHeaders = {
  "User-Agent": "Sortify/0.1 ( self-hosted metadata enrich )"
};

// MusicBrainz recommends ~1 req/s; sustained scan bursts can trip their 503
// rate-limit page. Back off and retry once before treating the call as failed.
async function fetchMusicBrainzJson(url: string): Promise<Response> {
  let response = await rateLimit(() => fetch(url, {
    signal: AbortSignal.timeout(5000),
    headers: musicBrainzHeaders
  }));
  if (response.status === 503) {
    log.warn("musicbrainz rate limited (503), retrying after backoff", { url });
    await new Promise((resolve) => setTimeout(resolve, 5000));
    response = await rateLimit(() => fetch(url, {
      signal: AbortSignal.timeout(5000),
      headers: musicBrainzHeaders
    }));
  }
  return response;
}

async function fetchMusicBrainzArtistTags(cache: Map<string, string[]>, artistMbid: string): Promise<string[]> {
  if (!artistMbid) {
    return [];
  }
  if (cache.has(artistMbid)) {
    return cache.get(artistMbid) ?? [];
  }
  const persisted = readPersistentTags(`mb:artist:${artistMbid}`);
  if (persisted) {
    cache.set(artistMbid, persisted);
    return persisted;
  }
  const url = `https://musicbrainz.org/ws/2/artist/${encodeURIComponent(artistMbid)}?fmt=json&inc=tags`;
  try {
    const response = await fetchMusicBrainzJson(url);
    if (!response.ok) {
      cache.set(artistMbid, []);
      return [];
    }
    const payload = (await response.json()) as { tags?: Array<{ name?: string; count?: number | string }> };
    const tags = uniqueTags(
      (payload.tags ?? [])
        .map((tag) => ({
          name: tag.name ?? "",
          count: typeof tag.count === "number" ? tag.count : Number.parseInt(String(tag.count ?? "0"), 10)
        }))
        .filter((entry) => entry.name.length > 0)
        .sort((a, b) => b.count - a.count)
        .map((entry) => entry.name)
    );
    cache.set(artistMbid, tags);
    writePersistentTags(`mb:artist:${artistMbid}`, tags);
    return tags;
  } catch (err) {
    log.warn("musicbrainz artist tags fetch failed", { artistMbid, err });
    cache.set(artistMbid, []);
    return [];
  }
}

function readRecordingCache(key: string): RecordingCacheEntry | null {
  const parsed = readPersistentJson(key) as RecordingCacheEntry | null;
  if (!parsed || !Array.isArray(parsed.recordingTags)) {
    return null;
  }
  return parsed;
}

export async function fetchMusicBrainzTags(artist: string, title: string, cache: Map<string, string[]>): Promise<MusicBrainzTagResult> {
  if (!artist || !title) {
    return { recordingTags: [], artistTags: [], year: null };
  }
  const recordingKey = `mb:recording:${normalizeTag(artist)}::${normalizeTag(title)}`;
  const cachedRecording = readRecordingCache(recordingKey);
  if (cachedRecording) {
    const artistTags = await fetchMusicBrainzArtistTags(cache, cachedRecording.artistMbid);
    return {
      recordingTags: cachedRecording.recordingTags,
      artistTags,
      year: cachedRecording.year
    };
  }
  const query = new URLSearchParams({
    query: `recording:"${title}" AND artist:"${artist}"`,
    fmt: "json",
    inc: "artist-credits+tags",
    limit: "5"
  });
  const url = `https://musicbrainz.org/ws/2/recording?${query.toString()}`;
  try {
    const response = await fetchMusicBrainzJson(url);
    if (!response.ok) {
      log.warn("musicbrainz recording non-200", { status: response.status, artist, title });
      return { recordingTags: [], artistTags: [], year: null };
    }
    const payload = (await response.json()) as {
      recordings?: Array<{
        score?: number | string;
        tags?: Array<{ name?: string; count?: number | string }>;
        "first-release-date"?: string;
        "artist-credit"?: Array<{ artist?: { id?: string } }>;
      }>;
    };
    const recordings = payload.recordings ?? [];
    if (!recordings.length) {
      log.debug("musicbrainz no recordings found", { artist, title });
      // Stable fact: no matching recording. Persist so we don't re-query every scan.
      writePersistentJson(recordingKey, { recordingTags: [], year: null, artistMbid: "" });
      return { recordingTags: [], artistTags: [], year: null };
    }
    const rankedRecordings = [...recordings].sort((a, b) => {
      const scoreA = typeof a.score === "number" ? a.score : Number.parseInt(String(a.score ?? "0"), 10);
      const scoreB = typeof b.score === "number" ? b.score : Number.parseInt(String(b.score ?? "0"), 10);
      return scoreB - scoreA;
    });
    const selected = rankedRecordings.filter((recording) => {
      const score = typeof recording.score === "number" ? recording.score : Number.parseInt(String(recording.score ?? "0"), 10);
      return score >= 70;
    });
    const sample = (selected.length ? selected : rankedRecordings).slice(0, 3);
    const bestDate = sample
      .map((recording) => recording["first-release-date"] ?? "")
      .find((value) => value.length >= 4) ?? "";
    const year = Number.parseInt(bestDate.slice(0, 4), 10);
    const recordingTags = uniqueTags(
      sample.flatMap((recording) =>
        (recording.tags ?? [])
          .map((tag) => ({
            name: tag.name ?? "",
            count: typeof tag.count === "number" ? tag.count : Number.parseInt(String(tag.count ?? "0"), 10)
          }))
          .filter((entry) => entry.name.length > 0)
          .sort((a, b) => b.count - a.count)
          .map((entry) => entry.name)
      )
    );
    const artistMbid = sample[0]?.["artist-credit"]?.[0]?.artist?.id ?? "";
    const artistTags = await fetchMusicBrainzArtistTags(cache, artistMbid);
    const result: MusicBrainzTagResult = {
      recordingTags,
      artistTags,
      year: Number.isNaN(year) ? null : year
    };
    writePersistentJson(recordingKey, {
      recordingTags: result.recordingTags,
      year: result.year,
      artistMbid
    });
    return result;
  } catch (err) {
    log.warn("musicbrainz recording fetch failed", { artist, title, err });
    return { recordingTags: [], artistTags: [], year: null };
  }
}
