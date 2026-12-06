import { getTagCacheStmt, setTagCacheStmt } from "./db.js";

// SQLite-backed L2 cache for tag lookups (Last.fm / MusicBrainz). The in-memory
// Maps passed around by scan.ts stay the L1 hot layer; these helpers are only
// hit on an L1 miss.
//
// Deliberate: empty tag lists are NOT persisted. Failed or empty fetches
// (rate limits, no data, transient errors) only live in L1 for the current
// process, so the next scan (or server restart) retries them.

export function readPersistentJson(key: string): unknown | null {
  const row = getTagCacheStmt.get(key) as { tags_json: string } | undefined;
  if (!row) {
    return null;
  }
  try {
    return JSON.parse(row.tags_json);
  } catch {
    return null;
  }
}

export function writePersistentJson(key: string, value: unknown): void {
  setTagCacheStmt.run(key, JSON.stringify(value), new Date().toISOString());
}

export function readPersistentTags(key: string): string[] | null {
  const parsed = readPersistentJson(key);
  if (!Array.isArray(parsed)) {
    return null;
  }
  return parsed.filter((tag): tag is string => typeof tag === "string");
}

export function writePersistentTags(key: string, tags: string[]): void {
  if (tags.length === 0) {
    return;
  }
  writePersistentJson(key, tags);
}
