<p align="center">
  <img src="./frontend/public/sortify_logo.svg" alt="Sortify" width="180" />
</p>

# Sortify

It's a self-hosted playlist assistant for Navidrome. It scans your library, stores metadata locally, and generates recommended playlists from the web UI. It does NOT touch your files metadata and instead stores it in a local SQLite database, keeping your files safe and untouched.

## Screenshot

![Sortify app screenshot](./.github/assets/screenshot-1.webp)

## Requirements

- Navidrome
- Last.FM API key

## Docker build

```
services:
  sortify:
    image: "ghcr.io/lklynet/sortify:latest"
    container_name: sortify
    ports:
      - "3001:3001"
    restart: unless-stopped
    volumes:
      - ./data:/data
```

Change `./data` if you want data to persist through container restarts.

## Configuration

All settings can be updated via the app UI. It supports these environment variables:

- `PORT`
- `SUBSONIC_URL`
- `SUBSONIC_USER`
- `SUBSONIC_PASSWORD`
- `LASTFM_API_KEY`
- `MAX_TRACKS_PER_PLAYLIST`
- `SORTIFY_DB_PATH` (path to the SQLite database; defaults to `data/sortify.db`)
- `SORTIFY_PYTHON` (Python interpreter used for local audio analysis; defaults to `python3`)
- `AUDIO_ANALYSIS_ENABLED` (set to `false` to disable local audio analysis)

## Playlist modes

In the **Current playlists** panel, the mode button is icon-only. Clicking it cycles through:

- **↻ Weekly (dynamic):** replaced by Sortify on refresh cycles.
- **📌 Pinned:** keeps the playlist in place, but refreshes its tracks.
- **🔒 Locked:** keeps the playlist exactly as-is, with no automatic changes.

## Features

- **Radio playlists** — pick 1–12 seed tracks and Sortify infers a taste profile (shared genre tags, BPM, energy, release year), then fills out a **Pinned** playlist with the **most similar** tracks in the library — ranked by closeness to your seeds, not a random sample of matching tracks. A quick way to build a "station" around a few songs you love.
- **Weekly email digest** — optionally configure SMTP in the UI; on each weekly refresh Sortify emails you a summary of the playlists it generated.
- **Fewest-listens priority** — per-playlist toggle that re-ranks a playlist's tracks to surface the ones you've listened to least, so you hear more of your library instead of the same favorites.
- **Local audio analysis** — BPM, energy, and other audio features are computed locally from your files (no external audio API), which powers mood- and BPM-aware playlist generation.

## Changelog

### 2026-12-05 — Radio playlist similarity

Radio playlists (📻 seed tracks) now actually sound like your seeds. The old derivation kept *every* tag the seeds shared — for a handful of tracks that often meant only meta tags like `2020s`/`decade` — and then filled the playlist with a **random** sample of everything that matched. A drum & bass radio playlist could therefore pull in pop and metal tracks that merely happened to be from the same decade.

- **Meta tags no longer drive the filter.** Era/decade/year and tempo-label tags (the low-signal tags the analyzer already down-weights for clustering) are excluded when picking the seed filter tags.
- **Distinctive tags, strongest pair first.** Candidate tags are ranked by how many seeds carry them and how rare they are in the whole library, so a shared genre tag like `jungle` beats an everywhere-shared mood tag like `bright`. Tag pairs are then tried in that order until one leaves a pool that can fill the playlist; if no pair works, it steps back to the single strongest tag before giving up on tags entirely.
- **Closest matches instead of random.** Every track in the pool is scored by similarity to the seed set — weighted tag overlap (78%) plus audio-feature similarity across BPM, energy, danceability, valence, and mood (22%) — and the playlist is filled from the top of that ranking.
- **Refresh heals old playlists.** Refreshing a radio playlist re-derives its filter from the current seeds and re-ranks the pool, so playlists created by the old logic fix themselves on the next refresh without re-saving seeds.

## License

AGPL-3.0-or-later
