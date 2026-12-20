/*
 * Storage. Everything lives in IndexedDB inside the app's own data folder:
 *   tracks  - song info (no audio)
 *   audio   - the audio file itself, keyed by track id
 *   covers  - { full, thumb } images, keyed by a hash of the image bytes
 *   kv      - small things: liked songs, playlists
 */
'use strict'

const DB = (() => {
  let opening = null

  function open() {
    opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('oto', 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio')
        if (!db.objectStoreNames.contains('covers')) db.createObjectStore('covers')
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv')
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
      req.onblocked = () => reject(new Error('Database is blocked by another window'))
    })
    return opening
  }

  const done = (req) =>
    new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })

  /** Run `fn(stores)` in one transaction; resolves with its result once committed. */
  async function tx(names, mode, fn) {
    const db = await open()
    return new Promise((resolve, reject) => {
      const t = db.transaction(names, mode)
      const stores = Object.fromEntries(names.map((n) => [n, t.objectStore(n)]))
      let result
      t.oncomplete = () => resolve(result)
      t.onerror = () => reject(t.error)
      t.onabort = () => reject(t.error || new Error('Transaction aborted'))
      Promise.resolve(fn(stores)).then((r) => (result = r), (e) => {
        try {
          t.abort()
        } catch {}
        reject(e)
      })
    })
  }

  return {
    open,
    allTracks: () => tx(['tracks'], 'readonly', (s) => done(s.tracks.getAll())),
    putTrack: (track) => tx(['tracks'], 'readwrite', (s) => s.tracks.put(track)),
    putTracks: (tracks) => tx(['tracks'], 'readwrite', (s) => tracks.forEach((t) => s.tracks.put(t))),
    addSong: (track, audio, cover) =>
      tx(['tracks', 'audio', 'covers'], 'readwrite', (s) => {
        s.tracks.put(track)
        if (audio) s.audio.put(audio, track.id) // the Android app keeps songs as files instead
        if (cover) s.covers.put(cover.value, cover.id)
      }),
    putCover: (id, value) => tx(['covers'], 'readwrite', (s) => s.covers.put(value, id)),
    deleteSongs: (ids) =>
      tx(['tracks', 'audio'], 'readwrite', (s) =>
        ids.forEach((id) => {
          s.tracks.delete(id)
          s.audio.delete(id)
        }),
      ),
    deleteCovers: (ids) => tx(['covers'], 'readwrite', (s) => ids.forEach((id) => s.covers.delete(id))),
    audio: (id) => tx(['audio'], 'readonly', (s) => done(s.audio.get(id))),
    cover: (id) => tx(['covers'], 'readonly', (s) => done(s.covers.get(id))),
    coverIds: () => tx(['covers'], 'readonly', (s) => done(s.covers.getAllKeys())),
    get: (key) => tx(['kv'], 'readonly', (s) => done(s.kv.get(key))),
    set: (key, value) => tx(['kv'], 'readwrite', (s) => s.kv.put(value, key)),
  }
})()
