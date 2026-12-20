# Oto for Windows

A desktop music player for your own MP3s, in the same style as the Oto web app.
It works offline and doesn't use any online music services.

## Install

Download from the repository's **Releases** page:

- **Oto-Setup-x.y.z.exe** installs Oto and adds Start menu and desktop shortcuts.
- **Oto-Portable-x.y.z.exe** runs without installing.

The files aren't code-signed, so Windows SmartScreen may show "Windows protected
your PC". Click **More info**, then **Run anyway**.

## What it does

- **Add music:** pick files or a whole folder, or drag them onto the window.
  MP3, M4A, AAC, FLAC, WAV and OGG files play.
  - Oto copies each song into its own data folder (`%APPDATA%\Oto`), so your
    library still works if you move or delete the originals.
  - Duplicate files are skipped.
- **Reads song info from tags:**
  - ID3v2.2, v2.3 and v2.4 tags, ID3v1 tags and embedded cover art.
  - Older Japanese MP3s with Shift_JIS tags show correctly instead of garbled text.
  - Files without tags fall back to the file name ("Artist - Title.mp3").
- **Browse** your Songs, Albums, Artists and Liked Songs.
  - Search matches title, artist and album. Hiragana finds katakana, so
    "あいどる" finds "アイドル".
- **Playlists:**
  - Create, rename and delete them.
  - Add songs from the right-click menu or by dragging them onto a playlist.
  - Drag to reorder.
- **Playback:**
  - Shuffle, repeat (all or one), seek, volume and a queue ("Play next" or "Add to queue").
  - Picks up where you left off when you reopen Oto.
- **Windows integration:**
  - Media keys and the Windows media overlay.
  - Play, pause, next and previous buttons on the taskbar thumbnail.
  - Native window buttons.
- **Rename a song:** right-click it → **Rename**, or select it and press F2.
- **Edit info:** fix the title, artist, album, track number, year or cover for
  one song or many at once. Renaming and editing only change Oto's library,
  not your files.
- **Even out volume:** brings the quiet and loud parts of songs closer together,
  so you don't have to keep reaching for the volume. Loud parts still sound
  louder, just by less. Turn it on with the sound-wave button next to the
  queue button. Right-click that button, or use the **⚙** button at the top,
  for its settings:
  - **Strength:** Gentle, Medium or Strong. This sets how close together the
    parts end up.
  - **Response:** Smooth, Balanced or Quick. This sets how fast it reacts when
    a song gets louder or quieter.
  - **Right now** shows what it's doing to the song that's playing.
  - **Advanced** has sliders for threshold, ratio, attack, release and boost,
    and a button to go back to Medium and Balanced.

  It is off until you turn it on, and it never lets the sound clip.

### Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Space | Play / pause |
| Ctrl+→ / Ctrl+← | Next / previous song |
| Shift+→ / Shift+← | Skip forward / back 5 seconds |
| Ctrl+↑ / Ctrl+↓, M | Volume up / down, mute |
| Ctrl+S / Ctrl+R | Shuffle / repeat |
| Ctrl+F | Search |
| Ctrl+O / Ctrl+Shift+O | Add files / add a folder |
| Ctrl+N | New playlist |
| Ctrl+A, ↑ / ↓, Enter, Delete | Select songs, play them, remove them |
| F2 | Rename the selected song |
| Alt+← / Alt+→ | Back / forward |

## Development

The app is plain HTML, CSS and JavaScript in `app/` (no build step), wrapped in
Electron (`main.js`, `preload.js`).

```bash
cd desktop
npm install
npm start                # run the app
npm test                 # tag reader and Even out volume unit tests
npm run test:electron    # end-to-end test that drives the real app
npm run dist             # Windows installer + portable exe in dist/ (run on Windows)
```

- On Linux, run the end-to-end test under `xvfb-run -a`.
- Building the NSIS installer on Linux or macOS needs Wine. The portable exe
  and zip build without it: `npx electron-builder --win portable zip`.
- The **Desktop app** GitHub workflow builds both on Windows and runs the
  end-to-end test against the packaged `Oto.exe`. Pushing a `desktop-v*` tag
  publishes a release.
- Even out volume is [`app/leveler.js`](app/leveler.js): a gentle compressor
  with a soft knee, a makeup boost and a safety limiter. It runs in an
  AudioWorklet between the song and the volume control. The phone app uses
  the same file, and the Android player runs a Java copy of the same maths.
- `npm run icons` redraws the icons from `build/make-icons.js`. It needs a
  Chromium binary, set with the `CHROMIUM` variable.

| Path | What's in it |
| --- | --- |
| `app/app.js` | UI, library, playlists, player and queue |
| `app/tags.js` | ID3 tag reader |
| `app/db.js` | IndexedDB storage |
| `main.js` | Window, `app://` protocol, taskbar buttons, window size memory |
| `build/after-pack.js` | Writes the icon and version info into `Oto.exe` |
| `test/` | Unit tests, end-to-end test, generated test MP3s |
