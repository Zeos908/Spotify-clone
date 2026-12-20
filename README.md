# Oto — a Spotify-style J-pop player

A Spotify-like music web app focused on J-pop. Browse charts, anime hits and
artists, search in Japanese or romaji, build playlists, and play full songs,
or play your own MP3s.

> **Just want to play your own MP3s?** There are offline apps for your own files:
> [Oto for Windows](desktop/README.md) and [Oto for Android](mobile/README.md).
> Download them from the [Releases](../../releases) page.

## Where the music comes from

| Source | Used for | Notes |
| --- | --- | --- |
| **[Deezer API](https://developers.deezer.com/api)** | Catalog: search, artists, albums, playlists, J-pop charts | Free, no key. Large J-pop/anime catalog (YOASOBI, Ado, Kenshi Yonezu, Mrs. GREEN APPLE…). Its own audio is limited to 30-second previews. |
| **YouTube** | Full-length playback | Needs a free YouTube Data API key. Each Deezer track is matched to a YouTube video (official uploads and "Topic" audio preferred; covers, live and karaoke versions are penalized) and played in the official embedded player. |
| **Your files** | Full-length offline playback | MP3, M4A, FLAC, OGG, WAV… Tags and cover art are read in the browser and files are stored in IndexedDB. Nothing is uploaded. |

Without a YouTube key the app plays Deezer's 30-second previews. If a YouTube
video won't play (removed, region-blocked, embedding disabled), the next best
match is tried automatically, then the preview. In the Now Playing panel,
"Wrong song? Pick another video" lets you choose a different match, and the
app remembers your choice.

## Getting started

Requires Node 20+.

```bash
npm install
npm run dev        # http://localhost:5173
```

### Turning on full songs

1. Open the [YouTube Data API v3 page](https://console.cloud.google.com/apis/library/youtube.googleapis.com)
   in Google Cloud Console and click **Enable**. Create a project first if asked.
2. Go to **APIs & Services → Credentials → Create credentials → API key**.
3. Recommended: restrict the key to *YouTube Data API v3* and to your site's
   address (e.g. `http://localhost:5173/*`).
4. Paste it in the app under **Settings**, or put it in `.env`:

   ```bash
   cp .env.example .env   # then set VITE_YOUTUBE_API_KEY=...
   ```

The free quota is 10,000 units/day. Matching a new song costs about 101 units
(one search plus one details lookup), so roughly 99 new songs a day. Matches
are cached in the browser, so replays don't use any quota.

> A key in `.env` is baked into the built JavaScript, where anyone who loads
> the site can read it. For a public deployment, leave `.env` empty and paste
> the key in Settings instead, or restrict the key to your domain.

## Features

- Home with J-pop charts, anime, decades and chill playlists, popular artists, trending tracks and recently played
- Search with top result, songs, artists, albums and playlists, plus browse tiles (City Pop, Vocaloid, Ghibli…)
- Artist pages (popular tracks, discography filters, related artists), album and playlist pages with color-matched headers
- Player: queue, shuffle, repeat / repeat-one, seek, volume, OS media keys, restores your queue after a reload
- Your Library: Liked Songs, your own playlists (create, rename, describe, add/remove songs), saved albums/artists/playlists, Local Files
- Now Playing panel with video, match picker and queue; floating mini video when the panel is closed
- Drag and drop audio files anywhere to import them
- Responsive layout with a phone mini-player, full-screen Now Playing view and bottom navigation
- Keyboard: <kbd>Space</kbd> play/pause · <kbd>Ctrl/⌘</kbd>+<kbd>←</kbd>/<kbd>→</kbd> previous/next · <kbd>Ctrl/⌘</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd> volume · <kbd>Ctrl/⌘</kbd>+<kbd>K</kbd> search

All data (library, playlists, settings, matches, files) stays in your browser's
local storage and IndexedDB.

## Scripts

```bash
npm run dev        # dev server
npm run build      # typecheck + production build into dist/
npm run preview    # serve the production build
npm test           # unit tests (Vitest)
npm run typecheck
```

## Deploying

`npm run build` produces a fully static site in `dist/`: no backend, and
hash-based routes so deep links work anywhere. Upload it to any static host
(GitHub Pages, Netlify, Cloudflare Pages, an S3 bucket…). Remember to add the
deployed domain to your API key's website restrictions.

## Project layout

```
src/
  api/        Deezer client (JSONP), curated J-pop catalog, YouTube search + match scoring
  player/     Playback engine: YouTube IFrame player, preview/local <audio>, fallbacks
  store/      Zustand stores: player/queue, library, local files, settings, UI
  lib/        Queue logic, IndexedDB file storage, formatting, hooks
  components/ Sidebar, player bar, Now Playing panel, track list, cards, menus
  pages/      Home, Search, Artist, Album, Playlist, Liked Songs, Local Files, Settings
```

## Notes

- YouTube's API terms require the embedded player to stay visible (at least
  200×200) while it plays, so the video shows in the Now Playing panel, or as
  a floating mini player when that panel is closed.
- Deezer search results can include covers and instrumental versions near the
  top. Artist and album pages are the surest way to find the original release.
- This is a personal project modeled on Spotify's interface. It isn't
  affiliated with Spotify, Deezer or YouTube.
