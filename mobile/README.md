# Oto for Android

A phone music player for your own MP3s, in the same style as the Oto web app and
Oto for Windows. It works offline and doesn't use any online music services.

## Install

1. Download **Oto-x.y.z.apk** on your phone (from the repository's **Releases**
   page, or wherever you were sent it).
2. Open it. The first time, Android asks you to allow your browser or Files app
   to install apps: tap **Settings**, turn on **Allow from this source**, then go
   back and tap **Install**.
3. Play Protect may say it doesn't recognise the app (it isn't from the Play
   Store). Tap **More details → Install anyway**.

Needs Android 8.0 or newer with an up-to-date **Android System WebView** (it
updates through the Play Store). Updating Oto keeps your library, as long as the
new APK is signed with the same key (see *Release signing* below).

## What it does

- **Add music:** pick songs or a whole folder (Your Library → **+**, or the
  button on the Home screen). MP3, M4A, AAC, FLAC, WAV, OGG and Opus play.
  - Oto copies each song into its own storage, so the library still works if
    you move or delete the originals. Duplicates are skipped.
  - Reads ID3v2.2/2.3/2.4 and ID3v1 tags and cover art, including older
    Japanese MP3s with Shift_JIS tags. Untagged files use the file name
    ("Artist - Title.mp3").
- **Home** shows what you played recently, new albums, your playlists and artists.
- **Search** matches titles, artists and albums. Hiragana finds katakana, so
  "あいどる" finds "アイドル".
- **Your Library** lists playlists, albums and artists, with filters and a
  Recents / Alphabetical sort. Liked Songs and All songs are pinned at the top.
- **Playing:**
  - Tap a song to play it. Tap the mini player for the full-screen player
    (swipe down to close it, or swipe sideways to change song).
  - Shuffle, repeat (all / one), seek, like.
  - The queue: **Play next** / **Add to queue** from any song's ⋮ menu (or
    long-press a song). Queued songs play before the rest of the list.
- **Keeps playing in the background** with the screen off. Controls appear in
  the notification and on the lock screen, and headset and Bluetooth buttons
  work. Music pauses for calls and when headphones are unplugged.
- **Playlists:** create them from a song's menu (**Add to playlist → New
  playlist**) or Your Library → **+**. On a playlist, **⊕** adds songs and
  **⋮ → Edit playlist** lets you drag songs into a new order or remove them.
- **Rename a song** from its menu (**⋮ → Rename**, or long-press it), including
  from the full-screen player's **⋮**.
- **Edit song info** (title, artist, album, track, year) from a song's menu.
  Renaming and editing change Oto's library only, not the original file.
- **Delete from Oto** removes a song and its copy. Your original files aren't touched.
- **Even out volume** (Home → **⚙** → **Even out volume**) brings the quiet and
  loud parts of songs closer together, and quiet and loud songs too. Loud parts
  still sound louder, just by less. It has its own settings:
  - **Strength:** Gentle, Medium or Strong.
  - **Response:** Smooth, Balanced or Quick.
  - **Between songs:** Off, Closer (the default) or Same level. Each song's
    loudness is measured once, in the background, and quiet songs are turned
    up and loud ones down before they play.
  - A **Right now** meter.
  - **Advanced** sliders (threshold, ratio, attack, release, boost, between
    songs, song level) with a reset.

  It works in the background too, and it is off until you turn it on.
- The back button closes menus and the player, goes back a page, and from
  Home puts Oto in the background (music keeps playing).

Everything stays on the phone. Uninstalling Oto (or clearing its storage)
deletes its copies of your songs and your playlists.

## How it's built

- The UI is plain HTML, CSS and JavaScript in [`www/`](www), with no build step,
  shown in a WebView by [Capacitor](https://capacitorjs.com).
  - [`www/app.js`](www/app.js) is the app.
  - [`www/engine.js`](www/engine.js) handles playback and files. On Android it
    talks to the native side; in a normal browser it uses `<audio>` and IndexedDB
    instead (that's how the UI test runs).
  - The tag reader, database, icons and Even out volume code (`leveler.js`)
    are shared with the desktop app ([`desktop/app`](../desktop/app)).
    `npm run sync` copies them in.
- The native side is in [`android/app/src/main/java/com/oto/player`](android/app/src/main/java/com/oto/player):
  - `PlaybackService` plays music with Media3 ExoPlayer in a media session
    service (background playback, notification, lock screen, audio focus).
  - `OtoPlugin` connects the page to the service and handles picking and
    copying in files.
  - `LevelerProcessor` adds Even out volume to the player's audio chain.
    `Leveler` is a Java copy of `leveler.js`, and a unit test checks that it
    gives the same output. `LevelerState` keeps the settings on the phone.
    That way they also apply when playback starts from a Bluetooth button.
  - `SongLoudness` decodes a song with `MediaCodec` and measures it with
    `LoudnessMeter` (a Java copy of the one in `leveler.js`). The player picks
    up each song's loudness the moment that song's sound starts.
- Song files are stored in the app's private `files/music` folder; song info,
  covers, likes and playlists are in IndexedDB.

## Development

Needs Node 24+, JDK 21 and the Android SDK (platform 37, build-tools 37).

```bash
cd mobile
npm install
npm run sync                 # copy shared code + web app into android/
cd android && ./gradlew assembleDebug   # app/build/outputs/apk/debug/app-debug.apk
```

Try the UI in a browser with `npm run serve` (then open http://127.0.0.1:8080 in
a phone-sized window).

### Tests

- `npm test` runs [`test/ui.e2e.js`](test/ui.e2e.js): the whole UI in a
  phone-sized Chromium (set `CHROMIUM` to a Chrome/Chromium binary). It imports
  songs, plays them, uses the queue, shuffle and repeat, makes and edits a
  playlist, searches, edits and deletes songs, and uses Even out volume on a
  test tone and a quiet song (`desktop/test/loud-and-quiet.mp3`,
  `desktop/test/quiet-song.mp3`). Then it checks everything is
  kept after a reload.
- `cd android && ./gradlew testDebugUnitTest` unit-tests the native Even out
  volume code.
- `npm run test:android` runs [`test/android.e2e.js`](test/android.e2e.js)
  against an emulator or phone over adb with a debug APK (`APK=...`). It checks
  importing, playback through the native player, background playback with the
  notification and lock screen, and media buttons. It checks that the native
  player evens out the test tone, and that everything is restored after a
  restart.

GitHub Actions ([`.github/workflows/android.yml`](../.github/workflows/android.yml))
runs both (the emulator test on Android 14), builds the APKs, and on an
`android-v*` tag attaches the APK to a release.

### Release signing

Android only installs an update over an existing install if both are signed
with the same key, so keep the key safe and never commit it.

- **CI:** add two repository secrets, `OTO_KEYSTORE_BASE64` (the keystore file,
  base64-encoded) and `OTO_KEYSTORE_PASSWORD`. Without them the release APK is
  built unsigned.
- **Locally:** create `android/keystore.properties` (ignored by git):

  ```properties
  storeFile=/path/to/oto-release.jks
  storePassword=...
  keyAlias=oto
  ```

To make a new key: `keytool -genkeypair -keystore oto-release.jks -storetype PKCS12 -alias oto -keyalg RSA -keysize 4096 -validity 36500 -dname "CN=Oto"`.
Bump `versionCode` and `versionName` in `android/app/build.gradle` (and
`version` in `package.json`) for each release.
