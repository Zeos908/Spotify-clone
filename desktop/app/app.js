/* Oto: a music player for your own files. Plain JS, no build step. */
'use strict'
;(() => {
  // ---------------------------------------------------------------- helpers
  const $ = (sel, root = document) => root.querySelector(sel)
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c])
  const icon = (name, cls = '') =>
    `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`
  const setIcon = (el, name) => {
    el.innerHTML = icon(name)
    el.dataset.icon = name
  }
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
  const uid = () => crypto.randomUUID()
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
  const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const r = String(s % 60).padStart(2, '0')
    return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
  }
  const fmtLength = (sec) => fmtTime(Math.round(Number.isFinite(sec) ? sec : 0))
  function fmtLong(sec) {
    const s = Math.round(sec || 0)
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    if (h) return `${h} hr ${m} min`
    if (m >= 10 || s % 60 === 0) return `${m} min`
    return m ? `${m} min ${s % 60} sec` : `${s} sec`
  }
  function fmtDate(ts) {
    const day = 86400000
    const diff = Date.now() - ts
    if (diff < day) return 'Today'
    if (diff < 2 * day) return 'Yesterday'
    if (diff < 7 * day) return `${Math.floor(diff / day)} days ago`
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  }
  function fmtBytes(n) {
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
    if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
    return `${(n / 1024 ** 3).toFixed(2)} GB`
  }
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')

  /** Lowercase, width-normalised, hiragana folded to katakana: "あいどる" finds "アイドル". */
  function fold(s) {
    return String(s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
  }

  const ARTIST_SPLIT = /\s*(?:,|;|、|×|\s+feat\.?\s+|\s+ft\.\s+|\s+featuring\s+)\s*/i
  const splitArtists = (s) => {
    const names = String(s || '').split(ARTIST_SPLIT).map((x) => x.trim()).filter(Boolean)
    return names.length ? names : ['Unknown artist']
  }
  const artistKey = (name) => fold(name).trim()
  const albumArtistOf = (t) => t.albumArtist || splitArtists(t.artist)[0]
  const albumKey = (t) => `${artistKey(albumArtistOf(t))}␟${fold(t.album).trim()}`

  function shuffled(ids, first) {
    const a = ids.slice()
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    if (first != null) {
      const k = a.indexOf(first)
      if (k > 0) [a[0], a[k]] = [a[k], a[0]]
    }
    return a
  }

  function store(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {}
  }
  function load(key, fallback) {
    try {
      const v = localStorage.getItem(key)
      return v == null ? fallback : JSON.parse(v)
    } catch {
      return fallback
    }
  }

  // ---------------------------------------------------------------- library state
  const lib = {
    tracks: new Map(), // id -> track
    liked: new Map(), // id -> time liked
    playlists: [], // { id, name, trackIds, createdAt }
    coverIds: new Set(),
    ready: false,
  }
  let libVersion = 0
  let derivedCache = null

  function derived() {
    if (derivedCache && derivedCache.v === libVersion) return derivedCache
    const albums = new Map()
    const artists = new Map()
    for (const t of lib.tracks.values()) {
      if (t.album) {
        const key = albumKey(t)
        let a = albums.get(key)
        if (!a) albums.set(key, (a = { key, title: t.album, artist: albumArtistOf(t), year: 0, coverId: null, tracks: [], addedAt: 0 }))
        a.tracks.push(t)
        if (!a.coverId && t.coverId) a.coverId = t.coverId
        if (!a.year && t.year) a.year = t.year
        if (t.addedAt > a.addedAt) a.addedAt = t.addedAt
      }
      for (const name of splitArtists(t.artist)) {
        const key = artistKey(name)
        let ar = artists.get(key)
        if (!ar) artists.set(key, (ar = { key, name, coverId: null, tracks: [] }))
        ar.tracks.push(t)
        if (!ar.coverId && t.coverId) ar.coverId = t.coverId
      }
    }
    for (const a of albums.values()) a.tracks.sort(byDiscTrack)
    derivedCache = { v: libVersion, albums, artists }
    return derivedCache
  }
  const byDiscTrack = (a, b) => (a.disc || 1) - (b.disc || 1) || (a.track || 999) - (b.track || 999) || collator.compare(a.title, b.title)

  function changed() {
    libVersion++
  }

  const saveLiked = () => DB.set('liked', [...lib.liked]).catch(storageError)
  const savePlaylists = () => DB.set('playlists', lib.playlists).catch(storageError)
  function storageError(err) {
    console.error(err)
    toast(err && err.name === 'QuotaExceededError' ? 'Your disk is full, so Oto couldn’t save that.' : 'Couldn’t save your library. Try again.')
  }

  const tracksOf = (ids) => ids.map((id) => lib.tracks.get(id)).filter(Boolean)

  // ---------------------------------------------------------------- covers
  const coverCache = new Map() // coverId -> Promise<{thumb, full, color?} | null>
  function loadCover(id) {
    if (!id) return Promise.resolve(null)
    if (!coverCache.has(id)) {
      coverCache.set(
        id,
        DB.cover(id)
          .then((c) => (c && (c.full || c.thumb) ? { thumb: URL.createObjectURL(c.thumb || c.full), full: URL.createObjectURL(c.full || c.thumb), thumbBlob: c.thumb || c.full } : null))
          .catch(() => null),
      )
    }
    return coverCache.get(id)
  }
  const coverObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue
        coverObserver.unobserve(e.target)
        fillCover(e.target)
      }
    },
    { rootMargin: '400px' },
  )
  async function fillCover(img) {
    const c = await loadCover(img.dataset.cover)
    if (!img.isConnected) return
    if (c) img.src = img.dataset.size === 'full' ? c.full : c.thumb
    else img.replaceWith(htmlToNode(placeholder(img.className)))
  }
  function hydrate(root) {
    for (const img of root.querySelectorAll('img[data-cover]:not([src])')) coverObserver.observe(img)
    for (const el of root.querySelectorAll('[data-tint]')) tint(el, el.dataset.tint)
  }
  const placeholder = (cls) => `<div class="${esc(cls)} cover-ph">${icon('music')}</div>`
  function coverHtml(coverId, cls, size = 'thumb') {
    return coverId ? `<img class="${cls}" data-cover="${esc(coverId)}" data-size="${size}" alt="" draggable="false">` : placeholder(cls)
  }
  function htmlToNode(html) {
    const t = document.createElement('template')
    t.innerHTML = html.trim()
    return t.content.firstElementChild
  }

  const colorCache = new Map()
  /** Background colour for a page header, taken from its cover. */
  function coverColor(coverId) {
    if (!colorCache.has(coverId)) {
      colorCache.set(
        coverId,
        loadCover(coverId).then(async (c) => {
          if (!c) return null
          try {
            const bmp = await createImageBitmap(c.thumbBlob, { resizeWidth: 12, resizeHeight: 12 })
            const cv = new OffscreenCanvas(12, 12)
            const cx = cv.getContext('2d')
            cx.drawImage(bmp, 0, 0)
            bmp.close()
            const d = cx.getImageData(0, 0, 12, 12).data
            let r = 0, g = 0, b = 0, w = 0
            for (let i = 0; i < d.length; i += 4) {
              const max = Math.max(d[i], d[i + 1], d[i + 2])
              const min = Math.min(d[i], d[i + 1], d[i + 2])
              const weight = 1 + (max - min) / 32 // favour colourful pixels
              r += d[i] * weight
              g += d[i + 1] * weight
              b += d[i + 2] * weight
              w += weight
            }
            const k = 0.75
            return `rgb(${Math.round((r / w) * k)}, ${Math.round((g / w) * k)}, ${Math.round((b / w) * k)})`
          } catch {
            return null
          }
        }),
      )
    }
    return colorCache.get(coverId)
  }
  async function tint(el, coverId) {
    const color = await coverColor(coverId)
    if (color && el.isConnected) el.style.setProperty('--tint', color)
  }

  /** Delete covers no song uses any more. */
  async function collectCovers() {
    const used = new Set([...lib.tracks.values()].map((t) => t.coverId).filter(Boolean))
    const unused = [...lib.coverIds].filter((id) => !used.has(id))
    if (!unused.length) return
    await DB.deleteCovers(unused).catch(() => {})
    for (const id of unused) {
      lib.coverIds.delete(id)
      const p = coverCache.get(id)
      coverCache.delete(id)
      colorCache.delete(id)
      p?.then((c) => {
        if (c) {
          URL.revokeObjectURL(c.thumb)
          URL.revokeObjectURL(c.full)
        }
      })
    }
  }

  async function makeCover(blob) {
    let bmp
    try {
      bmp = await createImageBitmap(blob)
    } catch {
      return null
    }
    const id = 'c' + hex(await crypto.subtle.digest('SHA-1', await blob.arrayBuffer()))
    if (lib.coverIds.has(id)) {
      bmp.close()
      return { id, value: null }
    }
    const max = 320
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
    let thumb = null
    if (scale < 1 || blob.size > 120000) {
      const w = Math.max(1, Math.round(bmp.width * scale))
      const h = Math.max(1, Math.round(bmp.height * scale))
      const cv = new OffscreenCanvas(w, h)
      const cx = cv.getContext('2d')
      cx.imageSmoothingQuality = 'high'
      cx.drawImage(bmp, 0, 0, w, h)
      thumb = await cv.convertToBlob({ type: 'image/jpeg', quality: 0.86 })
    }
    bmp.close()
    return { id, value: { full: blob, thumb } }
  }

  // ---------------------------------------------------------------- toasts
  function toast(message, { action, onAction, ms = 4000 } = {}) {
    const box = $('#toasts')
    for (const t of box.children) if (t.dataset.msg === message) return
    const el = htmlToNode(`<div class="toast" data-msg="${esc(message)}"><span>${esc(message)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}</div>`)
    if (action) el.querySelector('button').onclick = () => {
      el.remove()
      onAction()
    }
    box.append(el)
    while (box.children.length > 3) box.firstElementChild.remove()
    setTimeout(() => {
      el.classList.add('out')
      setTimeout(() => el.remove(), 250)
    }, ms)
  }

  // ---------------------------------------------------------------- importing
  const AUDIO_EXT = /\.(mp3|m4a|mp4|aac|flac|ogg|oga|opus|wav)$/i
  const MIME_BY_EXT = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav' }
  const isAudio = (f) => AUDIO_EXT.test(f.name) || (f.type || '').startsWith('audio/')
  const imp = { queue: [], total: 0, done: 0, added: 0, dupes: 0, failed: 0, running: false, keys: new Set(), seq: 0 }

  function addFiles(list) {
    const files = [...list].filter(isAudio)
    const ignored = list.length - files.length
    if (!files.length) {
      toast(list.length ? 'Those aren’t audio files Oto can play.' : 'No files found.')
      return
    }
    files.sort((a, b) => collator.compare(a._path || a.webkitRelativePath || a.name, b._path || b.webkitRelativePath || b.name))
    imp.queue.push(...files)
    imp.total += files.length
    imp.ignored = (imp.ignored || 0) + ignored
    renderImport()
    if (!imp.running) runImport()
  }

  async function runImport() {
    imp.running = true
    navigator.storage?.persist?.().catch(() => {})
    let stop = null
    const worker = async () => {
      while (imp.queue.length && !stop) {
        const file = imp.queue.shift()
        try {
          const r = await importOne(file)
          imp[r]++
        } catch (err) {
          console.error('Import failed', file.name, err)
          if (err && err.name === 'QuotaExceededError') stop = err
          imp.failed++
        }
        imp.done++
        renderImport()
        scheduleRender()
      }
    }
    await Promise.all([worker(), worker(), worker()])
    const { added, dupes, failed } = imp
    const extra = imp.queue.length
    Object.assign(imp, { queue: [], total: 0, done: 0, added: 0, dupes: 0, failed: 0, ignored: 0, running: false })
    renderImport()
    renderAll()
    if (stop) {
      toast(`Your disk is full. Added ${plural(added, 'song')}; ${plural(extra + failed, 'file')} weren’t added.`, { ms: 8000 })
      return
    }
    const parts = [added ? `Added ${plural(added, 'song')}` : 'No new songs added']
    if (dupes) parts.push(`${dupes} already in your library`)
    if (failed) parts.push(`${failed} couldn’t be read`)
    toast(parts.join(' · '), { ms: 6000 })
    measureSongs()
  }

  async function fileKey(file, head) {
    const size = file.size
    const first = head.subarray(0, 65536)
    const last = new Uint8Array(await file.slice(Math.max(0, size - 65536)).arrayBuffer())
    const buf = new Uint8Array(first.length + last.length + 8)
    buf.set(first, 0)
    buf.set(last, first.length)
    new DataView(buf.buffer).setFloat64(first.length + last.length, size)
    return hex(await crypto.subtle.digest('SHA-1', buf))
  }

  function probeDuration(blob) {
    return new Promise((resolve) => {
      const a = document.createElement('audio')
      const url = URL.createObjectURL(blob)
      let settled = false
      const finish = (d) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        a.removeAttribute('src')
        a.load()
        URL.revokeObjectURL(url)
        resolve(d)
      }
      const timer = setTimeout(() => finish(NaN), 20000)
      a.preload = 'metadata'
      a.muted = true
      a.onloadedmetadata = () => finish(Number.isFinite(a.duration) ? a.duration : 0)
      a.onerror = () => finish(NaN)
      a.src = url
    })
  }

  async function importOne(file) {
    const size = file.size
    if (!size) return 'failed'
    let head = new Uint8Array(await file.slice(0, Math.min(size, 262144)).arrayBuffer())
    const tagSize = OtoTags.id3v2Size(head)
    if (tagSize > head.length && tagSize <= size) head = new Uint8Array(await file.slice(0, tagSize).arrayBuffer())
    const key = await fileKey(file, head)
    if (imp.keys.has(key)) return 'dupes'
    imp.keys.add(key)
    try {
      const tail = new Uint8Array(await file.slice(Math.max(0, size - 128)).arrayBuffer())
      const tags = OtoTags.readTags(head, tail, file.name)
      const duration = await probeDuration(file)
      if (Number.isNaN(duration)) {
        imp.keys.delete(key)
        return 'failed'
      }
      let cover = null
      if (tags.picture) cover = await makeCover(new Blob([tags.picture.data], { type: tags.picture.mime }))
      const ext = (/\.([a-z0-9]+)$/i.exec(file.name) || [])[1]?.toLowerCase()
      const track = {
        id: uid(),
        key,
        title: tags.title,
        artist: tags.artist,
        album: tags.album,
        albumArtist: tags.albumArtist,
        track: tags.track || 0,
        disc: tags.disc || 0,
        year: tags.year || 0,
        duration,
        coverId: cover ? cover.id : null,
        fileName: file.name,
        size,
        type: file.type || MIME_BY_EXT[ext] || 'audio/mpeg',
        addedAt: Date.now() + imp.seq++ / 1000,
      }
      const audioBlob = file.type ? file : new Blob([file], { type: track.type })
      await DB.addSong(track, audioBlob, cover && cover.value ? cover : null)
      if (cover) lib.coverIds.add(cover.id)
      lib.tracks.set(track.id, track)
      changed()
      return 'added'
    } catch (err) {
      imp.keys.delete(key)
      throw err
    }
  }

  function renderImport() {
    const el = $('#import-status')
    if (!el) return
    if (!imp.running && !imp.queue.length) {
      el.hidden = true
      return
    }
    el.hidden = false
    const pct = imp.total ? (imp.done / imp.total) * 100 : 0
    el.innerHTML = `<div class="import-text"><span>Adding songs…</span><span>${imp.done.toLocaleString()} of ${imp.total.toLocaleString()}</span></div><div class="import-bar"><div style="width:${pct.toFixed(1)}%"></div></div>`
  }

  async function filesFromDrop(dt) {
    const entries = [...dt.items].filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean)
    if (!entries.length) return [...dt.files]
    const out = []
    const readAll = (reader) =>
      new Promise((resolve, reject) => {
        const all = []
        const next = () => reader.readEntries((batch) => (batch.length ? (all.push(...batch), next()) : resolve(all)), reject)
        next()
      })
    async function walk(entry) {
      if (entry.isFile) {
        const f = await new Promise((resolve, reject) => entry.file(resolve, reject))
        f._path = entry.fullPath
        out.push(f)
      } else if (entry.isDirectory) {
        for (const child of await readAll(entry.createReader())) await walk(child)
      }
    }
    for (const e of entries) await walk(e).catch((err) => console.warn('Skipped', e.fullPath, err))
    return out
  }

  // ---------------------------------------------------------------- library edits
  async function deleteSongs(ids) {
    ids = ids.filter((id) => lib.tracks.has(id))
    if (!ids.length) return
    await DB.deleteSongs(ids)
    const gone = new Set(ids)
    for (const id of ids) {
      imp.keys.delete(lib.tracks.get(id).key)
      lib.tracks.delete(id)
      lib.liked.delete(id)
    }
    let playlistsChanged = false
    for (const p of lib.playlists) {
      const before = p.trackIds.length
      p.trackIds = p.trackIds.filter((id) => !gone.has(id))
      if (p.trackIds.length !== before) playlistsChanged = true
    }
    changed()
    saveLiked()
    if (playlistsChanged) savePlaylists()
    player.forget(gone)
    sel.ids.clear()
    collectCovers()
    renderAll()
    toast(`Deleted ${plural(ids.length, 'song')} from Oto`)
  }

  function toggleLike(ids, force) {
    const like = force ?? !ids.every((id) => lib.liked.has(id))
    const now = Date.now()
    ids.forEach((id, i) => (like ? lib.liked.has(id) || lib.liked.set(id, now + i / 1000) : lib.liked.delete(id)))
    saveLiked()
    changed()
    if (route.name === 'liked') renderMain(true)
    else updateLikeButtons()
    renderSidebar()
    toast(like ? (ids.length === 1 ? 'Added to Liked Songs' : `Added ${plural(ids.length, 'song')} to Liked Songs`) : 'Removed from Liked Songs')
  }

  function updateLikeButtons() {
    for (const row of $$('.row[data-id]')) {
      const on = lib.liked.has(row.dataset.id)
      const b = row.querySelector('.like-btn')
      if (b) {
        b.classList.toggle('on', on)
        b.setAttribute('aria-label', on ? 'Remove from Liked Songs' : 'Save to Liked Songs')
      }
    }
    updateNowPlaying()
    renderPanel()
  }

  function createPlaylist(name, trackIds = []) {
    const p = { id: uid(), name: name.trim() || `My Playlist #${lib.playlists.length + 1}`, trackIds: [...new Set(trackIds)], createdAt: Date.now() }
    lib.playlists.unshift(p)
    savePlaylists()
    renderSidebar()
    return p
  }

  function addToPlaylist(p, ids) {
    const have = new Set(p.trackIds)
    const fresh = ids.filter((id) => !have.has(id))
    if (!fresh.length) {
      toast(ids.length === 1 ? `Already in ${p.name}` : `Those songs are already in ${p.name}`)
      return
    }
    p.trackIds.push(...fresh)
    savePlaylists()
    renderSidebar()
    if (route.name === 'playlist' && route.id === p.id) renderMain(true)
    toast(`Added ${fresh.length === 1 ? 'to' : `${plural(fresh.length, 'song')} to`} ${p.name}`)
  }

  function removeFromPlaylist(p, ids) {
    const gone = new Set(ids)
    p.trackIds = p.trackIds.filter((id) => !gone.has(id))
    savePlaylists()
    renderSidebar()
    sel.ids.clear()
    if (route.name === 'playlist' && route.id === p.id) renderMain(true)
    toast(`Removed ${ids.length === 1 ? '1 song' : plural(ids.length, 'song')} from ${p.name}`)
  }

  function movePlaylistTracks(p, ids, beforeId) {
    const moving = new Set(ids)
    const rest = p.trackIds.filter((id) => !moving.has(id))
    let at = beforeId ? rest.indexOf(beforeId) : rest.length
    if (at < 0) at = rest.length
    const ordered = p.trackIds.filter((id) => moving.has(id))
    rest.splice(at, 0, ...ordered)
    p.trackIds = rest
    savePlaylists()
    renderMain(true)
  }

  // ---------------------------------------------------------------- player
  const audio = new Audio()
  audio.preload = 'auto'

  // ---------------------------------------------------------------- even out volume
  // Off, the audio element plays straight to the speakers. The first time this is
  // turned on, the element is routed through Web Audio instead, and stays that way:
  //   audio element → leveler (AudioWorklet, leveler.js) → volume → speakers
  // (turned off again, the leveler just passes the sound through). The volume has
  // to come after the leveler, or turning it down would change how much it does.
  const LV = window.OtoLeveler
  const leveler = {
    settings: LV.sanitize(load('oto:leveler', LV.DEFAULTS)),
    advancedOpen: !!load('oto:levelerAdvanced', false),
    graph: null, // { ctx, node, gain }
    starting: null,
    stats: null, // the processor's latest readings
    applied: null, // the settings the processor last confirmed
  }
  function startLeveler() {
    if (!leveler.starting)
      leveler.starting = (async () => {
        const ctx = new AudioContext()
        await ctx.audioWorklet.addModule('leveler.js')
        const node = new AudioWorkletNode(ctx, 'oto-leveler')
        node.port.onmessage = (e) => {
          if (e.data.type === 'stats') {
            leveler.stats = e.data
            updateLevelerMeter()
          } else if (e.data.type === 'settings') leveler.applied = e.data.settings
        }
        node.port.postMessage({ settings: leveler.settings, song: lufsOf(player.current) })
        const gain = ctx.createGain()
        gain.gain.value = audio.volume
        ctx.createMediaElementSource(audio).connect(node).connect(gain).connect(ctx.destination)
        leveler.graph = { ctx, node, gain }
        applyVolume()
        if (audio.paused) ctx.suspend()
      })().catch((err) => {
        console.error(err)
        leveler.starting = null
        toast('Couldn’t turn on Even out volume. Restart Oto to try again.')
      })
    return leveler.starting
  }
  function setLeveler(changes) {
    leveler.settings = LV.sanitize({ ...leveler.settings, ...changes })
    store('oto:leveler', leveler.settings)
    if (leveler.graph) leveler.graph.node.port.postMessage({ settings: leveler.settings })
    else if (leveler.settings.on) startLeveler()
    updateLevelerButton()
    updateLevelerSettings()
    measureSongs()
  }

  // Between songs: each song's overall loudness is measured once, in the background,
  // and kept with the song. The processor is told the loudness of each song as it starts.
  const lufsOf = (id) => {
    const t = id && lib.tracks.get(id)
    return t && typeof t.lufs === 'number' ? t.lufs : null
  }
  function levelerSong(id) {
    if (leveler.graph) leveler.graph.node.port.postMessage({ song: lufsOf(id) })
  }
  const meas = { running: false, ctx: null }
  const wantMeasuring = () => lib.ready && leveler.settings.on && leveler.settings.match > 0
  /** Measures the songs that haven't been, one at a time: the playing song and the queue first. */
  function measureSongs() {
    if (meas.running || !wantMeasuring()) return
    meas.running = true
    ;(async () => {
      try {
        for (let t; wantMeasuring() && (t = nextToMeasure()); ) {
          let lufs = null
          try {
            lufs = await measureTrack(t.id)
          } catch (err) {
            console.warn('Couldn’t measure', t.title, err)
          }
          if (lib.tracks.get(t.id) !== t) continue // deleted meanwhile
          t.lufs = typeof lufs === 'number' ? Math.round(lufs * 100) / 100 : null
          await DB.putTrack(t).catch(() => {})
          if (t.id === player.current) levelerSong(t.id)
          updateLevelerSongs()
        }
      } finally {
        meas.running = false
        updateLevelerSongs()
      }
    })()
  }
  function nextToMeasure() {
    for (const id of [player.current, ...player.queue.map((q) => q.id)]) {
      const t = id && lib.tracks.get(id)
      if (t && t.lufs === undefined) return t
    }
    for (const t of lib.tracks.values()) if (t.lufs === undefined) return t
    return null
  }
  async function measureTrack(id) {
    const blob = await DB.audio(id)
    if (!blob) return null
    meas.ctx ||= new OfflineAudioContext(1, 1, 44100)
    const buf = await meas.ctx.decodeAudioData(await blob.arrayBuffer())
    const meter = new LV.LoudnessMeter(buf.sampleRate, buf.numberOfChannels)
    const channels = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c))
    const piece = buf.sampleRate * 5
    for (let i = 0; i < buf.length; i += piece) {
      meter.push(channels, Math.min(piece, buf.length - i), i)
      await new Promise((r) => setTimeout(r, 0)) // keep the window responsive
    }
    return meter.result().lufs
  }
  // Let the audio device sleep while nothing is playing.
  let levelerSleep = 0
  audio.addEventListener('play', () => {
    clearTimeout(levelerSleep)
    const g = leveler.graph
    if (g && g.ctx.state !== 'running') g.ctx.resume()
  })
  audio.addEventListener('pause', () => {
    clearTimeout(levelerSleep)
    levelerSleep = setTimeout(() => {
      if (audio.paused && leveler.graph) leveler.graph.ctx.suspend()
      leveler.stats = null
      updateLevelerMeter()
    }, 3000)
  })
  const saved = load('oto:player', {})
  const player = {
    ctx: null, // { kind, id, title, href }
    base: [],
    order: [],
    pos: -1,
    queue: [], // [{ qid, id }]
    current: null,
    fromQueue: false,
    shuffle: !!saved.shuffle,
    repeat: ['off', 'all', 'one'].includes(saved.repeat) ? saved.repeat : 'off',
    volume: Number.isFinite(saved.volume) ? clamp(saved.volume, 0, 1) : 0.8,
    muted: !!saved.muted,
    url: null,
    token: 0,
    errors: 0,
    pendingSeek: 0,

    track() {
      return this.current ? lib.tracks.get(this.current) : null
    },
    get playing() {
      return !!this.current && !audio.paused
    },

    async load(id, { autoplay = true, at = 0 } = {}) {
      const token = ++this.token
      this.current = id
      this.pendingSeek = at
      updateNowPlaying()
      updatePlayingRows()
      renderPanel()
      saveSession()
      const blob = await DB.audio(id).catch(() => null)
      if (token !== this.token) return
      if (!blob) {
        this.failed()
        return
      }
      if (this.url) URL.revokeObjectURL(this.url)
      this.url = URL.createObjectURL(blob)
      levelerSong(id)
      audio.src = this.url
      if (autoplay) this.play()
      else updatePlayState()
    },
    play() {
      if (!this.current) {
        const ids = route.list && route.list.length ? route.list : sortedSongs()
        if (ids.length) playList(ids, -1, route.ctx || { kind: 'songs', title: 'Songs', href: '#/songs' })
        return
      }
      if (!audio.src) {
        this.load(this.current, { at: audio.currentTime || this.pendingSeek })
        return
      }
      audio.play().catch((err) => {
        if (err.name !== 'AbortError') console.warn(err)
      })
    },
    pause() {
      audio.pause()
    },
    toggle() {
      if (this.playing) this.pause()
      else this.play()
    },
    next(auto = false) {
      if (!this.current && !this.queue.length) return
      if (auto && this.repeat === 'one') {
        audio.currentTime = 0
        this.play()
        return
      }
      if (this.queue.length) {
        const item = this.queue.shift()
        this.fromQueue = true
        this.load(item.id)
        return
      }
      if (!this.order.length) {
        audio.currentTime = 0
        this.pause()
        return
      }
      let pos = this.pos + 1
      if (pos >= this.order.length) {
        if (this.shuffle) this.order = shuffled(this.base)
        pos = 0
        if (this.repeat === 'off') {
          this.pos = 0
          this.fromQueue = false
          this.load(this.order[0], { autoplay: false })
          return
        }
      }
      this.pos = pos
      this.fromQueue = false
      this.load(this.order[pos])
    },
    prev() {
      if (!this.current) return
      if (audio.currentTime > 3 || !this.order.length) {
        audio.currentTime = 0
        return
      }
      if (this.fromQueue) {
        this.fromQueue = false
        this.load(this.order[this.pos])
        return
      }
      let pos = this.pos - 1
      if (pos < 0) {
        if (this.repeat !== 'all') {
          audio.currentTime = 0
          return
        }
        pos = this.order.length - 1
      }
      this.pos = pos
      this.load(this.order[pos])
    },
    seek(t) {
      if (!this.current) return
      const d = audio.duration || this.track()?.duration || 0
      audio.currentTime = clamp(t, 0, Math.max(0, d - 0.25))
      updateProgress()
      updatePositionState()
    },
    setShuffle(on) {
      this.shuffle = on
      if (this.order.length) {
        const cur = this.order[this.pos]
        if (on) {
          this.order = shuffled(this.base, cur)
          this.pos = 0
        } else {
          this.order = this.base.slice()
          this.pos = Math.max(0, this.order.indexOf(cur))
        }
      }
      savePrefs()
      saveSession()
      updateModes()
      renderPanel()
    },
    cycleRepeat() {
      this.repeat = this.repeat === 'off' ? 'all' : this.repeat === 'all' ? 'one' : 'off'
      savePrefs()
      updateModes()
    },
    setVolume(v) {
      this.volume = clamp(v, 0, 1)
      if (this.volume > 0) this.muted = false
      applyVolume()
      savePrefs()
    },
    toggleMute() {
      this.muted = !this.muted
      if (!this.muted && this.volume === 0) this.volume = 0.5
      applyVolume()
      savePrefs()
    },
    addToQueue(ids, next = false) {
      const items = ids.map((id) => ({ qid: uid(), id }))
      if (next) this.queue.unshift(...items)
      else this.queue.push(...items)
      if (!this.current) this.next()
      saveSession()
      renderPanel()
      toast(next ? (ids.length === 1 ? 'Playing next' : `Playing ${plural(ids.length, 'song')} next`) : ids.length === 1 ? 'Added to queue' : `Added ${plural(ids.length, 'song')} to queue`)
    },
    jumpQueue(qid) {
      const k = this.queue.findIndex((q) => q.qid === qid)
      if (k < 0) return
      const [item] = this.queue.splice(0, k + 1).slice(-1)
      this.fromQueue = true
      this.load(item.id)
    },
    jumpOrder(pos) {
      if (pos < 0 || pos >= this.order.length) return
      this.pos = pos
      this.fromQueue = false
      this.load(this.order[pos])
    },
    removeQueued(qid) {
      this.queue = this.queue.filter((q) => q.qid !== qid)
      saveSession()
      renderPanel()
    },
    /** Songs deleted from the library. */
    forget(gone) {
      const cur = this.current
      const curPos = this.pos
      const beforeCur = this.order.slice(0, Math.max(0, curPos)).filter((id) => gone.has(id)).length
      this.base = this.base.filter((id) => !gone.has(id))
      this.order = this.order.filter((id) => !gone.has(id))
      this.queue = this.queue.filter((q) => !gone.has(q.id))
      this.pos = Math.max(0, curPos - beforeCur)
      if (cur && gone.has(cur)) {
        const wasPlaying = !audio.paused
        audio.pause()
        audio.removeAttribute('src')
        audio.load()
        this.current = null
        this.fromQueue = false
        const nextId = this.queue.length ? this.queue.shift().id : this.order[Math.min(this.pos, this.order.length - 1)]
        if (nextId) {
          this.pos = Math.max(0, this.order.indexOf(nextId))
          this.load(nextId, { autoplay: wasPlaying })
        } else {
          this.order = []
          this.base = []
          this.pos = -1
          this.ctx = null
          updateNowPlaying()
          updatePlayState()
        }
      }
      saveSession()
      renderPanel()
    },
    failed() {
      const t = this.track()
      this.errors++
      toast(`Couldn’t play “${t ? t.title : 'this song'}”.`)
      if (this.errors < 4 && (this.queue.length || this.order.length > 1)) this.next(true)
      else {
        this.errors = 0
        updatePlayState()
      }
    },
  }

  function playList(ids, index, ctx) {
    if (!ids.length) return
    player.ctx = ctx
    player.base = ids.slice()
    const start = index >= 0 ? ids[index] : null
    if (player.shuffle) {
      player.order = shuffled(ids, start)
      player.pos = 0
    } else {
      player.order = ids.slice()
      player.pos = Math.max(0, index)
    }
    player.fromQueue = false
    player.errors = 0
    player.load(player.order[player.pos])
  }

  /** Is this list what's playing right now? (for the big green buttons) */
  const ctxPlaying = (ctx) => player.ctx && ctx && player.ctx.kind === ctx.kind && player.ctx.id === ctx.id

  function playOrToggle(ids, ctx) {
    if (ctxPlaying(ctx) && player.current) player.toggle()
    else playList(ids, -1, ctx)
  }

  function applyVolume() {
    const v = player.muted ? 0 : player.volume
    const g = leveler.graph
    if (g) {
      audio.volume = 1
      g.gain.gain.setTargetAtTime(v * v, g.ctx.currentTime, 0.01)
    } else audio.volume = v * v // closer to how loudness is heard
    setSlider($('#volume'), v)
    $('#volume').setAttribute('aria-valuenow', Math.round(v * 100))
    const mute = $('#mute')
    setIcon(mute, v === 0 ? 'volume-x' : v < 0.5 ? 'volume-1' : 'volume-2')
    mute.setAttribute('aria-label', player.muted ? 'Unmute' : 'Mute')
    mute.title = player.muted ? 'Unmute (M)' : 'Mute (M)'
  }

  const savePrefs = () => store('oto:player', { shuffle: player.shuffle, repeat: player.repeat, volume: player.volume, muted: player.muted })

  let sessionTimer = 0
  function saveSession() {
    clearTimeout(sessionTimer)
    sessionTimer = setTimeout(saveSessionNow, 300)
  }
  function saveSessionNow() {
    clearTimeout(sessionTimer)
    store('oto:session', {
      ctx: player.ctx,
      base: player.base,
      order: player.order,
      pos: player.pos,
      queue: player.queue.map((q) => q.id),
      current: player.current,
      fromQueue: player.fromQueue,
      time: audio.currentTime || player.pendingSeek || 0,
    })
  }
  function restoreSession() {
    const s = load('oto:session', null)
    if (!s || !s.current || !lib.tracks.has(s.current)) return
    const keep = (ids) => (Array.isArray(ids) ? ids.filter((id) => lib.tracks.has(id)) : [])
    player.ctx = s.ctx || null
    player.base = keep(s.base)
    player.order = keep(s.order)
    if (player.order.length !== player.base.length) player.order = player.shuffle ? shuffled(player.base, s.current) : player.base.slice()
    player.pos = clamp(Number(s.pos) || 0, 0, Math.max(0, player.order.length - 1))
    if (!s.fromQueue && player.order[player.pos] !== s.current) player.pos = Math.max(0, player.order.indexOf(s.current))
    player.fromQueue = !!s.fromQueue
    player.queue = keep(s.queue).map((id) => ({ qid: uid(), id }))
    player.load(s.current, { autoplay: false, at: Number(s.time) || 0 })
  }

  audio.addEventListener('loadedmetadata', () => {
    if (player.pendingSeek) {
      audio.currentTime = Math.min(player.pendingSeek, Math.max(0, audio.duration - 1))
      player.pendingSeek = 0
    }
    const t = player.track()
    if (t && Number.isFinite(audio.duration) && Math.abs(audio.duration - t.duration) > 1) {
      t.duration = audio.duration
      DB.putTrack(t).catch(() => {})
    }
    updateProgress()
    updatePositionState()
  })
  audio.addEventListener('play', () => {
    updatePlayState()
    startTicker()
  })
  audio.addEventListener('playing', () => (player.errors = 0))
  audio.addEventListener('pause', () => {
    updatePlayState()
    saveSessionNow()
  })
  audio.addEventListener('ended', () => player.next(true))
  audio.addEventListener('error', () => {
    if (audio.getAttribute('src')) player.failed()
  })
  audio.addEventListener('seeked', updatePositionState)
  setInterval(() => player.playing && saveSessionNow(), 5000)
  window.addEventListener('pagehide', saveSessionNow)

  let ticking = false
  function startTicker() {
    if (ticking) return
    ticking = true
    const tick = () => {
      updateProgress()
      if (!audio.paused) requestAnimationFrame(tick)
      else ticking = false
    }
    requestAnimationFrame(tick)
  }
  audio.addEventListener('timeupdate', () => document.hidden && updateProgress())

  // ---------------------------------------------------------------- media keys / Windows media controls
  const ms = navigator.mediaSession
  if (ms) {
    const set = (action, fn) => {
      try {
        ms.setActionHandler(action, fn)
      } catch {}
    }
    set('play', () => player.play())
    set('pause', () => player.pause())
    set('stop', () => player.pause())
    set('previoustrack', () => player.prev())
    set('nexttrack', () => player.next())
    set('seekto', (d) => player.seek(d.seekTime))
    set('seekbackward', (d) => player.seek(audio.currentTime - (d.seekOffset || 10)))
    set('seekforward', (d) => player.seek(audio.currentTime + (d.seekOffset || 10)))
  }
  let artToken = 0
  async function updateMediaSession() {
    if (!ms) return
    const t = player.track()
    const token = ++artToken
    if (!t) {
      ms.metadata = null
      return
    }
    const meta = { title: t.title, artist: t.artist || 'Unknown artist', album: t.album || '' }
    ms.metadata = new MediaMetadata(meta)
    const c = await loadCover(t.coverId)
    if (!c || token !== artToken) return
    const dataUrl = await new Promise((resolve) => {
      const r = new FileReader()
      r.onload = () => resolve(r.result)
      r.onerror = () => resolve(null)
      r.readAsDataURL(c.thumbBlob)
    })
    if (dataUrl && token === artToken) ms.metadata = new MediaMetadata({ ...meta, artwork: [{ src: dataUrl, sizes: '320x320', type: c.thumbBlob.type || 'image/jpeg' }] })
  }
  function updatePositionState() {
    if (!ms || !ms.setPositionState) return
    const d = audio.duration
    try {
      if (Number.isFinite(d) && d > 0) ms.setPositionState({ duration: d, position: clamp(audio.currentTime, 0, d), playbackRate: audio.playbackRate || 1 })
    } catch {}
  }

  // Taskbar thumbnail buttons (Windows), via the preload bridge.
  const native = window.oto || null
  native?.onCommand?.((cmd) => {
    if (cmd === 'play-pause') player.toggle()
    else if (cmd === 'next') player.next()
    else if (cmd === 'prev') player.prev()
  })

  // ---------------------------------------------------------------- player bar
  function updateNowPlaying() {
    updateLevelerSongs()
    const t = player.track()
    const cover = $('#np-cover')
    const like = $('#np-like')
    if (!t) {
      cover.innerHTML = ''
      cover.classList.add('empty')
      $('#np-title').textContent = ''
      $('#np-artist').textContent = ''
      like.hidden = true
      document.title = 'Oto'
      updateMediaSession()
      updatePlayState()
      return
    }
    cover.classList.remove('empty')
    if (cover.dataset.coverId !== String(t.coverId)) {
      cover.innerHTML = coverHtml(t.coverId, 'np-img')
      cover.dataset.coverId = String(t.coverId)
      hydrate(cover)
    }
    const title = $('#np-title')
    title.innerHTML = t.album ? `<a href="${albumHref(t)}" title="${esc(t.title)}">${esc(t.title)}</a>` : `<span title="${esc(t.title)}">${esc(t.title)}</span>`
    $('#np-artist').innerHTML = artistLinks(t.artist)
    like.hidden = false
    const liked = lib.liked.has(t.id)
    like.classList.toggle('on', liked)
    like.setAttribute('aria-label', liked ? 'Remove from Liked Songs' : 'Save to Liked Songs')
    like.title = liked ? 'Remove from Liked Songs' : 'Save to Liked Songs'
    updateMediaSession()
    updatePlayState()
    updateProgress()
  }

  function updatePlayState() {
    const playing = player.playing
    const t = player.track()
    const btn = $('#play')
    setIcon(btn, playing ? 'pause' : 'play')
    btn.setAttribute('aria-label', playing ? 'Pause' : 'Play')
    btn.title = playing ? 'Pause (Space)' : 'Play (Space)'
    document.title = t && playing ? `${t.title} · ${t.artist || 'Unknown artist'}` : 'Oto'
    document.body.classList.toggle('is-playing', playing)
    if (ms) ms.playbackState = t ? (playing ? 'playing' : 'paused') : 'none'
    for (const b of $$('.big-play')) {
      const on = playing && ctxPlaying(JSON.parse(b.dataset.ctx || 'null'))
      setIcon(b, on ? 'pause' : 'play')
      b.setAttribute('aria-label', on ? 'Pause' : 'Play')
    }
    updatePlayingRows()
    native?.setPlayback?.({ playing, hasTrack: !!t })
  }

  function updatePlayingRows() {
    for (const row of $$('.row.playing, .q-row.playing')) row.classList.remove('playing')
    if (!player.current) return
    for (const row of $$(`.row[data-id="${player.current}"]`)) row.classList.add('playing')
  }

  function updateProgress() {
    const t = player.track()
    const d = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : t ? t.duration : 0
    const cur = audio.src ? audio.currentTime : player.pendingSeek || 0
    if (!seekDrag.active) {
      setSlider($('#seek'), d ? cur / d : 0)
      $('#time-cur').textContent = fmtTime(cur)
    }
    $('#time-dur').textContent = fmtLength(d)
    const seek = $('#seek')
    seek.setAttribute('aria-valuemax', Math.round(d))
    seek.setAttribute('aria-valuenow', Math.round(cur))
    seek.setAttribute('aria-valuetext', `${fmtTime(cur)} of ${fmtTime(d)}`)
    seek.classList.toggle('disabled', !t)
  }

  function updateModes() {
    const sh = $('#shuffle')
    sh.classList.toggle('on', player.shuffle)
    sh.setAttribute('aria-pressed', String(player.shuffle))
    sh.title = player.shuffle ? 'Turn off shuffle (Ctrl+S)' : 'Shuffle (Ctrl+S)'
    const rp = $('#repeat')
    setIcon(rp, player.repeat === 'one' ? 'repeat-1' : 'repeat')
    rp.classList.toggle('on', player.repeat !== 'off')
    rp.setAttribute('aria-pressed', String(player.repeat !== 'off'))
    rp.title = player.repeat === 'off' ? 'Repeat all (Ctrl+R)' : player.repeat === 'all' ? 'Repeat one (Ctrl+R)' : 'Turn off repeat (Ctrl+R)'
    for (const b of $$('.action-shuffle')) {
      b.classList.toggle('on', player.shuffle)
      b.setAttribute('aria-pressed', String(player.shuffle))
    }
  }

  // Sliders (seek + volume)
  function setSlider(el, frac) {
    el.style.setProperty('--v', `${clamp(frac, 0, 1) * 100}%`)
  }
  const seekDrag = { active: false }
  function makeSlider(el, { onInput, onCommit, onKey }) {
    const frac = (e) => {
      const r = el.getBoundingClientRect()
      return clamp((e.clientX - r.left) / r.width, 0, 1)
    }
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || el.classList.contains('disabled')) return
      e.preventDefault()
      el.setPointerCapture(e.pointerId)
      el.classList.add('dragging')
      const state = { active: true }
      const move = (ev) => onInput(frac(ev), state)
      const up = (ev) => {
        el.releasePointerCapture(e.pointerId)
        el.classList.remove('dragging')
        el.removeEventListener('pointermove', move)
        el.removeEventListener('pointerup', up)
        el.removeEventListener('pointercancel', up)
        onCommit(frac(ev))
      }
      el.addEventListener('pointermove', move)
      el.addEventListener('pointerup', up)
      el.addEventListener('pointercancel', up)
      move(e)
    })
    el.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5 }[e.key]
      if (step == null) return
      e.preventDefault()
      e.stopPropagation()
      onKey(step)
    })
  }

  // ---------------------------------------------------------------- routing
  let route = { name: 'songs' }
  const scrollMemory = new Map()
  let freshNav = false

  function parseRoute() {
    const parts = location.hash.replace(/^#\/?/, '').split('/')
    const name = parts[0] || 'songs'
    const arg = parts.slice(1).join('/')
    let id = ''
    try {
      id = decodeURIComponent(arg)
    } catch {
      id = arg
    }
    return { name, id }
  }
  function navigate(href) {
    if (location.hash === href) return
    freshNav = true
    location.hash = href
  }
  const albumHref = (t) => `#/album/${encodeURIComponent(albumKey(t))}`
  const artistHref = (name) => `#/artist/${encodeURIComponent(artistKey(name))}`
  function artistLinks(artist) {
    if (!artist) return '<span class="muted">Unknown artist</span>'
    // Keep the original separators but link each name.
    const names = splitArtists(artist)
    if (names.length === 1) return `<a href="${artistHref(names[0])}">${esc(artist)}</a>`
    return names.map((n) => `<a href="${artistHref(n)}">${esc(n)}</a>`).join(', ')
  }

  window.addEventListener('hashchange', () => {
    scrollMemory.set(route.hash, $('#main').scrollTop)
    sel.ids.clear()
    sel.anchor = -1
    renderMain()
    renderSidebar()
  })

  // ---------------------------------------------------------------- selection
  const sel = { ids: new Set(), anchor: -1 }
  function applySelection() {
    for (const row of $$('#main .row[data-id]')) {
      const on = sel.ids.has(row.dataset.id)
      row.classList.toggle('selected', on)
      row.setAttribute('aria-selected', String(on))
    }
  }
  function selectRow(i, e) {
    const list = route.list || []
    const id = list[i]
    if (!id) return
    if (e && e.shiftKey && sel.anchor >= 0) {
      const [a, b] = [Math.min(sel.anchor, i), Math.max(sel.anchor, i)]
      if (!(e.ctrlKey || e.metaKey)) sel.ids.clear()
      for (let k = a; k <= b; k++) sel.ids.add(list[k])
    } else if (e && (e.ctrlKey || e.metaKey)) {
      if (sel.ids.has(id)) sel.ids.delete(id)
      else sel.ids.add(id)
      sel.anchor = i
    } else {
      sel.ids.clear()
      sel.ids.add(id)
      sel.anchor = i
    }
    applySelection()
  }
  /** Ids the context menu / keyboard should act on, in list order. */
  function selectedIds() {
    const list = route.list || []
    return list.filter((id) => sel.ids.has(id))
  }

  // ---------------------------------------------------------------- sorting
  const sortState = {}
  const SORTS = {
    title: (a, b) => collator.compare(a.title, b.title),
    artist: (a, b) => collator.compare(a.artist, b.artist) || collator.compare(a.title, b.title),
    album: (a, b) => collator.compare(a.album || '￿', b.album || '￿') || byDiscTrack(a, b),
    added: (a, b) => a.addedAt - b.addedAt,
    duration: (a, b) => a.duration - b.duration,
  }
  function applySort(kind, tracks, addedOf) {
    const s = sortState[kind]
    if (!s) return tracks
    const cmp = s.key === 'added' && addedOf ? (a, b) => addedOf(a) - addedOf(b) : SORTS[s.key]
    const out = tracks.slice().sort(cmp)
    return s.dir === 'desc' ? out.reverse() : out
  }
  function cycleSort(kind, key) {
    const s = sortState[kind]
    if (!s || s.key !== key) sortState[kind] = { key, dir: key === 'added' ? 'desc' : 'asc' }
    else if (s.dir === (key === 'added' ? 'desc' : 'asc')) s.dir = s.dir === 'asc' ? 'desc' : 'asc'
    else delete sortState[kind]
    renderMain(true)
  }
  const sortedSongs = () => [...lib.tracks.values()].sort((a, b) => b.addedAt - a.addedAt).map((t) => t.id)

  // ---------------------------------------------------------------- rendering: shared bits
  function trackTable(tracks, o = {}) {
    const { numbering = 'index', showAlbum = true, showAdded = true, addedLabel = 'Date added', addedOf = (t) => t.addedAt, sortKind = null, draggableOrder = false } = o
    const s = sortKind ? sortState[sortKind] : null
    const head = (key, label, cls) => {
      if (!sortKind) return `<div class="${cls}">${label}</div>`
      const active = s && s.key === key
      return `<button type="button" class="${cls} sort-btn${active ? ' active' : ''}" data-sort="${key}" title="Sort by ${esc(typeof label === 'string' && !label.startsWith('<') ? label.toLowerCase() : key)}">${label}${active ? `<span class="sort-dir ${s.dir}">${icon('chevron-down')}</span>` : ''}</button>`
    }
    const cls = ['tracks', showAlbum ? '' : 'no-album', showAdded ? '' : 'no-added', draggableOrder ? 'reorderable' : ''].join(' ')
    let html = `<div class="${cls}" role="grid" aria-rowcount="${tracks.length}"><div class="row head" role="row">
      <div class="c-num">#</div>${head('title', 'Title', 'c-title')}${showAlbum ? head('album', 'Album', 'c-album') : ''}${showAdded ? head('added', addedLabel, 'c-added') : ''}<div class="c-like"></div>${head('duration', icon('clock-3'), 'c-dur')}<div class="c-more"></div></div>`
    const cur = player.current
    tracks.forEach((t, i) => {
      const n = numbering === 'track' ? t.track || '–' : i + 1
      const liked = lib.liked.has(t.id)
      const selected = sel.ids.has(t.id)
      html += `<div class="row${t.id === cur ? ' playing' : ''}${selected ? ' selected' : ''}" role="row" aria-selected="${selected}" data-i="${i}" data-id="${t.id}" draggable="true">
        <div class="c-num"><span class="num">${n}</span><span class="eq" aria-hidden="true"><i></i><i></i><i></i></span><button type="button" class="row-play" tabindex="-1" aria-label="Play ${esc(t.title)}">${icon('play')}</button></div>
        <div class="c-title">${coverHtml(t.coverId, 'row-cover')}<div class="tt"><div class="t-title">${esc(t.title)}</div><div class="t-artist">${artistLinks(t.artist)}</div></div></div>
        ${showAlbum ? `<div class="c-album">${t.album ? `<a href="${albumHref(t)}">${esc(t.album)}</a>` : ''}</div>` : ''}
        ${showAdded ? `<div class="c-added">${fmtDate(addedOf(t))}</div>` : ''}
        <div class="c-like"><button type="button" class="like-btn${liked ? ' on' : ''}" tabindex="-1" aria-label="${liked ? 'Remove from Liked Songs' : 'Save to Liked Songs'}">${icon('heart')}</button></div>
        <div class="c-dur">${fmtLength(t.duration)}</div>
        <div class="c-more"><button type="button" class="more-btn" tabindex="-1" aria-label="More options for ${esc(t.title)}">${icon('ellipsis')}</button></div>
      </div>`
    })
    return html + '</div>'
  }

  function actionBar(ids, ctx, extra = '') {
    const disabled = ids.length ? '' : ' disabled'
    const on = player.playing && ctxPlaying(ctx)
    return `<div class="action-bar">
      <button type="button" class="big-play" data-ctx='${esc(JSON.stringify(ctx))}' aria-label="${on ? 'Pause' : 'Play'}"${disabled}>${icon(on ? 'pause' : 'play')}</button>
      <button type="button" class="icon-btn action-shuffle${player.shuffle ? ' on' : ''}" aria-pressed="${player.shuffle}" title="Shuffle" aria-label="Shuffle"${disabled}>${icon('shuffle')}</button>
      ${extra}
    </div>`
  }

  function pageHeader({ kind, title, meta, cover, tintId, gradient }) {
    const big = title.length > 28 ? ' long' : title.length > 16 ? ' medium' : ''
    return `<header class="page-header${gradient ? ` ${gradient}` : ''}"${tintId ? ` data-tint="${esc(tintId)}"` : ''}>
      ${cover}
      <div class="ph-text"><div class="ph-kind">${esc(kind)}</div><h1 class="ph-title${big}" title="${esc(title)}">${esc(title)}</h1><div class="ph-meta">${meta}</div></div>
    </header>`
  }

  const summary = (tracks) => `${plural(tracks.length, 'song')}${tracks.length ? `, ${fmtLong(tracks.reduce((s, t) => s + (t.duration || 0), 0))}` : ''}`

  function card({ href, coverId, title, sub, round, play }) {
    return `<div class="card${round ? ' round' : ''}" data-href="${esc(href)}" role="link" tabindex="0" ${play ? `data-play='${esc(JSON.stringify(play))}'` : ''}>
      <div class="card-art">${coverHtml(coverId, 'card-img')}<button type="button" class="card-play" tabindex="-1" aria-label="Play ${esc(title)}">${icon('play')}</button></div>
      <div class="card-title" title="${esc(title)}">${esc(title)}</div>
      <div class="card-sub">${sub}</div>
    </div>`
  }

  function playlistCover(p, cls) {
    const covers = []
    for (const id of p.trackIds) {
      const t = lib.tracks.get(id)
      if (t && t.coverId && !covers.includes(t.coverId)) covers.push(t.coverId)
      if (covers.length === 4) break
    }
    if (covers.length === 4) return `<div class="${cls} mosaic">${covers.map((c) => coverHtml(c, 'mosaic-img')).join('')}</div>`
    if (covers.length) return coverHtml(covers[0], cls, cls.includes('ph-') ? 'full' : 'thumb')
    return `<div class="${cls} cover-ph">${icon('music')}</div>`
  }

  function emptyLibrary() {
    return `<div class="empty-library">
      <div class="empty-art">${icon('music')}</div>
      <h1>Your library is empty</h1>
      <p>Add MP3s from your computer to start listening. Oto keeps its own copy, so your songs stay here even if you move or delete the originals.</p>
      <div class="empty-actions">
        <button type="button" class="pill-btn primary" data-action="add-files">${icon('upload')}<span>Add files</span></button>
        <button type="button" class="pill-btn" data-action="add-folder">${icon('folder-open')}<span>Add a folder</span></button>
      </div>
      <p class="hint">Or drag and drop songs and folders anywhere in this window.</p>
    </div>`
  }

  const emptyBlock = (title, text, iconName = 'music') => `<div class="empty-block">${icon(iconName)}<h2>${esc(title)}</h2><p>${text}</p></div>`

  // ---------------------------------------------------------------- views
  const views = {
    songs() {
      const all = [...lib.tracks.values()].sort((a, b) => b.addedAt - a.addedAt)
      const ctx = { kind: 'songs', id: '', title: 'Songs', href: '#/songs' }
      if (!all.length) return { html: emptyLibrary(), list: [], ctx }
      const tracks = applySort('songs', all)
      return {
        html:
          pageHeader({ kind: 'Library', title: 'Songs', meta: summary(all), cover: `<div class="ph-cover ph-icon songs-tile">${icon('music')}</div>`, gradient: 'g-green' }) +
          `<div class="page-body">${actionBar(tracks, ctx)}${trackTable(tracks, { sortKind: 'songs' })}</div>`,
        list: tracks.map((t) => t.id),
        ctx,
      }
    },

    liked() {
      const addedOf = (t) => lib.liked.get(t.id) || 0
      const all = tracksOf([...lib.liked.keys()]).sort((a, b) => addedOf(b) - addedOf(a))
      const tracks = applySort('liked', all, addedOf)
      const ctx = { kind: 'liked', id: '', title: 'Liked Songs', href: '#/liked' }
      return {
        html:
          pageHeader({ kind: 'Playlist', title: 'Liked Songs', meta: summary(all), cover: `<div class="ph-cover ph-icon liked-tile">${icon('heart')}</div>`, gradient: 'g-purple' }) +
          `<div class="page-body">${actionBar(tracks, ctx)}${
            tracks.length ? trackTable(tracks, { sortKind: 'liked', addedOf }) : emptyBlock('Songs you like will appear here', 'Save songs by tapping the heart icon.', 'heart')
          }</div>`,
        list: tracks.map((t) => t.id),
        ctx,
      }
    },

    albums() {
      const albums = [...derived().albums.values()].sort((a, b) => collator.compare(a.title, b.title))
      const loose = [...lib.tracks.values()].filter((t) => !t.album).length
      return {
        html: `<div class="page-body padded"><h1 class="page-title">Albums</h1>${
          albums.length
            ? `<div class="grid">${albums.map((a) => card({ href: `#/album/${encodeURIComponent(a.key)}`, coverId: a.coverId, title: a.title, sub: `${a.year ? `${a.year} · ` : ''}${esc(a.artist)}`, play: { kind: 'album', id: a.key } })).join('')}</div>`
            : emptyBlock('No albums yet', lib.tracks.size ? 'None of your songs have album info. You can add it with “Edit info”.' : 'Add some music and your albums will show up here.', 'disc-3')
        }${albums.length && loose ? `<p class="footnote">${plural(loose, 'song')} without album info ${loose === 1 ? 'isn’t' : 'aren’t'} shown here.</p>` : ''}</div>`,
        list: [],
      }
    },

    album(id) {
      const a = derived().albums.get(id)
      if (!a) return views.missing('That album isn’t in your library any more.')
      const tracks = applySort('album', a.tracks)
      const ctx = { kind: 'album', id: a.key, title: a.title, href: `#/album/${encodeURIComponent(a.key)}` }
      const more = [...derived().albums.values()].filter((x) => x.key !== a.key && artistKey(x.artist) === artistKey(a.artist))
      return {
        html:
          pageHeader({
            kind: 'Album',
            title: a.title,
            meta: `<a href="${artistHref(a.artist)}" class="strong">${esc(a.artist)}</a>${a.year ? ` · ${a.year}` : ''} · ${summary(a.tracks)}`,
            cover: coverHtml(a.coverId, 'ph-cover', 'full'),
            tintId: a.coverId,
          }) +
          `<div class="page-body">${actionBar(tracks, ctx, `<button type="button" class="icon-btn" data-action="album-menu" aria-label="More options for ${esc(a.title)}">${icon('ellipsis')}</button>`)}
          ${trackTable(tracks, { numbering: sortState.album ? 'index' : 'track', showAlbum: false, sortKind: 'album' })}
          ${more.length ? `<section class="shelf"><h2>More by ${esc(a.artist)}</h2><div class="grid">${more.map((x) => card({ href: `#/album/${encodeURIComponent(x.key)}`, coverId: x.coverId, title: x.title, sub: x.year ? String(x.year) : 'Album', play: { kind: 'album', id: x.key } })).join('')}</div></section>` : ''}</div>`,
        list: tracks.map((t) => t.id),
        ctx,
        album: a,
      }
    },

    artists() {
      const artists = [...derived().artists.values()].sort((a, b) => collator.compare(a.name, b.name))
      return {
        html: `<div class="page-body padded"><h1 class="page-title">Artists</h1>${
          artists.length
            ? `<div class="grid">${artists.map((a) => card({ href: artistHref(a.name), coverId: a.coverId, title: a.name, sub: plural(a.tracks.length, 'song'), round: true, play: { kind: 'artist', id: a.key } })).join('')}</div>`
            : emptyBlock('No artists yet', 'Add some music and your artists will show up here.', 'user')
        }</div>`,
        list: [],
      }
    },

    artist(id) {
      const ar = derived().artists.get(id)
      if (!ar) return views.missing('That artist isn’t in your library any more.')
      const albums = [...derived().albums.values()].filter((a) => a.tracks.some((t) => splitArtists(t.artist).some((n) => artistKey(n) === ar.key)) || artistKey(a.artist) === ar.key)
      albums.sort((a, b) => (b.year || 0) - (a.year || 0) || collator.compare(a.title, b.title))
      const base = ar.tracks.slice().sort((a, b) => collator.compare(a.album || '￿', b.album || '￿') || byDiscTrack(a, b))
      const tracks = applySort('artist', base)
      const ctx = { kind: 'artist', id: ar.key, title: ar.name, href: artistHref(ar.name) }
      return {
        html:
          pageHeader({
            kind: 'Artist',
            title: ar.name,
            meta: `${plural(ar.tracks.length, 'song')}${albums.length ? ` · ${plural(albums.length, 'album')}` : ''}`,
            cover: coverHtml(ar.coverId, 'ph-cover round', 'full'),
            tintId: ar.coverId,
          }) +
          `<div class="page-body">${actionBar(tracks, ctx)}
          <h2 class="section-title">Songs</h2>${trackTable(tracks, { sortKind: 'artist', showAdded: false })}
          ${albums.length ? `<section class="shelf"><h2>Albums</h2><div class="grid">${albums.map((x) => card({ href: `#/album/${encodeURIComponent(x.key)}`, coverId: x.coverId, title: x.title, sub: `${x.year ? `${x.year} · ` : ''}Album`, play: { kind: 'album', id: x.key } })).join('')}</div></section>` : ''}</div>`,
        list: tracks.map((t) => t.id),
        ctx,
      }
    },

    playlist(id) {
      const p = lib.playlists.find((x) => x.id === id)
      if (!p) return views.missing('That playlist was deleted.')
      const base = tracksOf(p.trackIds)
      const tracks = applySort('playlist', base)
      const ctx = { kind: 'playlist', id: p.id, title: p.name, href: `#/playlist/${p.id}` }
      return {
        html:
          pageHeader({ kind: 'Playlist', title: p.name, meta: summary(base), cover: playlistCover(p, 'ph-cover'), tintId: base.find((t) => t.coverId)?.coverId, gradient: base.some((t) => t.coverId) ? '' : 'g-grey' }) +
          `<div class="page-body">${actionBar(tracks, ctx, `<button type="button" class="icon-btn" data-action="playlist-menu" aria-label="More options for ${esc(p.name)}">${icon('ellipsis')}</button>`)}
          ${
            tracks.length
              ? trackTable(tracks, { sortKind: 'playlist', draggableOrder: !sortState.playlist })
              : emptyBlock('This playlist is empty', 'Right-click any song and choose “Add to playlist”, or drag songs onto the playlist in the sidebar.', 'list-music')
          }</div>`,
        list: tracks.map((t) => t.id),
        ctx,
        playlist: p,
      }
    },

    search(q) {
      const query = fold(q).trim()
      const ctx = { kind: 'search', id: q, title: `“${q}”`, href: `#/search/${encodeURIComponent(q)}` }
      if (!query) return { html: `<div class="page-body padded">${emptyBlock('Search your music', 'Find songs, albums and artists by name.', 'search')}</div>`, list: [], ctx }
      const words = query.split(/\s+/)
      const match = (s) => {
        const f = fold(s)
        return words.every((w) => f.includes(w))
      }
      const all = [...lib.tracks.values()].filter((t) => match(`${t.title} ${t.artist} ${t.album} ${t.albumArtist}`))
      const score = (t) => (fold(t.title).startsWith(query) ? 0 : match(t.title) ? 1 : 2)
      all.sort((a, b) => score(a) - score(b) || collator.compare(a.title, b.title))
      const tracks = applySort('search', all)
      const artists = [...derived().artists.values()].filter((a) => match(a.name)).slice(0, 12)
      const albums = [...derived().albums.values()].filter((a) => match(`${a.title} ${a.artist}`)).slice(0, 12)
      if (!tracks.length && !artists.length && !albums.length)
        return { html: `<div class="page-body padded">${emptyBlock(`No results for “${q}”`, 'Check the spelling, or try fewer words.', 'search')}</div>`, list: [], ctx }
      return {
        html: `<div class="page-body padded">
          ${artists.length ? `<section class="shelf"><h2>Artists</h2><div class="grid">${artists.map((a) => card({ href: artistHref(a.name), coverId: a.coverId, title: a.name, sub: 'Artist', round: true, play: { kind: 'artist', id: a.key } })).join('')}</div></section>` : ''}
          ${albums.length ? `<section class="shelf"><h2>Albums</h2><div class="grid">${albums.map((a) => card({ href: `#/album/${encodeURIComponent(a.key)}`, coverId: a.coverId, title: a.title, sub: esc(a.artist), play: { kind: 'album', id: a.key } })).join('')}</div></section>` : ''}
          ${tracks.length ? `<section class="shelf"><h2>Songs</h2>${actionBar(tracks, ctx)}${trackTable(tracks, { sortKind: 'search' })}</section>` : ''}
        </div>`,
        list: tracks.map((t) => t.id),
        ctx,
      }
    },

    settings() {
      return { html: `<div class="page-body padded settings-page"><h1 class="page-title">Settings</h1>${levelerCard()}</div>`, list: [] }
    },

    missing(text) {
      return { html: `<div class="page-body padded">${emptyBlock('Not found', esc(text) + ' <a href="#/songs">Go to your songs</a>.', 'music')}</div>`, list: [] }
    },
  }

  // ---------------------------------------------------------------- settings: even out volume
  function levelerCard() {
    const s = leveler.settings
    const seg = (group, label, presets, cur) =>
      `<div class="seg" role="radiogroup" aria-label="${label}">${Object.entries(presets)
        .map(([k, p]) => `<button type="button" class="seg-btn${k === cur ? ' on' : ''}" role="radio" aria-checked="${k === cur}" data-lev-${group}="${k}">${p.label}</button>`)
        .join('')}</div>`
    const st = LV.strengthOf(s)
    const rs = LV.responseOf(s)
    const bt = LV.betweenOf(s)
    return `<section class="set-card${s.on ? '' : ' off'}" id="leveler" aria-labelledby="leveler-title">
      <div class="set-head">
        <span class="set-icon">${icon('audio-lines')}</span>
        <div class="set-text"><h2 id="leveler-title">Even out volume</h2><p>Brings the quiet and loud parts of a song closer together, and quiet and loud songs too. You’ll still hear the difference, just less of it.</p></div>
        <button type="button" class="switch${s.on ? ' on' : ''}" role="switch" aria-checked="${s.on}" aria-labelledby="leveler-title" data-lev-toggle><span class="switch-knob"></span></button>
      </div>
      <div class="set-body">
        <div class="set-field"><div class="set-label">Strength</div>${seg('strength', 'Strength', LV.STRENGTHS, st)}<p class="set-hint" data-hint="strength">${LV.HINTS.strength[st]}</p></div>
        <div class="set-field"><div class="set-label">Response</div>${seg('response', 'Response', LV.RESPONSES, rs)}<p class="set-hint" data-hint="response">${LV.HINTS.response[rs]}</p></div>
        <div class="set-field"><div class="set-label">Between songs</div>${seg('between', 'Between songs', LV.BETWEEN, bt)}<p class="set-hint" data-hint="between">${LV.HINTS.between[bt]}</p><p class="set-hint set-status" id="lev-songs"></p></div>
        <div class="set-field"><div class="set-label">Right now</div>
          <div class="lev-meter" aria-hidden="true"><div class="lev-meter-down" id="lev-down"></div><div class="lev-meter-mid"></div><div class="lev-meter-up" id="lev-up"></div></div>
          <div class="lev-meter-scale" aria-hidden="true"><span>Turned down</span><span>Turned up</span></div>
          <p class="set-hint" id="lev-now" aria-live="off"></p>
        </div>
        <details class="set-advanced" id="lev-advanced"${leveler.advancedOpen ? ' open' : ''}>
          <summary>${icon('sliders-horizontal')}<span>Advanced</span>${icon('chevron-down', 'summary-arrow')}</summary>
          <div class="range-fields">
            ${LV.FIELDS.map((f) => {
              const r = LV.RANGES[f.key]
              return `<label class="range-field"><span class="range-top"><span class="set-label">${f.label}</span><output data-out="${f.key}">${esc(f.fmt(s[f.key]))}</output></span>
                <input type="range" min="${r.min}" max="${r.max}" step="${r.step}" value="${s[f.key]}" data-lev-field="${f.key}"><span class="set-hint">${esc(f.hint)}</span></label>`
            }).join('')}
          </div>
          <button type="button" class="link-btn reset-btn" data-lev-reset>${icon('rotate-ccw')}<span>Back to the default settings</span></button>
        </details>
      </div>
    </section>`
  }

  /** Brings the settings card (if it's showing) up to date without redrawing it, so sliders keep working mid-drag. */
  function updateLevelerSettings() {
    const card = $('#leveler')
    if (!card) return
    const s = leveler.settings
    card.classList.toggle('off', !s.on)
    const sw = card.querySelector('[data-lev-toggle]')
    sw.classList.toggle('on', s.on)
    sw.setAttribute('aria-checked', String(s.on))
    const cur = { strength: LV.strengthOf(s), response: LV.responseOf(s), between: LV.betweenOf(s) }
    for (const [group, value] of Object.entries(cur)) {
      for (const b of card.querySelectorAll(`[data-lev-${group}]`)) {
        const on = b.getAttribute(`data-lev-${group}`) === value
        b.classList.toggle('on', on)
        b.setAttribute('aria-checked', String(on))
      }
      card.querySelector(`[data-hint="${group}"]`).textContent = LV.HINTS[group][value]
    }
    for (const f of LV.FIELDS) {
      const input = card.querySelector(`[data-lev-field="${f.key}"]`)
      if (Number(input.value) !== s[f.key]) input.value = s[f.key]
      card.querySelector(`[data-out="${f.key}"]`).textContent = f.fmt(s[f.key])
    }
    updateLevelerMeter()
    updateLevelerSongs()
  }

  function updateLevelerMeter() {
    const now = $('#lev-now')
    if (!now) return
    const playing = leveler.graph && !audio.paused
    const d = LV.describe(leveler.settings, playing ? leveler.stats : null)
    const pct = (db) => `${Math.min(50, (Math.abs(db) / 12) * 50)}%`
    $('#lev-up').style.width = d.gain > 0 ? pct(d.gain) : '0%'
    $('#lev-down').style.width = d.gain < 0 ? pct(d.gain) : '0%'
    if (now.textContent !== d.text) now.textContent = d.text
  }

  function updateLevelerSongs() {
    const el = $('#lev-songs')
    if (!el) return
    let measured = 0
    for (const t of lib.tracks.values()) if (t.lufs !== undefined) measured++
    const info = { measured, total: lib.tracks.size }
    const t = player.current && lib.tracks.get(player.current)
    if (t) info.song = t.lufs
    const text = LV.describeSongs(leveler.settings, info)
    if (el.textContent !== text) el.textContent = text
    el.hidden = !text
  }

  function updateLevelerButton() {
    const b = $('#leveler-btn')
    const on = leveler.settings.on
    b.classList.toggle('on', on)
    b.setAttribute('aria-pressed', String(on))
    b.title = on ? 'Even out volume is on (right-click for settings)' : 'Even out volume (right-click for settings)'
  }

  function levelerClick(el) {
    if (el.matches('[data-lev-toggle]')) return setLeveler({ on: !leveler.settings.on })
    if (el.dataset.levStrength) return setLeveler(LV.STRENGTHS[el.dataset.levStrength])
    if (el.dataset.levResponse) return setLeveler(LV.RESPONSES[el.dataset.levResponse])
    if (el.dataset.levBetween) {
      const k = el.dataset.levBetween
      return setLeveler(k === 'off' ? { match: 0 } : { match: LV.BETWEEN[k].match, target: LV.DEFAULTS.target })
    }
    if (el.matches('[data-lev-reset]')) return setLeveler({ ...LV.DEFAULTS, on: leveler.settings.on })
  }

  /** Track ids for a card's play button. */
  function idsFor(play) {
    if (play.kind === 'album') return derived().albums.get(play.id)?.tracks.map((t) => t.id) || []
    if (play.kind === 'artist') {
      const ar = derived().artists.get(play.id)
      return ar ? ar.tracks.slice().sort((a, b) => collator.compare(a.album || '￿', b.album || '￿') || byDiscTrack(a, b)).map((t) => t.id) : []
    }
    if (play.kind === 'playlist') return lib.playlists.find((p) => p.id === play.id)?.trackIds.filter((id) => lib.tracks.has(id)) || []
    return []
  }
  function ctxFor(play) {
    if (play.kind === 'album') {
      const a = derived().albums.get(play.id)
      return { kind: 'album', id: play.id, title: a ? a.title : 'Album', href: `#/album/${encodeURIComponent(play.id)}` }
    }
    if (play.kind === 'artist') {
      const a = derived().artists.get(play.id)
      return { kind: 'artist', id: play.id, title: a ? a.name : 'Artist', href: a ? artistHref(a.name) : '#/artists' }
    }
    const p = lib.playlists.find((x) => x.id === play.id)
    return { kind: 'playlist', id: play.id, title: p ? p.name : 'Playlist', href: `#/playlist/${play.id}` }
  }

  function renderMain(keepScroll = false) {
    const main = $('#main')
    const r = parseRoute()
    const prevScroll = main.scrollTop
    const view = (views[r.name] && r.name !== 'missing' ? views[r.name] : views.songs)(r.id)
    route = { ...r, hash: location.hash, list: view.list || [], ctx: view.ctx || null, playlist: view.playlist || null, album: view.album || null }
    main.innerHTML = view.html
    main.dataset.view = r.name
    hydrate(main)
    updateLevelerMeter()
    updateLevelerSongs()
    if (keepScroll) main.scrollTop = prevScroll
    else if (!freshNav && scrollMemory.has(location.hash)) main.scrollTop = scrollMemory.get(location.hash)
    else main.scrollTop = 0
    freshNav = false
    updateHeaderShadow()
    const search = $('#search')
    if (r.name !== 'search' && document.activeElement !== search) {
      search.value = ''
      $('#search-clear').hidden = true
    } else if (r.name === 'search' && document.activeElement !== search) {
      search.value = r.id
      $('#search-clear').hidden = !r.id
    }
    $('#back').disabled = false
  }

  function renderSidebar() {
    const r = parseRoute()
    const counts = { songs: lib.tracks.size, albums: derived().albums.size, artists: derived().artists.size, liked: [...lib.liked.keys()].filter((id) => lib.tracks.has(id)).length }
    const link = (name, label, iconName, tile = '') =>
      `<a class="side-link${r.name === name || (name === 'albums' && r.name === 'album') || (name === 'artists' && r.name === 'artist') ? ' active' : ''}" href="#/${name}" data-drop="${name === 'liked' ? 'liked' : ''}" title="${label}">
        <span class="side-icon ${tile}">${icon(iconName)}</span><span class="side-label">${label}</span><span class="side-count">${counts[name].toLocaleString()}</span></a>`
    const bytes = [...lib.tracks.values()].reduce((s, t) => s + (t.size || 0), 0)
    $('#sidebar').innerHTML = `
      <div class="side-section">
        ${link('songs', 'Songs', 'music', 'tile-green')}
        ${link('albums', 'Albums', 'disc-3', 'tile-dark')}
        ${link('artists', 'Artists', 'user', 'tile-dark')}
        ${link('liked', 'Liked Songs', 'heart', 'tile-purple')}
      </div>
      <div class="side-section grow">
        <div class="side-head"><span class="side-label">Playlists</span><button type="button" class="icon-btn small" data-action="new-playlist" title="Create playlist (Ctrl+N)" aria-label="Create playlist">${icon('plus')}</button></div>
        <div class="side-playlists">
          ${
            lib.playlists.length
              ? lib.playlists
                  .map(
                    (p) => `<a class="side-pl${r.name === 'playlist' && r.id === p.id ? ' active' : ''}${player.ctx && player.ctx.kind === 'playlist' && player.ctx.id === p.id ? ' now' : ''}" href="#/playlist/${p.id}" data-playlist="${p.id}" data-drop="playlist" title="${esc(p.name)}">
                    ${playlistCover(p, 'side-cover')}<span class="side-pl-text"><span class="side-pl-name">${esc(p.name)}</span><span class="side-pl-sub">Playlist · ${plural(p.trackIds.length, 'song')}</span></span></a>`,
                  )
                  .join('')
              : `<div class="side-empty"><strong>Make your first playlist</strong><span>It’s easy, we’ll help you.</span><button type="button" class="pill-btn small light" data-action="new-playlist">Create playlist</button></div>`
          }
        </div>
      </div>
      <div class="import-status" id="import-status" hidden></div>
      <div class="side-foot" title="Stored in Oto’s own data folder">${lib.tracks.size ? `${plural(lib.tracks.size, 'song')} · ${fmtBytes(bytes)}` : 'No songs yet'}</div>`
    hydrate($('#sidebar'))
    renderImport()
  }

  function renderPanel() {
    const panel = $('#panel')
    if (panel.hidden) return
    const t = player.track()
    if (!t) {
      panel.innerHTML = `<div class="panel-head"><h2>Now playing</h2><button type="button" class="icon-btn small" data-action="close-panel" aria-label="Close">${icon('x')}</button></div>
        <div class="panel-body">${emptyBlock('Nothing playing', 'Pick a song to get started.', 'music')}</div>`
      return
    }
    const liked = lib.liked.has(t.id)
    const qRow = (id, attrs, extra = '') => {
      const x = lib.tracks.get(id)
      if (!x) return ''
      return `<div class="q-row" ${attrs} role="button" tabindex="0">${coverHtml(x.coverId, 'q-cover')}<div class="tt"><div class="t-title">${esc(x.title)}</div><div class="t-artist">${esc(x.artist || 'Unknown artist')}</div></div>${extra}<span class="q-dur">${fmtLength(x.duration)}</span></div>`
    }
    const upcoming = []
    if (player.order.length) {
      const n = player.order.length
      for (let k = 1; k <= Math.min(n - 1, 80); k++) {
        let p = player.pos + k
        if (p >= n) {
          if (player.repeat !== 'all') break
          p -= n
        }
        upcoming.push(p)
      }
    }
    const ctx = player.ctx
    panel.innerHTML = `<div class="panel-head"><h2>${ctx ? `<a href="${esc(ctx.href || '#/songs')}">${esc(ctx.title)}</a>` : 'Now playing'}</h2><button type="button" class="icon-btn small" data-action="close-panel" aria-label="Close" title="Close">${icon('x')}</button></div>
      <div class="panel-body">
        <div class="np-big" data-tint="${esc(t.coverId || '')}">
          ${coverHtml(t.coverId, 'np-big-cover', 'full')}
          <div class="np-big-row"><div class="tt"><div class="np-big-title">${t.album ? `<a href="${albumHref(t)}">${esc(t.title)}</a>` : esc(t.title)}</div><div class="np-big-artist">${artistLinks(t.artist)}</div></div>
          <button type="button" class="icon-btn like-btn${liked ? ' on' : ''}" data-action="like-current" aria-label="${liked ? 'Remove from Liked Songs' : 'Save to Liked Songs'}">${icon('heart')}</button></div>
        </div>
        ${
          player.queue.length
            ? `<section class="q-section"><div class="q-head"><h3>Next in queue</h3><button type="button" class="link-btn" data-action="clear-queue">Clear queue</button></div>${player.queue
                .slice(0, 100)
                .map((q) => qRow(q.id, `data-qid="${q.qid}"`, `<button type="button" class="icon-btn small q-remove" data-remove="${q.qid}" aria-label="Remove from queue" title="Remove from queue">${icon('x')}</button>`))
                .join('')}</section>`
            : ''
        }
        ${upcoming.length ? `<section class="q-section"><div class="q-head"><h3>Next from: ${ctx ? esc(ctx.title) : 'your music'}</h3></div>${upcoming.map((p) => qRow(player.order[p], `data-pos="${p}"`)).join('')}</section>` : ''}
        ${!player.queue.length && !upcoming.length ? `<p class="q-end">${player.repeat === 'off' ? 'This is the last song. Turn on repeat to keep going.' : ''}</p>` : ''}
      </div>`
    hydrate(panel)
  }

  function setPanel(open) {
    const panel = $('#panel')
    panel.hidden = !open
    $('#app').classList.toggle('with-panel', open)
    $('#queue-btn').classList.toggle('on', open)
    $('#queue-btn').setAttribute('aria-pressed', String(open))
    store('oto:panel', open)
    renderPanel()
  }

  let renderTimer = 0
  /** Coalesce re-renders while lots of songs are being added. */
  function scheduleRender() {
    if (renderTimer) return
    renderTimer = setTimeout(() => {
      renderTimer = 0
      renderAll()
    }, 700)
  }
  function renderAll() {
    clearTimeout(renderTimer)
    renderTimer = 0
    renderMain(true)
    renderSidebar()
    renderPanel()
    updateNowPlaying()
  }

  function updateHeaderShadow() {
    const main = $('#main')
    main.classList.toggle('scrolled', main.scrollTop > 8)
  }

  // ---------------------------------------------------------------- menus
  let openMenuEl = null
  let menuOpenedAt = 0
  function closeMenu() {
    if (!openMenuEl) return
    openMenuEl.remove()
    openMenuEl = null
    document.removeEventListener('pointerdown', outsideMenu, true)
  }
  function outsideMenu(e) {
    if (openMenuEl && !e.target.closest('.menu')) closeMenu()
  }
  function buildMenu(items) {
    const el = document.createElement('div')
    el.className = 'menu'
    el.setAttribute('role', 'menu')
    items.forEach((it) => {
      if (it.sep) {
        el.insertAdjacentHTML('beforeend', '<div class="menu-sep" role="separator"></div>')
        return
      }
      const b = document.createElement('button')
      b.type = 'button'
      b.className = `menu-item${it.danger ? ' danger' : ''}${it.submenu ? ' has-sub' : ''}`
      b.setAttribute('role', 'menuitem')
      b.disabled = !!it.disabled
      b.innerHTML = `${it.icon ? icon(it.icon) : '<span class="icon"></span>'}<span class="menu-label">${esc(it.label)}</span>${it.hint ? `<span class="menu-hint">${esc(it.hint)}</span>` : ''}${it.submenu ? icon('chevron-right', 'menu-arrow') : ''}`
      if (it.submenu) {
        const open = () => {
          el.querySelectorAll(':scope > .menu').forEach((m) => m.remove())
          el.querySelectorAll('.menu-item.sub-open').forEach((m) => m.classList.remove('sub-open'))
          const sub = buildMenu(typeof it.submenu === 'function' ? it.submenu() : it.submenu)
          sub.classList.add('submenu')
          el.append(sub)
          b.classList.add('sub-open')
          const r = b.getBoundingClientRect()
          const er = el.getBoundingClientRect()
          const sr = sub.getBoundingClientRect()
          let left = er.width - 4
          if (er.left + left + sr.width > innerWidth - 8) left = -sr.width + 4
          let top = r.top - er.top - 6
          if (er.top + top + sr.height > innerHeight - 8) top = innerHeight - 8 - sr.height - er.top
          sub.style.left = `${left}px`
          sub.style.top = `${top}px`
          return sub
        }
        b.addEventListener('mouseenter', open)
        b.addEventListener('click', (e) => {
          e.stopPropagation()
          open().querySelector('.menu-item:not(:disabled)')?.focus()
        })
      } else {
        b.addEventListener('mouseenter', () => {
          el.querySelectorAll(':scope > .menu').forEach((m) => m.remove())
          el.querySelectorAll('.menu-item.sub-open').forEach((m) => m.classList.remove('sub-open'))
        })
        b.addEventListener('click', (e) => {
          e.stopPropagation()
          closeMenu()
          it.action()
        })
      }
      el.append(b)
    })
    el.addEventListener('keydown', (e) => {
      const own = [...el.querySelectorAll(':scope > .menu-item:not(:disabled)')]
      const i = own.indexOf(document.activeElement)
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (i < 0 && !own.includes(document.activeElement) && el.contains(document.activeElement)) return
        e.preventDefault()
        e.stopPropagation()
        const d = e.key === 'ArrowDown' ? 1 : -1
        own[(i + d + own.length) % own.length]?.focus()
      } else if (e.key === 'ArrowRight' && document.activeElement?.classList.contains('has-sub') && own.includes(document.activeElement)) {
        e.preventDefault()
        e.stopPropagation()
        document.activeElement.click()
      } else if (e.key === 'ArrowLeft' && el.classList.contains('submenu')) {
        e.preventDefault()
        e.stopPropagation()
        const parentItem = el.parentElement.querySelector(':scope > .menu-item.sub-open')
        el.remove()
        parentItem?.classList.remove('sub-open')
        parentItem?.focus()
      }
    })
    return el
  }
  function openMenu(items, x, y, { focus = false } = {}) {
    closeMenu()
    const el = buildMenu(items)
    document.body.append(el)
    const r = el.getBoundingClientRect()
    el.style.left = `${clamp(x, 8, innerWidth - r.width - 8)}px`
    el.style.top = `${y + r.height > innerHeight - 8 ? Math.max(8, y - r.height) : y}px`
    openMenuEl = el
    menuOpenedAt = performance.now()
    setTimeout(() => document.addEventListener('pointerdown', outsideMenu, true))
    if (focus) el.querySelector('.menu-item:not(:disabled)')?.focus()
  }
  function menuAt(target, items) {
    const r = target.getBoundingClientRect()
    openMenu(items, r.left, r.bottom + 4, { focus: true })
  }

  function playlistSubmenu(ids) {
    return () => [
      { label: 'New playlist', icon: 'plus', action: () => promptNewPlaylist(ids) },
      ...(lib.playlists.length ? [{ sep: true }] : []),
      ...lib.playlists.map((p) => ({ label: p.name, action: () => addToPlaylist(p, ids) })),
    ]
  }

  function trackMenu(ids) {
    const one = ids.length === 1 ? lib.tracks.get(ids[0]) : null
    const allLiked = ids.every((id) => lib.liked.has(id))
    const items = [
      { label: 'Add to queue', icon: 'list-plus', action: () => player.addToQueue(ids) },
      { label: 'Play next', icon: 'list-end', action: () => player.addToQueue(ids, true) },
      { sep: true },
      { label: 'Add to playlist', icon: 'circle-plus', submenu: playlistSubmenu(ids) },
    ]
    if (route.name === 'playlist' && route.playlist) items.push({ label: 'Remove from this playlist', icon: 'list-x', action: () => removeFromPlaylist(route.playlist, ids) })
    items.push({ label: allLiked ? 'Remove from Liked Songs' : 'Save to Liked Songs', icon: 'heart', action: () => toggleLike(ids, !allLiked) })
    if (one) {
      items.push({ sep: true })
      if (one.album) items.push({ label: 'Go to album', icon: 'disc-3', action: () => navigate(albumHref(one)) })
      const names = splitArtists(one.artist)
      if (one.artist) {
        if (names.length === 1) items.push({ label: 'Go to artist', icon: 'user', action: () => navigate(artistHref(names[0])) })
        else items.push({ label: 'Go to artist', icon: 'user', submenu: names.map((n) => ({ label: n, action: () => navigate(artistHref(n)) })) })
      }
    }
    items.push({ sep: true })
    if (one) items.push({ label: 'Rename', icon: 'pencil', hint: 'F2', action: () => renameSong(one.id) })
    items.push({ label: ids.length > 1 ? `Edit info for ${ids.length} songs` : 'Edit info', icon: 'square-pen', action: () => editInfo(ids) })
    items.push({ label: ids.length > 1 ? `Delete ${ids.length} songs from Oto` : 'Delete from Oto', icon: 'trash', danger: true, action: () => confirmDelete(ids) })
    return items
  }

  function collectionMenu(ids, ctx, extra = []) {
    return [
      { label: 'Play', icon: 'play', disabled: !ids.length, action: () => playList(ids, -1, ctx) },
      { label: 'Add to queue', icon: 'list-plus', disabled: !ids.length, action: () => player.addToQueue(ids) },
      { label: 'Add to playlist', icon: 'circle-plus', disabled: !ids.length, submenu: playlistSubmenu(ids) },
      ...extra,
    ]
  }
  function playlistMenu(p) {
    const ids = p.trackIds.filter((id) => lib.tracks.has(id))
    return collectionMenu(ids, ctxFor({ kind: 'playlist', id: p.id }), [
      { sep: true },
      { label: 'Rename', icon: 'pencil', action: () => promptRename(p) },
      { label: 'Delete playlist', icon: 'trash', danger: true, action: () => confirmDeletePlaylist(p) },
    ])
  }
  function albumMenu(key) {
    const ids = idsFor({ kind: 'album', id: key })
    return collectionMenu(ids, ctxFor({ kind: 'album', id: key }), [
      { sep: true },
      { label: 'Edit album info', icon: 'square-pen', disabled: !ids.length, action: () => editInfo(ids) },
      { label: 'Delete album from Oto', icon: 'trash', danger: true, disabled: !ids.length, action: () => confirmDelete(ids) },
    ])
  }

  // ---------------------------------------------------------------- dialogs
  function dialog({ title, body, ok = 'Save', danger = false, onOpen, onOk, wide = false }) {
    closeMenu()
    const d = document.createElement('dialog')
    d.className = `dialog${wide ? ' wide' : ''}`
    d.innerHTML = `<form method="dialog" class="dialog-form" novalidate>
      <div class="dialog-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn small" data-close aria-label="Close">${icon('x')}</button></div>
      <div class="dialog-body">${body}</div>
      <div class="dialog-actions"><button type="button" class="pill-btn ghost" data-close>Cancel</button><button type="submit" class="pill-btn ${danger ? 'danger' : 'primary'}">${esc(ok)}</button></div>
    </form>`
    document.body.append(d)
    const close = () => {
      d.close()
      d.remove()
    }
    d.querySelectorAll('[data-close]').forEach((b) => (b.onclick = close))
    d.addEventListener('cancel', (e) => {
      e.preventDefault()
      close()
    })
    d.addEventListener('mousedown', (e) => {
      if (e.target === d) close()
    })
    d.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault()
      const result = await onOk(d)
      if (result !== false) close()
    })
    d.showModal()
    onOpen?.(d)
    return d
  }

  function promptNewPlaylist(ids = []) {
    const name = `My Playlist #${lib.playlists.length + 1}`
    dialog({
      title: 'Create playlist',
      ok: 'Create',
      body: `<label class="field"><span>Name</span><input name="name" maxlength="100" value="${esc(name)}" required></label>`,
      onOpen: (d) => d.querySelector('input').select(),
      onOk: (d) => {
        const p = createPlaylist(d.querySelector('input').value, ids)
        navigate(`#/playlist/${p.id}`)
        if (ids.length) toast(`Added ${plural(ids.length, 'song')} to ${p.name}`)
      },
    })
  }
  function promptRename(p) {
    dialog({
      title: 'Rename playlist',
      body: `<label class="field"><span>Name</span><input name="name" maxlength="100" value="${esc(p.name)}" required></label>`,
      onOpen: (d) => d.querySelector('input').select(),
      onOk: (d) => {
        const v = d.querySelector('input').value.trim()
        if (!v) return false
        p.name = v
        savePlaylists()
        if (player.ctx && player.ctx.kind === 'playlist' && player.ctx.id === p.id) player.ctx.title = v
        renderAll()
      },
    })
  }
  function confirmDeletePlaylist(p) {
    dialog({
      title: 'Delete playlist?',
      ok: 'Delete',
      danger: true,
      body: `<p>This deletes <strong>${esc(p.name)}</strong>. The songs stay in your library.</p>`,
      onOk: () => {
        lib.playlists = lib.playlists.filter((x) => x !== p)
        savePlaylists()
        if (route.name === 'playlist' && route.id === p.id) navigate('#/songs')
        renderAll()
        toast(`Deleted ${p.name}`)
      },
    })
  }
  function confirmDelete(ids) {
    const one = ids.length === 1 ? lib.tracks.get(ids[0]) : null
    dialog({
      title: one ? 'Delete song from Oto?' : `Delete ${ids.length} songs from Oto?`,
      ok: 'Delete',
      danger: true,
      body: `<p>${one ? `<strong>${esc(one.title)}</strong> will be removed` : 'They’ll be removed'} from your library, Liked Songs and playlists. The original files on your computer aren’t touched.</p>`,
      onOk: async () => {
        try {
          await deleteSongs(ids)
        } catch (err) {
          storageError(err)
        }
      },
    })
  }

  function renameSong(id) {
    const t = lib.tracks.get(id)
    if (!t) return
    dialog({
      title: 'Rename song',
      body: `<label class="field"><span>Name</span><input name="title" maxlength="300" value="${esc(t.title)}" autocomplete="off" spellcheck="false"></label>
      <p class="dialog-note">This changes the name in Oto. Your original file isn’t changed.</p>`,
      onOpen: (d) => d.querySelector('input').select(),
      onOk: async (d) => {
        const input = d.querySelector('input')
        const title = input.value.trim()
        if (!title) {
          input.focus()
          return false
        }
        if (title === t.title) return
        const before = t.title
        t.title = title
        try {
          await DB.putTrack(t)
        } catch (err) {
          t.title = before
          storageError(err)
          return false
        }
        changed()
        renderAll()
        toast(`Renamed to “${title}”`)
      },
    })
  }

  function editInfo(ids) {
    const tracks = tracksOf(ids)
    if (!tracks.length) return
    const multi = tracks.length > 1
    const common = (k) => (tracks.every((t) => (t[k] || '') === (tracks[0][k] || '')) ? tracks[0][k] || '' : null)
    const field = (name, label, opts = {}) => {
      const v = common(name)
      const value = v == null ? '' : v === 0 ? '' : v
      return `<label class="field${opts.cls ? ` ${opts.cls}` : ''}"><span>${label}</span><input name="${name}" ${opts.type ? `type="${opts.type}" min="0" max="${opts.max || 9999}"` : ''} value="${esc(value)}" placeholder="${v == null ? 'Multiple values (unchanged)' : opts.ph || ''}" maxlength="300" autocomplete="off" spellcheck="false"></label>`
    }
    const firstCover = common('coverId')
    let newCover // undefined: unchanged, null: removed, Blob: replaced
    dialog({
      title: multi ? `Edit info for ${tracks.length} songs` : 'Edit info',
      wide: true,
      body: `<div class="edit-grid">
        <div class="edit-cover">
          <div class="edit-cover-art">${firstCover ? coverHtml(firstCover, 'edit-img', 'full') : `<div class="edit-img cover-ph">${icon(firstCover === null && multi ? 'image' : 'music')}</div>`}</div>
          <div class="edit-cover-actions"><button type="button" class="pill-btn small" data-cover-pick>${icon('image')}<span>Choose image</span></button><button type="button" class="link-btn" data-cover-remove>Remove</button></div>
        </div>
        <div class="edit-fields">
          ${multi ? '' : field('title', 'Title')}
          ${field('artist', 'Artist')}
          ${field('album', 'Album')}
          ${field('albumArtist', 'Album artist', { ph: 'Same as artist' })}
          <div class="field-row">${multi ? '' : field('track', 'Track', { type: 'number', max: 999 })}${field('disc', 'Disc', { type: 'number', max: 99 })}${field('year', 'Year', { type: 'number', max: 9999 })}</div>
        </div>
      </div>
      <p class="dialog-note">Changes are saved in Oto’s library. Your original files aren’t changed.</p>`,
      onOpen: (d) => {
        hydrate(d)
        d.querySelectorAll('input').forEach((i) => i.addEventListener('input', () => (i.dataset.dirty = '1')))
        d.querySelector('input')?.focus()
        const art = d.querySelector('.edit-cover-art')
        d.querySelector('[data-cover-pick]').onclick = () => {
          const input = $('#cover-input')
          input.value = ''
          input.onchange = () => {
            const f = input.files[0]
            if (!f) return
            newCover = f
            art.innerHTML = `<img class="edit-img" src="${URL.createObjectURL(f)}" alt="">`
          }
          input.click()
        }
        d.querySelector('[data-cover-remove]').onclick = () => {
          newCover = null
          art.innerHTML = `<div class="edit-img cover-ph">${icon('music')}</div>`
        }
      },
      onOk: async (d) => {
        const changes = {}
        for (const input of d.querySelectorAll('input[data-dirty]')) {
          const k = input.name
          const v = input.value.trim()
          if (['track', 'disc', 'year'].includes(k)) changes[k] = Math.max(0, parseInt(v, 10) || 0)
          else changes[k] = v
        }
        if ('title' in changes && !changes.title) changes.title = tracks[0].fileName.replace(/\.[^.]+$/, '')
        if (newCover !== undefined) {
          if (newCover === null) changes.coverId = null
          else {
            const c = await makeCover(newCover)
            if (!c) {
              toast('That image couldn’t be opened. Try a JPG or PNG.')
              return false
            }
            if (c.value) await DB.putCover(c.id, c.value)
            lib.coverIds.add(c.id)
            changes.coverId = c.id
          }
        }
        if (!Object.keys(changes).length) return
        const updated = tracks.map((t) => Object.assign(t, changes))
        try {
          await DB.putTracks(updated)
        } catch (err) {
          storageError(err)
          return false
        }
        changed()
        collectCovers()
        // Keep the album page open if its key changed.
        if (route.name === 'album' && route.album && tracks.some((t) => route.album.tracks.includes(t))) {
          const k = albumKey(tracks[0])
          if (k !== route.id && tracks[0].album) {
            history.replaceState(null, '', `#/album/${encodeURIComponent(k)}`)
          }
        }
        renderAll()
        toast(multi ? `Updated ${plural(tracks.length, 'song')}` : 'Song info updated')
      },
    })
  }

  // ---------------------------------------------------------------- events: main area
  const main = $('#main')
  main.addEventListener('scroll', updateHeaderShadow, { passive: true })

  main.addEventListener('click', (e) => {
    const t = e.target
    const lev = t.closest('[data-lev-toggle], [data-lev-strength], [data-lev-response], [data-lev-between], [data-lev-reset]')
    if (lev) return levelerClick(lev)
    const sortBtn = t.closest('[data-sort]')
    if (sortBtn) return cycleSort(route.name, sortBtn.dataset.sort)

    const action = t.closest('[data-action]')
    if (action) return runAction(action.dataset.action, action, e)

    const big = t.closest('.big-play')
    if (big) return playOrToggle(route.list, route.ctx)
    if (t.closest('.action-shuffle')) return player.setShuffle(!player.shuffle)

    const cardPlay = t.closest('.card-play')
    if (cardPlay) {
      e.stopPropagation()
      const play = JSON.parse(cardPlay.closest('.card').dataset.play)
      const ctx = ctxFor(play)
      return playOrToggle(idsFor(play), ctx)
    }
    const cardEl = t.closest('.card')
    if (cardEl && !t.closest('a')) return navigate(cardEl.dataset.href)

    const row = t.closest('.row[data-id]')
    if (!row) {
      if (!t.closest('a, button') && sel.ids.size) {
        sel.ids.clear()
        applySelection()
      }
      return
    }
    const i = Number(row.dataset.i)
    if (t.closest('.row-play')) {
      if (player.current === row.dataset.id) player.toggle()
      else playList(route.list, i, route.ctx)
      return
    }
    if (t.closest('.like-btn')) return toggleLike([row.dataset.id])
    if (t.closest('.more-btn')) {
      if (!sel.ids.has(row.dataset.id)) selectRow(i)
      return menuAt(t.closest('.more-btn'), trackMenu(selectedIds()))
    }
    if (t.closest('a')) return
    selectRow(i, e)
  })

  main.addEventListener('input', (e) => {
    const f = e.target.closest('[data-lev-field]')
    if (f) setLeveler({ [f.dataset.levField]: Number(f.value) })
  })
  main.addEventListener(
    'toggle',
    (e) => {
      if (e.target.id !== 'lev-advanced') return
      leveler.advancedOpen = e.target.open
      store('oto:levelerAdvanced', leveler.advancedOpen)
    },
    true,
  )

  main.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.row[data-id]')
    if (!row || e.target.closest('a, button')) return
    playList(route.list, Number(row.dataset.i), route.ctx)
  })

  main.addEventListener('keydown', (e) => {
    const cardEl = e.target.closest('.card')
    if (cardEl && (e.key === 'Enter' || e.key === ' ') && e.target === cardEl) {
      e.preventDefault()
      navigate(cardEl.dataset.href)
    }
  })

  main.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.row[data-id]')
    if (row) {
      e.preventDefault()
      if (!sel.ids.has(row.dataset.id)) selectRow(Number(row.dataset.i))
      openMenu(trackMenu(selectedIds()), e.clientX, e.clientY)
      return
    }
    const cardEl = e.target.closest('.card[data-play]')
    if (cardEl) {
      e.preventDefault()
      const play = JSON.parse(cardEl.dataset.play)
      const ctx = ctxFor(play)
      const ids = idsFor(play)
      openMenu(play.kind === 'album' ? albumMenu(play.id) : collectionMenu(ids, ctx), e.clientX, e.clientY)
    }
  })

  // Dragging songs: onto sidebar playlists / Liked Songs, or within a playlist to reorder.
  const DRAG_TYPE = 'application/x-oto-tracks'
  let dragIds = null
  main.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.row[data-id]')
    if (!row) return
    if (!sel.ids.has(row.dataset.id)) selectRow(Number(row.dataset.i))
    dragIds = selectedIds()
    e.dataTransfer.effectAllowed = 'copyMove'
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(dragIds))
    const t = lib.tracks.get(dragIds[0])
    const ghost = htmlToNode(`<div class="drag-ghost">${esc(dragIds.length > 1 ? `${dragIds.length} songs` : `${t.title}${t.artist ? ` · ${t.artist}` : ''}`)}</div>`)
    document.body.append(ghost)
    e.dataTransfer.setDragImage(ghost, -12, -12)
    setTimeout(() => ghost.remove())
    document.body.classList.add('dragging-tracks')
  })
  document.addEventListener('dragend', () => {
    dragIds = null
    document.body.classList.remove('dragging-tracks')
    $$('.drop-target, .drop-before, .drop-after').forEach((el) => el.classList.remove('drop-target', 'drop-before', 'drop-after'))
  })
  main.addEventListener('dragover', (e) => {
    if (!dragIds || !route.playlist || sortState.playlist) return
    const row = e.target.closest('.tracks.reorderable .row[data-id]')
    if (!row) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    $$('.drop-before, .drop-after').forEach((el) => el.classList.remove('drop-before', 'drop-after'))
    const r = row.getBoundingClientRect()
    row.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after')
  })
  main.addEventListener('drop', (e) => {
    if (!dragIds || !route.playlist) return
    const row = e.target.closest('.tracks.reorderable .row[data-id]')
    if (!row) return
    e.preventDefault()
    e.stopPropagation()
    const after = row.classList.contains('drop-after')
    const list = route.list
    const idx = list.indexOf(row.dataset.id)
    let beforeId = after ? list[idx + 1] : list[idx]
    while (beforeId && dragIds.includes(beforeId)) beforeId = list[list.indexOf(beforeId) + 1]
    movePlaylistTracks(route.playlist, dragIds, beforeId || null)
  })

  const sidebar = $('#sidebar')
  sidebar.addEventListener('dragover', (e) => {
    const target = e.target.closest('[data-drop="playlist"], [data-drop="liked"]')
    if (!target || !e.dataTransfer.types.includes(DRAG_TYPE)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    $$('.drop-target').forEach((el) => el !== target && el.classList.remove('drop-target'))
    target.classList.add('drop-target')
  })
  sidebar.addEventListener('dragleave', (e) => {
    const target = e.target.closest('.drop-target')
    if (target && !target.contains(e.relatedTarget)) target.classList.remove('drop-target')
  })
  sidebar.addEventListener('drop', (e) => {
    const target = e.target.closest('[data-drop="playlist"], [data-drop="liked"]')
    if (!target || !e.dataTransfer.types.includes(DRAG_TYPE)) return
    e.preventDefault()
    e.stopPropagation()
    target.classList.remove('drop-target')
    const ids = JSON.parse(e.dataTransfer.getData(DRAG_TYPE) || '[]').filter((id) => lib.tracks.has(id))
    if (!ids.length) return
    if (target.dataset.drop === 'liked') toggleLike(ids, true)
    else {
      const p = lib.playlists.find((x) => x.id === target.dataset.playlist)
      if (p) addToPlaylist(p, ids)
    }
  })
  sidebar.addEventListener('click', (e) => {
    const action = e.target.closest('[data-action]')
    if (action) runAction(action.dataset.action, action, e)
  })
  sidebar.addEventListener('contextmenu', (e) => {
    const pl = e.target.closest('[data-playlist]')
    if (!pl) return
    e.preventDefault()
    const p = lib.playlists.find((x) => x.id === pl.dataset.playlist)
    if (p) openMenu(playlistMenu(p), e.clientX, e.clientY)
  })

  const panelEl = $('#panel')
  panelEl.addEventListener('click', (e) => {
    const action = e.target.closest('[data-action]')
    if (action) return runAction(action.dataset.action, action, e)
    const rm = e.target.closest('[data-remove]')
    if (rm) return player.removeQueued(rm.dataset.remove)
    const q = e.target.closest('.q-row')
    if (!q || e.target.closest('a')) return
    if (q.dataset.qid) player.jumpQueue(q.dataset.qid)
    else if (q.dataset.pos) player.jumpOrder(Number(q.dataset.pos))
  })
  panelEl.addEventListener('keydown', (e) => {
    const q = e.target.closest('.q-row')
    if (q && (e.key === 'Enter' || e.key === ' ') && e.target === q) {
      e.preventDefault()
      q.click()
    }
  })
  panelEl.addEventListener('contextmenu', (e) => {
    const q = e.target.closest('.q-row')
    if (!q) return
    e.preventDefault()
    const id = q.dataset.qid ? player.queue.find((x) => x.qid === q.dataset.qid)?.id : player.order[Number(q.dataset.pos)]
    if (!id) return
    const items = trackMenu([id])
    if (q.dataset.qid) items.unshift({ label: 'Remove from queue', icon: 'x', action: () => player.removeQueued(q.dataset.qid) }, { sep: true })
    openMenu(items, e.clientX, e.clientY)
  })

  function runAction(name, el) {
    switch (name) {
      case 'add-files':
        return pickFiles()
      case 'add-folder':
        return pickFolder()
      case 'new-playlist':
        return promptNewPlaylist()
      case 'playlist-menu':
        return route.playlist && menuAt(el, playlistMenu(route.playlist))
      case 'album-menu':
        return route.album && menuAt(el, albumMenu(route.album.key))
      case 'close-panel':
        return setPanel(false)
      case 'clear-queue':
        player.queue = []
        saveSession()
        return renderPanel()
      case 'like-current':
        return player.current && toggleLike([player.current])
    }
  }

  // ---------------------------------------------------------------- events: chrome
  function pickFiles() {
    const input = $('#file-input')
    input.value = ''
    input.click()
  }
  function pickFolder() {
    const input = $('#folder-input')
    input.value = ''
    input.click()
  }
  for (const id of ['#file-input', '#folder-input']) {
    $(id).addEventListener('change', (e) => {
      const files = [...e.target.files]
      e.target.value = '' // so picking the same files again still works
      if (files.length) addFiles(files)
    })
  }
  $('#add-music').addEventListener('click', (e) =>
    menuAt(e.currentTarget, [
      { label: 'Add files…', icon: 'upload', hint: 'Ctrl+O', action: pickFiles },
      { label: 'Add a folder…', icon: 'folder-open', hint: 'Ctrl+Shift+O', action: pickFolder },
    ]),
  )
  $('#back').addEventListener('click', () => history.back())
  $('#forward').addEventListener('click', () => history.forward())

  const searchInput = $('#search')
  let searchTimer = 0
  searchInput.addEventListener('input', () => {
    $('#search-clear').hidden = !searchInput.value
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => {
      const q = searchInput.value
      const href = `#/search/${encodeURIComponent(q)}`
      if (route.name === 'search') {
        history.replaceState(null, '', href)
        sel.ids.clear()
        renderMain()
        renderSidebar()
      } else if (q.trim()) navigate(href)
    }, 150)
  })
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      if (searchInput.value) {
        searchInput.value = ''
        searchInput.dispatchEvent(new Event('input'))
      } else searchInput.blur()
    } else if (e.key === 'Enter' && route.list.length) {
      playList(route.list, 0, route.ctx)
    } else if (e.key === 'ArrowDown' && route.list.length) {
      e.preventDefault()
      searchInput.blur()
      selectRow(0)
      $('#main .row[data-i="0"]')?.scrollIntoView({ block: 'nearest' })
    }
  })
  $('#search-clear').addEventListener('click', () => {
    searchInput.value = ''
    searchInput.focus()
    searchInput.dispatchEvent(new Event('input'))
  })

  $('#play').addEventListener('click', () => player.toggle())
  $('#next').addEventListener('click', () => player.next())
  $('#prev').addEventListener('click', () => player.prev())
  $('#shuffle').addEventListener('click', () => player.setShuffle(!player.shuffle))
  $('#repeat').addEventListener('click', () => player.cycleRepeat())
  $('#mute').addEventListener('click', () => player.toggleMute())
  $('#np-like').addEventListener('click', () => player.current && toggleLike([player.current]))
  $('#np-cover').addEventListener('click', () => player.current && setPanel(!!$('#panel').hidden))
  $('#queue-btn').addEventListener('click', () => setPanel(!!$('#panel').hidden))
  $('#leveler-btn').addEventListener('click', () => {
    setLeveler({ on: !leveler.settings.on })
    toast(leveler.settings.on ? 'Even out volume is on' : 'Even out volume is off')
  })
  $('#leveler-btn').addEventListener('contextmenu', (e) => {
    e.preventDefault()
    navigate('#/settings')
  })
  $('#settings-btn').addEventListener('click', () => navigate('#/settings'))

  makeSlider($('#seek'), {
    onInput(frac) {
      seekDrag.active = true
      const d = audio.duration || player.track()?.duration || 0
      setSlider($('#seek'), frac)
      $('#time-cur').textContent = fmtTime(frac * d)
    },
    onCommit(frac) {
      seekDrag.active = false
      const d = audio.duration || player.track()?.duration || 0
      if (audio.src) player.seek(frac * d)
      else player.pendingSeek = frac * d
      updateProgress()
    },
    onKey: (step) => player.seek(audio.currentTime + step * 5),
  })
  makeSlider($('#volume'), {
    onInput: (frac) => player.setVolume(frac),
    onCommit: (frac) => player.setVolume(frac),
    onKey: (step) => player.setVolume(player.volume + step * 0.05),
  })
  $('#volume').addEventListener('wheel', (e) => {
    e.preventDefault()
    player.setVolume(player.volume - Math.sign(e.deltaY) * 0.05)
  }, { passive: false })

  // Dropping files from Explorer.
  let dragDepth = 0
  const overlay = $('#drop-overlay')
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files')
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    dragDepth++
    overlay.hidden = false
  })
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return
    dragDepth = Math.max(0, dragDepth - 1)
    if (!dragDepth) overlay.hidden = true
  })
  window.addEventListener('dragover', (e) => {
    if (hasFiles(e)) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    } else if (!e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault()
  })
  window.addEventListener('drop', async (e) => {
    e.preventDefault()
    dragDepth = 0
    overlay.hidden = true
    if (!hasFiles(e)) return
    const files = await filesFromDrop(e.dataTransfer)
    addFiles(files)
  })

  // Mouse back/forward buttons.
  window.addEventListener('mouseup', (e) => {
    if (e.button === 3) {
      e.preventDefault()
      history.back()
    } else if (e.button === 4) {
      e.preventDefault()
      history.forward()
    }
  })

  // ---------------------------------------------------------------- keyboard
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return
    const typing = !!e.target.closest('input, textarea, select, [contenteditable="true"]')
    const ctrl = e.ctrlKey || e.metaKey
    const k = e.key

    if (openMenuEl) {
      if (k === 'Escape') {
        e.preventDefault()
        closeMenu()
      }
      return
    }
    if (ctrl && !e.altKey) {
      const lower = k.toLowerCase()
      if (lower === 'f' || lower === 'k' || lower === 'l') {
        e.preventDefault()
        searchInput.focus()
        searchInput.select()
        return
      }
      if (lower === 'o') {
        e.preventDefault()
        return e.shiftKey ? pickFolder() : pickFiles()
      }
      if (lower === 'n') {
        e.preventDefault()
        return promptNewPlaylist()
      }
      if (typing) return
      if (k === 'ArrowRight') return e.preventDefault(), player.next()
      if (k === 'ArrowLeft') return e.preventDefault(), player.prev()
      if (k === 'ArrowUp') return e.preventDefault(), player.setVolume(player.volume + 0.1)
      if (k === 'ArrowDown') return e.preventDefault(), player.setVolume(player.volume - 0.1)
      if (lower === 's') return e.preventDefault(), player.setShuffle(!player.shuffle)
      if (lower === 'r') return e.preventDefault(), player.cycleRepeat()
      if (lower === 'a' && route.list.length) {
        e.preventDefault()
        route.list.forEach((id) => sel.ids.add(id))
        return applySelection()
      }
      return
    }
    if (e.altKey && !ctrl) {
      if (k === 'ArrowLeft') return e.preventDefault(), history.back()
      if (k === 'ArrowRight') return e.preventDefault(), history.forward()
      return
    }
    if (typing) return
    if (k === ' ' && !e.target.closest('.slider')) {
      e.preventDefault()
      return player.toggle()
    }
    if (e.shiftKey && k === 'ArrowRight') return e.preventDefault(), player.seek(audio.currentTime + 5)
    if (e.shiftKey && k === 'ArrowLeft') return e.preventDefault(), player.seek(audio.currentTime - 5)
    if (k === 'm' || k === 'M') return player.toggleMute()
    if (k === 'Escape') {
      if (sel.ids.size) {
        sel.ids.clear()
        applySelection()
      }
      return
    }
    if (e.target.closest('.slider')) return
    const list = route.list || []
    if ((k === 'ArrowDown' || k === 'ArrowUp') && list.length) {
      e.preventDefault()
      const ids = selectedIds()
      const curIdx = ids.length ? list.indexOf(k === 'ArrowDown' ? ids[ids.length - 1] : ids[0]) : -1
      const i = clamp(curIdx + (k === 'ArrowDown' ? 1 : -1), 0, list.length - 1)
      if (e.shiftKey) {
        if (sel.anchor < 0) sel.anchor = Math.max(0, curIdx)
        selectRow(i, { shiftKey: true })
      } else selectRow(i)
      $(`#main .row[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' })
      return
    }
    if (k === 'Enter' && sel.ids.size && !e.target.closest('button, a')) {
      e.preventDefault()
      const first = list.findIndex((id) => sel.ids.has(id))
      if (first >= 0) playList(list, first, route.ctx)
      return
    }
    if (k === 'F2' && sel.ids.size) {
      e.preventDefault()
      const ids = selectedIds()
      return ids.length === 1 ? renameSong(ids[0]) : editInfo(ids)
    }
    if ((k === 'Delete' || k === 'Backspace') && sel.ids.size) {
      e.preventDefault()
      const ids = selectedIds()
      if (route.name === 'playlist' && route.playlist) removeFromPlaylist(route.playlist, ids)
      else confirmDelete(ids)
    }
  })

  window.addEventListener('blur', closeMenu)
  window.addEventListener('resize', closeMenu)
  // Ignore scroll events that were already on their way when the menu opened.
  main.addEventListener('scroll', () => performance.now() - menuOpenedAt > 200 && closeMenu(), { passive: true })

  // ---------------------------------------------------------------- start
  async function start() {
    for (const el of $$('[data-icon]')) el.innerHTML = icon(el.dataset.icon)
    if (leveler.settings.on) startLeveler()
    applyVolume()
    updateModes()
    updateLevelerButton()
    updateNowPlaying()
    try {
      const [tracks, liked, playlists, coverIds] = await Promise.all([DB.allTracks(), DB.get('liked'), DB.get('playlists'), DB.coverIds()])
      for (const t of tracks) {
        lib.tracks.set(t.id, t)
        imp.keys.add(t.key)
      }
      for (const [id, ts] of liked || []) if (lib.tracks.has(id)) lib.liked.set(id, ts)
      lib.playlists = Array.isArray(playlists) ? playlists : []
      for (const id of coverIds) lib.coverIds.add(id)
    } catch (err) {
      console.error(err)
      toast('Couldn’t open your library. Restart Oto to try again.', { ms: 10000 })
    }
    lib.ready = true
    measureSongs()
    changed()
    if (!location.hash) history.replaceState(null, '', '#/songs')
    renderMain()
    renderSidebar()
    restoreSession()
    if (load('oto:panel', false) && player.current) setPanel(true)
    document.body.classList.add('ready')
  }

  // Exposed for tests.
  window.__oto = { lib, player, audio, route: () => route, imp, leveler }
  start()
})()
