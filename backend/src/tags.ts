export type RankedTagSource = {
  source: "base" | "musicbrainz-recording" | "musicbrainz-artist" | "lastfm-track" | "lastfm-artist" | "lastfm-album" | "audio";
  weight: number;
  tags: string[];
};

const lowSignalTags = new Set(["decade", "low tempo", "mid tempo", "year"]);

function isDecadeTag(tag: string): boolean {
  return /^(?:\d{2}|\d{3}|\d{4})s$/.test(tag);
}

export function tagWeight(tag: string): number {
  if (isDecadeTag(tag) || tag === "decade") {
    return 0.12;
  }
  if (lowSignalTags.has(tag)) {
    return 0.45;
  }
  return 1;
}

export function isPrimaryClusterTag(tag: string): boolean {
  if (!tag) {
    return false;
  }
  if (lowSignalTags.has(tag)) {
    return false;
  }
  return true;
}

export function normalizeTag(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+and\s+/g, " & ")
    .replace(/\s+n\s+/g, " & ")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ");
}

const wordBoundaryCache = new Map<string, RegExp>();

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWholeWord(tag: string, word: string): boolean {
  let pattern = wordBoundaryCache.get(word);
  if (!pattern) {
    pattern = new RegExp(`(^|[^a-z0-9&/])${escapeRegExp(word)}($|[^a-z0-9&/])`);
    wordBoundaryCache.set(word, pattern);
  }
  return pattern.test(tag);
}

export function buildTagStems(tags: string[]): Map<string, string> {
  const sorted = [...new Set(tags)].sort((a, b) => a.length - b.length || a.localeCompare(b));
  const stems = new Map<string, string>();
  for (const tag of sorted) {
    let stem = tag;
    for (const candidate of sorted) {
      if (candidate.length >= tag.length) break;
      if (candidate.length >= 3 && tag.includes(candidate) && hasWholeWord(tag, candidate)) {
        stem = candidate;
        break;
      }
    }
    stems.set(tag, stem);
  }
  return stems;
}

/**
 * Tags that describe mood, key, tempo, production, or origin rather than a
 * musical genre. They can never anchor a weekly tag cluster — historically the
 * most frequent tags were dominated by these, producing sets like
 * "Major Key & Bright" or "Chill & Laid Back". Extend as new non-genre tags
 * appear in the library.
 */
export const NON_ANCHOR_TAGS = new Set([
  // key / theory
  "major key",
  "minor key",
  // tempo
  "fast",
  "slow",
  "upbeat",
  "fast tempo",
  "slow tempo",
  "high tempo",
  "mid tempo",
  "low tempo",
  // mood / energy / texture
  "bright",
  "dark",
  "chill",
  "chilly",
  "energetic",
  "energy",
  "high energy",
  "laid back",
  "melancholic",
  "driving",
  "mellow",
  "moody",
  "calm",
  "gentle",
  "warm",
  "organic",
  "textural",
  "positive",
  "euphoric",
  "uplifting",
  "groove",
  "danceable",
  "soothing",
  "atmospheric",
  "dreamy",
  "cinematic",
  "epic",
  "intense",
  "happy",
  "sad",
  "lively",
  "feel good",
  "relaxing",
  "nostalgic",
  "anthemic",
  "soulful",
  "smooth",
  "party",
  // activity / production
  "dance",
  "club",
  "workout",
  "acoustic",
  "live",
  "instrumental",
  "cover",
  "remix",
  "rarity",
  "demo",
  "processed", // production-state descriptor, not a genre
  // umbrella descriptor too broad to define a set (subgenres anchor their own)
  "electronic",
  // performer descriptors
  "singers",
  "singer",
  "vocalist",
  "vocalists",
  "male vocalists",
  "female vocalists",
  "actors",
  "actresses",
  "guitarist",
  "guitarists",
  "band",
  "bands",
  // region / language / origin
  "american",
  "canadian",
  "australian",
  "new zealand",
  "aotearoa",
  "british",
  "english",
  "scottish",
  "irish",
  "german",
  "french",
  "italian",
  "spanish",
  "latin",
  "uk",
  "usa",
  "mexican",
  "brazilian",
  "indian",
  "japanese",
  "korean",
  "chinese",
  "russian",
  "arabic",
  "hindi",
  "african",
  "european",
  "europe",
  "america"
]);

/**
 * Whether a stem may anchor a weekly tag cluster. Genres pass; mood/key/
 * tempo/origin descriptors, decades, and digit-bearing junk tags
 * ("2008 universal fire victim") do not.
 */
export function isGenreAnchorTag(tag: string): boolean {
  if (!tag || lowSignalTags.has(tag) || isDecadeTag(tag) || NON_ANCHOR_TAGS.has(tag)) {
    return false;
  }
  if (/\d/.test(tag)) {
    return false;
  }
  if (/ key$/.test(tag)) {
    return false;
  }
  return true;
}

export function uniqueTags(tags: string[]): string[] {
  return [...new Set(
    tags
      .map(normalizeTag)
      .filter((tag) => {
        if (tag.length <= 1) return false;
        if (/^\d+$/.test(tag)) return false;
        return true;
      })
  )].slice(0, 40);
}

export function mergeRankedTagSources(sources: RankedTagSource[], limit = 40): string[] {
  const scoredTags = new Map<
    string,
    {
      score: number;
      sourceCount: number;
      bestRank: number;
      hasAudio: boolean;
      hasExternalMetadata: boolean;
      hasHeuristic: boolean;
    }
  >();
  for (const source of sources) {
    const tags = uniqueTags(source.tags);
    tags.forEach((tag, index) => {
      const entry = scoredTags.get(tag) ?? {
        score: 0,
        sourceCount: 0,
        bestRank: Number.POSITIVE_INFINITY,
        hasAudio: false,
        hasExternalMetadata: false,
        hasHeuristic: false
      };
      const rankWeight = Math.max(0.24, 1 - index * 0.08);
      entry.score += source.weight * rankWeight * tagWeight(tag);
      entry.sourceCount += 1;
      entry.bestRank = Math.min(entry.bestRank, index);
      if (source.source === "audio") {
        entry.hasAudio = true;
      } else if (source.source === "base") {
        entry.hasHeuristic = true;
      } else {
        entry.hasExternalMetadata = true;
      }
      scoredTags.set(tag, entry);
    });
  }
  return [...scoredTags.entries()]
    .map(([tag, entry]) => ({
      tag,
      score:
        entry.score +
        Math.max(0, entry.sourceCount - 1) * 0.38 +
        (entry.hasAudio && entry.hasExternalMetadata ? 0.18 : 0) +
        (entry.hasHeuristic && entry.hasExternalMetadata ? 0.08 : 0),
      bestRank: entry.bestRank,
      sourceCount: entry.sourceCount
    }))
    .sort((a, b) => b.score - a.score || b.sourceCount - a.sourceCount || a.bestRank - b.bestRank || a.tag.localeCompare(b.tag))
    .slice(0, limit)
    .map((entry) => entry.tag);
}

export function deriveBaseTags(
  title: string,
  artist: string,
  year: number | null,
  rawGenres: string[],
  bpm: number | null
): string[] {
  const tags = [...rawGenres];
  if (year) {
    tags.push(`${Math.floor(year / 10) * 10}s`, "decade");
  }
  if (bpm && Number.isFinite(bpm)) {
    if (bpm < 95) {
      tags.push("low tempo", "chill");
    } else if (bpm > 130) {
      tags.push("high energy", "dance");
    } else {
      tags.push("mid tempo");
    }
  }
  const text = `${title} ${artist}`.toLowerCase();
  if (/(acoustic|unplugged|folk)/.test(text)) {
    tags.push("acoustic");
  }
  if (/(live|session)/.test(text)) {
    tags.push("live");
  }
  if (/(remix|remaster|mix|version|edit)/.test(text)) {
    tags.push("electronic");
  }
  if (/\b(instrumental)\b/.test(text)) {
    tags.push("instrumental");
  }
  if (/\b(cover)\b/.test(text)) {
    tags.push("cover");
  }
  if (/\b(demo|bonus track|b side|b side)\b/.test(text)) {
    tags.push("rarity");
  }
  if (/\b(extended|radio edit|club mix)\b/.test(text)) {
    tags.push("remix");
  }
  return uniqueTags([...tags, ...detectLanguageTags(title, artist)]);
}

export function detectLanguageTags(title: string, artist: string): string[] {
  const text = `${title} ${artist}`;
  const tags: string[] = [];
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(text)) tags.push("japanese");
  if (/[\uAC00-\uD7AF]/.test(text)) tags.push("korean");
  if (/[\u4E00-\u9FFF]/.test(text)) tags.push("chinese");
  if (/[\u0400-\u04FF]/.test(text)) tags.push("russian");
  if (/[\u0600-\u06FF]/.test(text)) tags.push("arabic");
  if (/[\u0900-\u097F]/.test(text)) tags.push("hindi");
  return tags;
}
