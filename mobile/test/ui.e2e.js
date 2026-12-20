// Drives the phone UI in a phone-sized Chromium (touch, Pixel 7 screen): imports
// MP3s, plays them, uses the queue, shuffle, playlists, search, editing,
// deleting and Even out volume, then reloads and checks everything was kept.
//
// In a browser the app uses its web engine (IndexedDB + <audio>); on Android the
// same UI talks to the native player instead (see test/android.e2e.js).
//
//   node test/ui.e2e.js
//   CHROMIUM=/path/to/chrome SCREENSHOTS=some/folder node test/ui.e2e.js
'use strict'
const { chromium, devices } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { serve } = require('./serve.js')
const fx = require('../../desktop/test/fixtures.js')

const WWW = path.join(__dirname, '..', 'www')
const TONE = path.join(__dirname, '..', '..', 'desktop', 'test', 'loud-and-quiet.mp3')
const QUIET_SONG = path.join(__dirname, '..', '..', 'desktop', 'test', 'quiet-song.mp3')
const shots = process.env.SCREENSHOTS
let step = 0
let page
const log = (msg) => console.log(`${String(++step).padStart(2)}. ${msg}`)

async function shot(name) {
  if (!shots) return
  fs.mkdirSync(shots, { recursive: true })
  await page.waitForTimeout(350) // let sheets finish sliding
  await page.screenshot({ path: path.join(shots, `${name}.png`) })
}

const view = (name) => page.waitForSelector(`#main[data-view="${name}"]`)
const state = () =>
  page.evaluate(() => {
    const o = window.__oto
    const t = o.player.track
    const title = (e) => o.lib.tracks.get(e.id)?.title
    return {
      current: t ? t.title : null,
      wants: o.player.wants,
      entries: o.player.entries.map(title),
      index: o.player.index,
      queued: o.player.entries.slice(o.player.index + 1).filter((e) => e.q).map(title),
      shuffle: o.player.shuffle,
      repeat: o.player.repeat,
    }
  })
const rowTitles = () => page.$$eval('#main .rows .row .row-title', (els) => els.map((e) => e.textContent))
const waitCurrent = (title) => page.waitForFunction((t) => window.__oto.player.track?.title === t, title)
const waitPlaying = () => page.waitForFunction(() => window.__oto.player.playing === true)
async function sheetItem(label) {
  await page.locator('.sheet-wrap.open .sheet-item', { hasText: label }).first().click()
}
async function back() {
  await page.evaluate(() => window.__oto.back())
  await page.waitForTimeout(300)
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oto-mobile-'))
  const files = fx.writeLibrary(path.join(tmp, 'music'), { extra: 40 })
  const { server, url } = await serve(WWW)
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || undefined,
    args: ['--autoplay-policy=no-user-gesture-required'],
  })
  const context = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: shots ? 2 : 1 })
  page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (err) => {
    console.error('PAGE ERROR:', err)
    process.exitCode = 1
  })
  page.on('console', (m) => m.type() === 'error' && console.error('console.error:', m.text()))

  try {
    await page.goto(url)
    await page.waitForSelector('body.ready')

    log('empty library shows how to add music')
    await view('home')
    await page.getByRole('heading', { name: 'Add your music' }).waitFor()
    await shot('01-empty')

    log('import six songs (tags, Shift_JIS, covers, untagged file name)')
    let [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Add songs' }).first().click()])
    await chooser.setFiles(files.map((f) => f.file))
    await page.waitForFunction(() => window.__oto.lib.tracks.size === 6 && !window.__oto.imp.running, null, { timeout: 30000 })
    await page.locator('.toast', { hasText: 'Added 6 songs' }).waitFor()
    const tracks = await page.evaluate(() => [...window.__oto.lib.tracks.values()].map((t) => ({ title: t.title, artist: t.artist, album: t.album, track: t.track, year: t.year, cover: !!t.coverId })))
    for (const f of files) {
      const t = tracks.find((x) => x.title === f.expect.title)
      assert.ok(t, `missing ${f.expect.title}`)
      assert.equal(t.artist, f.expect.artist)
      assert.equal(t.album, f.expect.album)
      assert.equal(t.cover, f.expect.cover, `cover of ${t.title}`)
    }
    await page.locator('.tiles .tile').first().waitFor()
    await shot('02-home')

    log('importing the same files again adds nothing')
    ;[chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-act="settings"]').then(() => sheetItem('Add songs'))])
    await chooser.setFiles(files.slice(0, 3).map((f) => f.file))
    await page.locator('.toast', { hasText: '3 already in your library' }).waitFor()
    assert.equal(await page.evaluate(() => window.__oto.lib.tracks.size), 6)

    log('library: filters and sorting')
    await page.click('.tab[data-tab="library"]')
    await view('library')
    await page.click('.chip[data-filter="albums"]')
    assert.deepEqual(await page.$$eval('.lrow .lrow-title', (els) => els.map((e) => e.textContent).sort()), ['Lemon', 'THE BOOK', 'strobo', 'アイドル'].sort())
    await page.click('.chip[data-filter="artists"]')
    assert.equal(await page.locator('.lrow').count(), 4)
    await page.click('.chip.clear')
    await page.click('[data-act="lib-sort"]')
    await page.getByText('Alphabetical').waitFor()
    await shot('03-library')

    log('play from All songs; mini player follows')
    await page.click('.lrow[href="#/songs"]')
    await view('songs')
    const order = await rowTitles()
    await page.locator('#main .row').nth(1).click()
    await waitCurrent(order[1])
    await waitPlaying()
    assert.equal(await page.textContent('#mini-title'), order[1])
    await page.waitForFunction(() => window.__oto.curPos() > 0.5)
    await shot('04-songs-playing')

    log('pause and resume from the mini player')
    await page.click('#mini-play')
    await page.waitForFunction(() => !window.__oto.player.playing)
    assert.equal(await page.getAttribute('#mini-play', 'aria-label'), 'Play')
    await page.click('#mini-play')
    await waitPlaying()

    log('full-screen player: next, previous, like')
    await page.click('#mini-open')
    await page.waitForSelector('#np.open')
    assert.equal(await page.textContent('#np-title'), order[1])
    assert.equal(await page.textContent('#np-context-name'), 'All songs')
    await page.click('#np-next')
    await waitCurrent(order[2])
    await page.click('#np-prev')
    await waitCurrent(order[1])
    await page.click('#np-like')
    await page.waitForFunction(() => window.__oto.lib.liked.size === 1)
    assert.equal(await page.getAttribute('#np-like', 'aria-pressed'), 'true')
    await shot('05-now-playing')

    log('seek with the slider')
    await page.$eval('#np-slider', (s) => {
      s.value = '500'
      s.dispatchEvent(new Event('input', { bubbles: true }))
      s.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await page.waitForFunction(() => window.__oto.curPos() > 15)

    log('shuffle keeps the current song and every other song')
    await page.click('#np-shuffle')
    let s = await state()
    assert.equal(s.shuffle, true)
    assert.equal(s.current, order[1])
    assert.equal(s.index, 0)
    assert.deepEqual([...s.entries].sort(), [...order].sort())
    await page.click('#np-shuffle')
    s = await state()
    assert.deepEqual(s.entries, order)
    assert.equal(s.index, 1)

    log('repeat cycles off → all → one')
    await page.click('#np-repeat')
    assert.equal((await state()).repeat, 'all')
    await page.click('#np-repeat')
    assert.equal((await state()).repeat, 'one')
    await page.click('#np-repeat')
    assert.equal((await state()).repeat, 'off')

    log('queue: play next, see it in the queue, it plays and then leaves the queue')
    await page.click('#np-close')
    await page.waitForSelector('#np', { state: 'hidden' })
    const last = order[5]
    await page.locator('#main .row').nth(5).locator('.row-more').click()
    await sheetItem('Play next')
    s = await state()
    assert.deepEqual(s.queued, [last])
    await page.click('#mini-open')
    await page.click('#np-queue')
    await page.locator('.queue-head', { hasText: 'Next in queue' }).waitFor()
    await shot('06-queue')
    await page.locator('.queue-list .row', { hasText: last }).first().waitFor()
    await back()
    await page.click('#np-next')
    await waitCurrent(last)
    await page.waitForFunction(() => window.__oto.player.entries.filter((e) => e.q).length === 1)
    await page.click('#np-next')
    await waitCurrent(order[2])
    await page.waitForFunction(() => window.__oto.player.entries.every((e) => !e.q))
    assert.deepEqual((await state()).entries, order)
    await back()
    await page.waitForSelector('#np', { state: 'hidden' })

    log('long-press a song for its menu; make a playlist from it')
    await page.locator('#main .row').nth(0).click({ button: 'right' })
    await page.locator('.sheet-wrap.open .sheet-title', { hasText: order[0] }).waitFor()
    await shot('07-song-menu')
    await sheetItem('Add to playlist')
    await sheetItem('New playlist')
    await page.fill('.dialog input', 'Drive')
    await page.click('.dialog button[type="submit"]')
    await view('playlist')
    assert.deepEqual(await rowTitles(), [order[0]])

    log('add songs to the playlist from its page')
    await page.click('[data-act="add-to-this"]')
    await page.locator('.sheet-wrap.open .row.pick').first().waitFor()
    await page.fill('.sheet-wrap.open input[type="search"]', 'yoasobi')
    await page.waitForFunction(() => document.querySelectorAll('.sheet-wrap.open .row.pick').length === 3)
    for (const t of ['群青', 'アイドル']) await page.locator('.sheet-wrap.open .row.pick', { hasText: t }).locator('.add-one').click()
    await page.click('.sheet-wrap.open [data-done]')
    await page.waitForFunction(() => document.querySelectorAll('#main .rows .row').length === 3)
    assert.deepEqual(await rowTitles(), [order[0], '群青', 'アイドル'])

    log('edit the playlist: drag to reorder, remove a song')
    await page.click('[data-act="collection-menu"]')
    await sheetItem('Edit playlist')
    await page.waitForSelector('.rows.editing')
    const grip = page.locator('#main .row').nth(2).locator('[data-grip]')
    const box = await grip.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - i * 17)
    await page.mouse.up()
    await page.waitForFunction(() => document.querySelector('#main .row .row-title')?.textContent === 'アイドル')
    assert.deepEqual(await rowTitles(), ['アイドル', order[0], '群青'])
    await shot('08-edit-playlist')
    await page.locator('#main .row', { hasText: '群青' }).locator('[data-act="remove-from-playlist"]').click()
    await page.click('[data-act="done-editing"]')
    assert.deepEqual(await rowTitles(), ['アイドル', order[0]])

    log('play the playlist with the big button')
    await page.click('[data-act="play-all"]')
    await waitCurrent('アイドル')
    assert.equal(await page.evaluate(() => window.__oto.player.ctx.kind), 'playlist')
    await page.click('[data-act="play-all"]')
    await page.waitForFunction(() => !window.__oto.player.wants)

    log('search with hiragana finds katakana and kanji titles')
    await page.click('.tab[data-tab="search"]')
    await view('search')
    await page.fill('#search-input', 'あいどる')
    await page.locator('#search-results .row', { hasText: 'アイドル' }).waitFor()
    await page.fill('#search-input', 'よるにかける')
    await page.waitForFunction(() => document.querySelectorAll('#search-results .row').length === 0)
    await page.fill('#search-input', '夜に')
    await page.locator('#search-results .row', { hasText: '夜に駆ける' }).click()
    await waitCurrent('夜に駆ける')
    await page.fill('#search-input', 'yoasobi')
    await page.locator('#search-results .lrow', { hasText: 'YOASOBI' }).first().waitFor()
    await shot('09-search')

    log('artist and album pages')
    await page.locator('#search-results .lrow', { hasText: 'YOASOBI' }).first().click()
    await view('artist')
    assert.equal(await page.textContent('.hero-title'), 'YOASOBI')
    assert.equal(await page.locator('#main .rows .row').count(), 3)
    await page.locator('.card', { hasText: 'THE BOOK' }).click()
    await view('album')
    assert.deepEqual(await rowTitles(), ['夜に駆ける', '群青'])
    assert.deepEqual(await page.$$eval('#main .row-num', (els) => els.map((e) => e.textContent)), ['2', '3'])
    await shot('10-album')

    log('back button walks back through pages, then to Home')
    await back()
    await view('artist')
    await back()
    await view('search')
    await back()
    await view('home')

    log('edit song info')
    await page.click('.tab[data-tab="library"]')
    await page.click('.lrow[href="#/songs"]')
    await view('songs')
    await page.locator('#main .row', { hasText: 'Kataomoi' }).locator('.row-more').click()
    await sheetItem('Edit song info')
    await page.fill('.dialog [name="title"]', 'カタオモイ')
    await page.fill('.dialog [name="album"]', 'Walpurgis')
    await page.fill('.dialog [name="year"]', '2021')
    await shot('11-edit-info')
    await page.click('.dialog button[type="submit"]')
    await page.locator('#main .row-title', { hasText: 'カタオモイ' }).waitFor()
    assert.ok(await page.evaluate(() => [...window.__oto.lib.tracks.values()].some((t) => t.title === 'カタオモイ' && t.album === 'Walpurgis' && t.year === 2021)))

    log('delete a song: it leaves the library, playlists and the queue')
    await page.locator('#main .row').first().click()
    await waitPlaying()
    await page.locator('#main .row', { hasText: order[0] }).locator('.row-more').click()
    await sheetItem('Delete from Oto')
    await page.click('.dialog button[type="submit"]')
    await page.waitForFunction(() => window.__oto.lib.tracks.size === 5)
    s = await state()
    assert.ok(!s.entries.includes(order[0]))
    assert.deepEqual(await page.evaluate(() => window.__oto.lib.playlists[0].trackIds.length), 1)

    log('even out volume: its own settings, and quiet and loud parts of a song get closer')
    await page.click('.tab[data-tab="home"]')
    await view('home')
    ;[chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-act="settings"]').then(() => sheetItem('Add songs'))])
    await chooser.setFiles([TONE])
    await page.waitForFunction(() => window.__oto.lib.tracks.size === 6 && !window.__oto.imp.running, null, { timeout: 30000 })
    await page.click('[data-act="settings"]')
    assert.equal(await page.locator('.sheet-wrap.open .sheet-item', { hasText: 'Even out volume' }).locator('.sheet-item-note').textContent(), 'Off')
    await sheetItem('Even out volume')
    await page.waitForSelector('.sheet-wrap.open #leveler')
    assert.equal(await page.getAttribute('[data-lev-toggle]', 'aria-checked'), 'false')
    assert.equal(await page.textContent('#lev-now'), 'Off. Turn it on to hear the difference.')
    await page.click('[data-lev-toggle]')
    await page.waitForFunction(() => window.__oto.engine.getLeveler().then((r) => r.settings.on))
    assert.equal(await page.getAttribute('[data-lev-toggle]', 'aria-checked'), 'true')
    assert.equal(await page.textContent('#lev-now'), 'Play a song to see it at work.')
    // Turning it on measures each song's loudness in the background ("Between songs").
    const lufsOf = (title) => page.evaluate((t) => [...window.__oto.lib.tracks.values()].find((x) => x.title === t)?.lufs, title)
    await page.waitForFunction(() => [...window.__oto.lib.tracks.values()].every((t) => t.lufs !== undefined), null, { timeout: 30000 })
    assert.ok(Math.abs((await lufsOf('Loud and quiet')) + 6.55) < 0.3, 'the tone measures about −6.6 LUFS, like ffmpeg says')
    // A song is loaded (paused), so the status talks about it; the silent test songs can't be measured.
    await page.waitForFunction(() => document.querySelector('#lev-songs').textContent === 'This song couldn’t be measured, so it plays at its own volume.')
    await back()
    await page.click('.tab[data-tab="library"]')
    await page.click('.lrow[href="#/songs"]')
    await view('songs')
    await page.locator('#main .row', { hasText: 'Loud and quiet' }).click()
    await waitCurrent('Loud and quiet')
    await waitPlaying()
    // The tone is 3 s at −8.5 dB, then 3 s at −32.6 dB (24 dB quieter), twice.
    // Right after a song change the position can briefly still be the old song's,
    // so the loud reading also waits until the loud part is actually heard.
    const reading = async (from, to, atLeast = -100, title = 'Loud and quiet') => {
      for (const end = Date.now() + 20000; Date.now() < end; await page.waitForTimeout(50)) {
        const r = await page.evaluate(async ([a, b, min, title]) => {
          const o = window.__oto
          const q = await o.engine.getQueue()
          const e = o.player.entries.find((x) => x.key === q.key)
          if (!e || o.lib.tracks.get(e.id)?.title !== title || !q.playing) return null
          const { stats } = await o.engine.getLeveler()
          return q.position > a && q.position < b && stats.age >= 0 && stats.inLevel > min ? stats : null
        }, [from, to, atLeast, title])
        if (r) return r
      }
      throw new Error(`no reading of ${title} between ${from} and ${to} s`)
    }
    const loud = await reading(1.8, 2.8, -20)
    const quiet = await reading(4.8, 5.8)
    const inGap = loud.inLevel - quiet.inLevel
    const outGap = loud.outLevel - quiet.outLevel
    console.log(`    before: ${inGap.toFixed(1)} dB apart, after: ${outGap.toFixed(1)} dB apart (turned down ${loud.reduction.toFixed(1)} dB when loud)`)
    assert.ok(inGap > 20, `the tone's sections are ${inGap.toFixed(1)} dB apart`)
    assert.ok(outGap < inGap - 5, 'loud and quiet parts are closer together')
    assert.ok(outGap > 6, 'but you can still tell them apart')
    assert.ok(loud.reduction > 4 && quiet.reduction < 1)
    // Between songs is on too (Closer): the tone is a loud song, so all of it is turned down 2.2 dB first.
    assert.ok(Math.abs(loud.song + 2.22) < 0.3 && Math.abs(quiet.song + 2.22) < 0.3, `the loud song is turned down (${loud.song})`)
    assert.ok(Math.abs(quiet.outLevel - quiet.inLevel - quiet.song - 5) < 1, 'quiet parts get the Medium boost of 5 dB')

    await page.click('.tab[data-tab="home"]')
    await view('home')
    await page.click('[data-act="settings"]')
    assert.equal(await page.locator('.sheet-wrap.open .sheet-item', { hasText: 'Even out volume' }).locator('.sheet-item-note').textContent(), 'On')
    await sheetItem('Even out volume')
    await page.waitForFunction(() => /turned (up|down) by/.test(document.querySelector('#lev-now').textContent))
    await page.click('[data-lev-strength="strong"]')
    await page.waitForFunction(() => window.__oto.engine.getLeveler().then((r) => r.settings.threshold === -28 && r.settings.boost === 8))
    assert.match(await page.textContent('[data-hint="strength"]'), /\w/)
    await page.click('#lev-advanced summary')
    await page.focus('[data-lev-field="ratio"]')
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => window.__oto.engine.getLeveler().then((r) => r.settings.ratio === 3.3))
    assert.equal(await page.textContent('[data-out="ratio"]'), '3.3 : 1')
    assert.equal(await page.locator('[data-lev-strength].on').count(), 0, 'a custom ratio is no preset')
    assert.match(await page.textContent('[data-hint="strength"]'), /your own settings/)
    await page.click('[data-lev-response="smooth"]')
    await page.waitForFunction(() => window.__oto.engine.getLeveler().then((r) => r.settings.attack === 40 && r.settings.release === 800))
    await shot('12-even-out-volume')
    await page.click('[data-lev-reset]')
    await page.waitForFunction(() => window.__oto.engine.getLeveler().then((r) => r.settings.ratio === 2.2 && r.settings.attack === 15 && r.settings.on))
    assert.equal(await page.getAttribute('[data-lev-strength="medium"]', 'aria-checked'), 'true')
    assert.equal(await page.getAttribute('[data-lev-response="balanced"]', 'aria-checked'), 'true')
    await back()
    assert.equal(await page.locator('.sheet-wrap').count(), 0)

    log('even out volume between songs: a quiet song is turned up, a loud one down')
    ;[chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-act="settings"]').then(() => sheetItem('Add songs'))])
    await chooser.setFiles([QUIET_SONG])
    await page.waitForFunction(() => window.__oto.lib.tracks.size === 7 && !window.__oto.imp.running, null, { timeout: 30000 })
    await page.waitForFunction(() => [...window.__oto.lib.tracks.values()].every((t) => t.lufs !== undefined), null, { timeout: 30000 })
    assert.ok(Math.abs((await lufsOf('Quiet song')) + 28.13) < 0.3, 'the quiet song measures about −28.1 LUFS, like ffmpeg says')
    await page.click('.tab[data-tab="library"]')
    await page.click('.lrow[href="#/songs"]')
    await view('songs')
    await page.locator('#main .row', { hasText: 'Quiet song' }).click()
    await waitCurrent('Quiet song')
    await waitPlaying()
    const soft = await reading(3, 6, -40, 'Quiet song')
    const gapBefore = loud.inLevel - soft.inLevel
    const gapAfter = loud.outLevel - soft.outLevel
    console.log(`    ${gapBefore.toFixed(1)} dB apart before, ${gapAfter.toFixed(1)} dB after (quiet song turned up ${soft.song.toFixed(1)} dB, loud one ${loud.song.toFixed(1)} dB)`)
    assert.ok(Math.abs(soft.song - 8.57) < 0.3, `the quiet song is turned up about 8.6 dB (${soft.song})`)
    assert.ok(gapAfter < gapBefore - 10, 'the quiet song is a lot closer to the loud one')
    assert.ok(gapAfter > 2, 'but it is still a bit quieter')
    await page.click('.tab[data-tab="home"]')
    await view('home')
    await page.click('[data-act="settings"]')
    await sheetItem('Even out volume')
    await page.waitForSelector('.sheet-wrap.open #leveler')
    assert.equal(await page.getAttribute('[data-lev-between="closer"]', 'aria-checked'), 'true', 'Closer is the default')
    await page.waitForFunction(() => document.querySelector('#lev-songs').textContent === 'This song: turned up by 8.6 dB.')
    const songGain = (want) => page.waitForFunction((w) => window.__oto.engine.getLeveler().then((r) => r.stats.age >= 0 && Math.abs(r.stats.song - w) < 0.3), want, { timeout: 10000 })
    await page.click('[data-lev-between="same"]')
    await page.waitForFunction(() => window.__oto.engine.getLeveler().then((r) => r.settings.match === 1))
    await songGain(10)
    await page.waitForFunction(() => document.querySelector('#lev-songs').textContent === 'This song: turned up by 10.0 dB.')
    assert.match(await page.textContent('[data-hint="between"]'), /same volume/)
    await shot('12b-between-songs')
    await page.click('[data-lev-between="off"]')
    await songGain(0)
    assert.equal(await page.isHidden('#lev-songs'), true, 'no song status when Between songs is off')
    await page.click('[data-lev-between="closer"]')
    await songGain(8.57)
    await back()
    assert.equal(await page.locator('.sheet-wrap').count(), 0)

    log('rename the playing song from the player menu')
    const oldName = (await state()).current
    const newName = `${oldName} (Live)`
    await page.click('#mini-open')
    await page.waitForSelector('#np.open')
    await page.click('#np-more')
    await sheetItem('Rename')
    await page.waitForFunction((t) => {
      const i = document.querySelector('.dialog [name="title"]')
      return i && i.value === t && i.selectionStart === 0 && i.selectionEnd === t.length
    }, oldName)
    await page.fill('.dialog [name="title"]', '  ')
    await page.click('.dialog button[type="submit"]')
    assert.equal(await page.locator('.dialog-wrap.open').count(), 1, 'an empty name is refused')
    await page.fill('.dialog [name="title"]', newName)
    await shot('13-rename')
    await page.click('.dialog button[type="submit"]')
    await page.waitForFunction((t) => document.querySelector('#np-title').textContent === t && document.querySelector('#mini-title').textContent === t, newName)
    await waitCurrent(newName)
    await back()
    await page.waitForSelector('#np:not(.open)')
    await page.locator('#main .row-title', { hasText: newName }).waitFor()

    log('reload: library, likes, playlists and the playing song are all kept')
    const before = await state()
    await page.evaluate(() => window.__oto.player.wants && document.querySelector('#mini-play').click())
    await page.waitForTimeout(600) // session is saved shortly after a change
    await page.reload()
    await page.waitForSelector('body.ready')
    assert.equal(await page.evaluate(() => window.__oto.lib.tracks.size), 7)
    assert.equal(await page.evaluate(() => window.__oto.leveler.settings.on), true, 'Even out volume is still on')
    assert.ok(Math.abs((await lufsOf(newName)) + 28.13) < 0.3, 'measured loudness is kept, through the rename too')
    await page.waitForFunction(() => window.__oto.engine.getLeveler().then((r) => r.settings.on && r.settings.ratio === 2.2))
    assert.equal(await page.evaluate(() => window.__oto.lib.playlists.length), 1)
    await page.waitForFunction(() => window.__oto.player.track)
    s = await state()
    assert.equal(s.current, before.current)
    assert.deepEqual(s.entries, before.entries)
    assert.equal(s.wants, false)
    assert.equal(await page.textContent('#mini-title'), before.current)
    assert.equal(before.current, newName, 'the new name is kept')
    await page.click('#mini-play')
    await waitPlaying()

    log('sheets and the player close with back; Home is the last stop')
    await page.click('#mini-open')
    await page.waitForSelector('#np.open')
    await page.click('#np-more')
    await page.waitForSelector('.sheet-wrap.open')
    await back()
    assert.equal(await page.locator('.sheet-wrap').count(), 0)
    assert.ok(await page.isVisible('#np.open'))
    await back()
    await page.waitForSelector('#np', { state: 'hidden' })
    await page.click('.tab[data-tab="library"]')
    await back()
    await view('home')
    await shot('14-home-after')

    console.log('\nAll phone UI checks passed.')
  } catch (err) {
    if (shots) await page.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => {})
    throw err
  } finally {
    await browser.close()
    server.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
