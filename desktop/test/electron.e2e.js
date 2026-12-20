// Drives the real app: imports MP3s, plays them, makes playlists, edits and
// deletes songs, then restarts the app and checks everything was kept.
//
//   node test/electron.e2e.js                 (runs `electron .`)
//   OTO_EXE=dist/win-unpacked/Oto.exe node test/electron.e2e.js   (packaged app)
//   SCREENSHOTS=some/folder ...               (also saves screenshots)
'use strict'
const { _electron: electron } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const fx = require('./fixtures.js')

const ROOT = path.join(__dirname, '..')
const shots = process.env.SCREENSHOTS
let step = 0
let currentPage = null
function log(msg) {
  console.log(`${String(++step).padStart(2)}. ${msg}`)
}

async function launch(userData) {
  const exe = process.env.OTO_EXE
  const args = exe ? [] : [ROOT]
  if (process.platform === 'linux') args.unshift('--no-sandbox')
  const app = await electron.launch({
    executablePath: exe ? path.resolve(exe) : require('electron'),
    args,
    // Linux without a UTF-8 locale drops non-ASCII file names (Windows paths are always Unicode).
    env: { ...process.env, ...(process.platform === 'linux' ? { LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } : {}), OTO_USER_DATA: userData },
    timeout: 60000,
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (err) => {
    console.error('PAGE ERROR:', err)
    process.exitCode = 1
  })
  page.on('console', (m) => m.type() === 'error' && console.error('console.error:', m.text()))
  await page.waitForSelector('body.ready')
  currentPage = page
  return { app, page }
}

const rowTitles = (page) => page.$$eval('#main .row[data-id] .t-title', (els) => els.map((e) => e.textContent))
const snap = async (page, name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`) })
const view = (page, name) => page.waitForSelector(`#main[data-view="${name}"]`)
async function go(page, hash) {
  await page.evaluate((h) => (location.hash = h), hash)
  await view(page, hash.split('/')[1])
}

async function waitPlaying(page, title) {
  await page.waitForFunction(
    (t) => {
      const o = window.__oto
      const cur = o.player.track()
      return cur && cur.title === t && !o.audio.paused && o.audio.currentTime > 0.3
    },
    title,
    { timeout: 20000 },
  )
}

async function menuClick(page, label) {
  const item = page.locator('.menu .menu-item', { hasText: label }).first()
  await item.waitFor()
  await item.click()
}

;(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'oto-e2e-'))
  const userData = path.join(work, 'user-data')
  const files = fx.writeLibrary(path.join(work, 'music'))
  if (shots) fs.mkdirSync(shots, { recursive: true })

  let { app, page } = await launch(userData)
  const win = await app.browserWindow(page)
  await win.evaluate((w) => w.setSize(1360, 860))

  log('starts with an empty library')
  await page.getByText('Your library is empty').waitFor()
  await snap(page, '01-empty')

  log('imports six MP3s with different kinds of tags')
  await page.setInputFiles('#file-input', files.map((f) => f.file))
  await page.waitForFunction(() => window.__oto.lib.tracks.size === 6 && !window.__oto.imp.running)
  await page.locator('.toast', { hasText: 'Added 6 songs' }).waitFor()
  const titles = await rowTitles(page)
  for (const f of files) assert.ok(titles.includes(f.expect.title), `missing ${f.expect.title} in ${titles}`)
  const kataomoi = await page.locator('#main .row', { hasText: 'Kataomoi' }).locator('.t-artist').textContent()
  assert.equal(kataomoi, 'Aimer')
  assert.equal(await page.locator('#main img.row-cover[src^="blob:"]').count(), 4, 'four songs have cover art')
  await snap(page, '02-songs')

  log('skips files that are already in the library')
  await page.setInputFiles('#file-input', files.map((f) => f.file))
  await page.locator('.toast', { hasText: '6 already in your library' }).waitFor()
  assert.equal(await page.evaluate(() => window.__oto.lib.tracks.size), 6)

  log('groups albums and orders tracks by track number')
  await page.locator('.side-link', { hasText: 'Albums' }).click()
  await view(page, 'albums')
  const albums = await page.$$eval('.card .card-title', (els) => els.map((e) => e.textContent).sort())
  assert.deepEqual(albums, ['Lemon', 'strobo', 'THE BOOK', 'アイドル'].sort())
  await page.locator('.card', { hasText: 'THE BOOK' }).click()
  await view(page, 'album')
  assert.deepEqual(await rowTitles(page), ['夜に駆ける', '群青'])
  assert.equal(await page.locator('#main .row[data-id] .num').first().textContent(), '2')

  log('plays an album and skips to the next song')
  await page.locator('#main .row[data-id]').first().dblclick()
  await waitPlaying(page, '夜に駆ける')
  assert.match(await page.title(), /夜に駆ける/)
  assert.equal(await page.locator('#np-title').textContent(), '夜に駆ける')
  await page.click('#next')
  await waitPlaying(page, '群青')
  await snap(page, '03-album-playing')

  log('pauses and resumes with the space bar')
  await page.locator('#main').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Space')
  await page.waitForFunction(() => window.__oto.audio.paused)
  await page.keyboard.press('Space')
  await page.waitForFunction(() => !window.__oto.audio.paused)

  log('seeks with the progress bar')
  const seek = await page.locator('#seek').boundingBox()
  await page.mouse.click(seek.x + seek.width * 0.6, seek.y + seek.height / 2)
  const t = await page.evaluate(() => window.__oto.audio.currentTime)
  assert.ok(t > 1.4, `seeked to ${t}`)

  log('likes the playing song')
  await page.click('#np-like')
  await page.locator('.side-link', { hasText: 'Liked Songs' }).click()
  await view(page, 'liked')
  assert.deepEqual(await rowTitles(page), ['群青'])

  log('creates a playlist and adds songs from the right-click menu')
  await page.locator('.side-empty button', { hasText: 'Create playlist' }).click()
  await page.fill('dialog input[name="name"]', 'Drive')
  await page.click('dialog button[type="submit"]')
  await page.getByText('This playlist is empty').waitFor()
  await go(page, '#/songs')
  await page.locator('#main .row', { hasText: 'Lemon' }).click({ button: 'right' })
  await menuClick(page, 'Add to playlist')
  await menuClick(page, 'Drive')
  await page.locator('#main .row', { hasText: '怪獣の花唄' }).click({ button: 'right' })
  await menuClick(page, 'Add to playlist')
  await menuClick(page, 'Drive')
  await page.locator('.side-pl', { hasText: 'Drive' }).click()
  await view(page, 'playlist')
  await page.waitForFunction(() => document.querySelectorAll('#main .row[data-id]').length === 2)
  assert.deepEqual(await rowTitles(page), ['Lemon', '怪獣の花唄'])
  await snap(page, '04-playlist')

  log('selects several songs with Ctrl+click and queues them')
  await go(page, '#/songs')
  await page.locator('#main .row', { hasText: 'Lemon' }).click()
  await page.locator('#main .row', { hasText: 'Kataomoi' }).click({ modifiers: ['Control'] })
  assert.equal(await page.locator('#main .row.selected').count(), 2)
  await page.locator('#main .row', { hasText: 'Kataomoi' }).click({ button: 'right' })
  await menuClick(page, 'Add to queue')
  await page.click('#queue-btn')
  await page.locator('#panel .q-section', { hasText: 'Next in queue' }).waitFor()
  assert.equal(await page.locator('#panel .q-section').first().locator('.q-row').count(), 2)
  await snap(page, '05-queue')

  log('search folds hiragana to katakana')
  await page.fill('#search', 'あいどる')
  await page.waitForFunction(() => location.hash.startsWith('#/search/'))
  await page.waitForFunction(() => document.querySelectorAll('#main .row[data-id]').length === 1)
  assert.deepEqual(await rowTitles(page), ['アイドル'])
  await page.fill('#search', 'yoasobi')
  await page.waitForFunction(() => document.querySelectorAll('#main .row[data-id]').length === 3)
  assert.equal(await page.locator('#main .card.round .card-title').first().textContent(), 'YOASOBI')
  await snap(page, '06-search')
  await page.click('#search-clear')

  log('edits song info')
  await go(page, '#/songs')
  await page.locator('#main .row', { hasText: 'Kataomoi' }).click({ button: 'right' })
  await menuClick(page, 'Edit info')
  await page.fill('dialog input[name="album"]', 'Walpurgis')
  await page.fill('dialog input[name="title"]', 'Kataomoi (片想い)')
  await page.click('dialog button[type="submit"]')
  await page.locator('#main .row', { hasText: 'Kataomoi (片想い)' }).waitFor()
  await page.locator('.side-link', { hasText: 'Albums' }).click()
  await view(page, 'albums')
  await page.locator('.card', { hasText: 'Walpurgis' }).waitFor()

  log('renames songs from the menu and with F2')
  await go(page, '#/songs')
  const cur = await page.evaluate(() => window.__oto.player.track())
  await page.locator(`#main .row[data-id="${cur.id}"]`).click({ button: 'right' })
  await page.locator('.menu .menu-item', { hasText: 'Rename' }).hover()
  await snap(page, '06b-rename-menu')
  await menuClick(page, 'Rename')
  await page.locator('dialog input[name="title"]').waitFor()
  assert.equal(await page.inputValue('dialog input[name="title"]'), cur.title)
  assert.ok(await page.evaluate(() => { const i = document.querySelector('dialog input[name="title"]'); return i.selectionStart === 0 && i.selectionEnd === i.value.length }), 'name is selected')
  await page.fill('dialog input[name="title"]', `${cur.title} (live)`)
  await page.click('dialog button[type="submit"]')
  await page.waitForFunction((t) => document.querySelector('#np-title').textContent === t, `${cur.title} (live)`)
  await page.locator(`#main .row[data-id="${cur.id}"] .t-title`, { hasText: `${cur.title} (live)` }).waitFor()
  const other = await page.evaluate((id) => window.__oto.route().list.map((x) => window.__oto.lib.tracks.get(x)).find((t) => t.id !== id), cur.id)
  await page.locator(`#main .row[data-id="${other.id}"] .t-title`).click()
  await page.keyboard.press('F2')
  assert.equal(await page.inputValue('dialog input[name="title"]'), other.title)
  await page.fill('dialog input[name="title"]', '   ')
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('dialog[open]').count(), 1, 'an empty name is refused')
  await page.fill('dialog input[name="title"]', `${other.title} (F2)`)
  await snap(page, '06c-rename-dialog')
  await page.keyboard.press('Enter')
  await page.locator(`#main .row[data-id="${other.id}"] .t-title`, { hasText: `${other.title} (F2)` }).waitFor()
  const renamed = [`${cur.title} (live)`, `${other.title} (F2)`]

  log('deletes a song from the library and its playlists')
  await go(page, '#/songs')
  await page.locator('#main .row', { hasText: 'Lemon' }).click({ button: 'right' })
  await menuClick(page, 'Delete from Oto')
  await page.click('dialog button[type="submit"]')
  await page.waitForFunction(() => window.__oto.lib.tracks.size === 5)
  await page.locator('.side-pl', { hasText: 'Drive' }).click()
  await view(page, 'playlist')
  await page.waitForFunction(() => document.querySelectorAll('#main .row[data-id]').length === 1)

  log('evens out volume: quiet and loud parts get closer, and it can be tuned')
  await page.setInputFiles('#file-input', [path.join(__dirname, 'loud-and-quiet.mp3')])
  await page.waitForFunction(() => window.__oto.lib.tracks.size === 6 && !window.__oto.imp.running)
  await page.click('#settings-btn')
  await view(page, 'settings')
  assert.equal(await page.getAttribute('[data-lev-toggle]', 'aria-checked'), 'false')
  assert.equal(await page.textContent('#lev-now'), 'Off. Turn it on to hear the difference.')
  await page.click('[data-lev-toggle]')
  await page.waitForFunction(() => window.__oto.leveler.graph && window.__oto.leveler.applied?.on)
  assert.equal(await page.evaluate(() => window.__oto.audio.volume), 1, 'the volume now comes after the leveler')
  assert.equal(await page.getAttribute('#leveler-btn', 'aria-pressed'), 'true')
  const tone = await page.evaluate(() => [...window.__oto.lib.tracks.values()].find((t) => t.title === 'Loud and quiet')?.id)
  assert.ok(tone, 'the test tone was imported')
  await go(page, '#/songs')
  await page.locator(`#main .row[data-id="${tone}"] .t-title`).dblclick()
  await waitPlaying(page, 'Loud and quiet')
  // The tone is 3 s at −8.5 dB, then 3 s at −32.6 dB (24 dB quieter), twice.
  // Right after a song change the readings can still be the old song's for a moment,
  // so each reading also waits until the part it's meant to read is actually heard.
  const reading = (from, to, atLeast = -100) =>
    page
      .waitForFunction(([a, b, min]) => {
        const o = window.__oto
        const t = o.audio.currentTime
        const st = o.leveler.stats
        return t > a && t < b && st && st.inLevel > min ? { ...st } : null
      }, [from, to, atLeast], { polling: 50, timeout: 20000 })
      .then((h) => h.jsonValue())
  const loud = await reading(1.8, 2.8, -20)
  const quiet = await reading(4.8, 5.8)
  const inGap = loud.inLevel - quiet.inLevel
  const outGap = loud.outLevel - quiet.outLevel
  console.log(`    before: ${inGap.toFixed(1)} dB apart, after: ${outGap.toFixed(1)} dB apart (turned down ${loud.reduction.toFixed(1)} dB when loud)`)
  assert.ok(inGap > 20, `the tone's sections are ${inGap.toFixed(1)} dB apart`)
  assert.ok(outGap < inGap - 5, 'loud and quiet parts are closer together')
  assert.ok(outGap > 6, 'but you can still tell them apart')
  assert.ok(loud.reduction > 4 && quiet.reduction < 1)
  // Quiet parts get the Medium boost of 5 dB (plus the song's own turn down, once it's measured).
  assert.ok(Math.abs(quiet.outLevel - quiet.inLevel - 5 - quiet.song) < 1, `quiet part: ${(quiet.outLevel - quiet.inLevel).toFixed(1)} dB, song ${quiet.song.toFixed(1)} dB`)

  await page.click('#settings-btn')
  await view(page, 'settings')
  await page.waitForFunction(() => /turned (up|down) by/.test(document.querySelector('#lev-now').textContent))
  await page.click('[data-lev-strength="strong"]')
  await page.waitForFunction(() => window.__oto.leveler.applied?.threshold === -28 && window.__oto.leveler.applied?.boost === 8)
  assert.match(await page.textContent('[data-hint="strength"]'), /much closer together/)
  await page.click('#lev-advanced summary')
  await page.focus('[data-lev-field="ratio"]')
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => window.__oto.leveler.applied?.ratio === 3.3)
  assert.equal(await page.textContent('[data-out="ratio"]'), '3.3 : 1')
  assert.equal(await page.locator('[data-lev-strength].on').count(), 0, 'a custom ratio is no preset')
  assert.match(await page.textContent('[data-hint="strength"]'), /your own settings/)
  await snap(page, '06d-even-out-volume')
  await page.click('[data-lev-reset]')
  await page.waitForFunction(() => window.__oto.leveler.applied?.ratio === 2.2 && window.__oto.leveler.applied?.on)
  assert.equal(await page.getAttribute('[data-lev-strength="medium"]', 'aria-checked'), 'true')
  assert.equal(await page.getAttribute('[data-lev-response="balanced"]', 'aria-checked'), 'true')

  await page.click('#leveler-btn')
  await page.waitForFunction(() => window.__oto.leveler.applied?.on === false)
  assert.equal(await page.getAttribute('[data-lev-toggle]', 'aria-checked'), 'false')
  await page.click('#leveler-btn')
  await page.waitForFunction(() => window.__oto.leveler.applied?.on === true)
  await page.evaluate(() => window.__oto.player.setVolume(0.5))
  await page.waitForFunction(() => Math.abs(window.__oto.leveler.graph.gain.gain.value - 0.25) < 0.01)
  assert.equal(await page.evaluate(() => window.__oto.audio.volume), 1)

  log('evens out volume between songs: each song is measured, and a quiet song comes closer to a loud one')
  await page.setInputFiles('#file-input', [path.join(__dirname, 'quiet-song.mp3')])
  await page.waitForFunction(() => window.__oto.lib.tracks.size === 7 && !window.__oto.imp.running)
  const lufs = await page
    .waitForFunction(() => {
      const t = [...window.__oto.lib.tracks.values()]
      return t.every((x) => x.lufs !== undefined) && Object.fromEntries(t.map((x) => [x.title, x.lufs]))
    }, null, { timeout: 30000 })
    .then((h) => h.jsonValue())
  console.log(`    measured: Loud and quiet ${lufs['Loud and quiet']} LUFS, Quiet song ${lufs['Quiet song']} LUFS`)
  assert.ok(Math.abs(lufs['Loud and quiet'] + 6.55) < 0.3, 'same as ffmpeg’s EBU R128 meter (−6.6)')
  assert.ok(Math.abs(lufs['Quiet song'] + 28.13) < 0.3, 'same as ffmpeg’s EBU R128 meter (−28.1)')
  for (const [title, v] of Object.entries(lufs)) if (!/Loud and quiet|Quiet song/.test(title)) assert.equal(v, null, `${title} is silent`)
  assert.equal(await page.getAttribute('[data-lev-between="closer"]', 'aria-checked'), 'true', 'Closer is the default')
  // Play each song through and compare: before (what goes in) and after (what comes out).
  const steady = async (title, from, to, atLeast) => {
    const id = await page.evaluate((t) => [...window.__oto.lib.tracks.values()].find((x) => x.title === t).id, title)
    await go(page, '#/songs')
    await page.locator(`#main .row[data-id="${id}"] .t-title`).dblclick()
    await waitPlaying(page, title)
    return reading(from, to, atLeast)
  }
  const loudSong = await steady('Loud and quiet', 1.8, 2.8, -20)
  const quietSong = await steady('Quiet song', 3, 6, -40)
  const before = loudSong.inLevel - quietSong.inLevel
  const after = loudSong.outLevel - quietSong.outLevel
  console.log(`    loud song vs quiet song: ${before.toFixed(1)} dB apart before, ${after.toFixed(1)} dB after (quiet song turned up ${quietSong.song.toFixed(1)} dB, loud one ${loudSong.song.toFixed(1)} dB)`)
  assert.ok(Math.abs(quietSong.song - 8.57) < 0.3 && Math.abs(loudSong.song + 2.22) < 0.3)
  assert.ok(after < before - 10, 'the quiet song is much closer to the loud one')
  assert.ok(after > 2, 'but still a little quieter')
  await go(page, '#/settings')
  await page.waitForFunction(() => document.querySelector('#lev-songs').textContent === 'This song: turned up by 8.6 dB.')
  await page.click('[data-lev-between="same"]')
  await page.waitForFunction(() => Math.abs(window.__oto.leveler.stats?.song - 10) < 0.2, null, { timeout: 5000 })
  assert.equal(await page.textContent('#lev-songs'), 'This song: turned up by 10.0 dB.', 'turned up at most 10 dB')
  assert.match(await page.textContent('[data-hint="between"]'), /same volume/)
  await snap(page, '06e-between-songs')
  await page.click('[data-lev-between="off"]')
  await page.waitForFunction(() => Math.abs(window.__oto.leveler.stats?.song) < 0.2, null, { timeout: 5000 })
  assert.equal(await page.isHidden('#lev-songs'), true)
  await page.click('[data-lev-between="closer"]')
  await page.waitForFunction(() => window.__oto.leveler.applied?.match === 0.5)

  log('keeps the library, likes, playlists and last song after a restart')
  const playing = await page.evaluate(() => window.__oto.player.track().title)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await app.close()
  ;({ app, page } = await launch(userData))
  await page.waitForFunction(() => window.__oto.lib.tracks.size === 7)
  assert.equal(await page.locator('.side-link', { hasText: 'Liked Songs' }).locator('.side-count').textContent(), '1')
  assert.equal(await page.locator('.side-pl', { hasText: 'Drive' }).count(), 1)
  await page.waitForFunction((t) => document.querySelector('#np-title').textContent === t, playing)
  const kept = await page.evaluate(() => [...window.__oto.lib.tracks.values()].map((t) => t.title))
  for (const t of renamed) if (!/Lemon/.test(t)) assert.ok(kept.includes(t), `kept the name ${t}`)
  assert.equal(await page.evaluate(() => window.__oto.audio.paused), true, 'restored paused')
  assert.equal(await page.evaluate(() => window.__oto.leveler.settings.on), true, 'Even out volume is still on')
  assert.equal(await page.evaluate(() => [...window.__oto.lib.tracks.values()].find((t) => t.title === 'Quiet song').lufs), lufs['Quiet song'], 'songs aren’t measured again')
  await page.click('#play')
  await waitPlaying(page, playing)
  await page.waitForFunction(() => window.__oto.leveler.stats?.frames > 0, null, { timeout: 10000 })
  await snap(page, '07-after-restart')

  log('window is narrow-friendly')
  const win2 = await app.browserWindow(page)
  await win2.evaluate((w) => w.setSize(820, 600))
  await page.waitForTimeout(300)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(overflow <= 0, `horizontal overflow ${overflow}px`)
  await snap(page, '08-narrow')

  await app.close()
  fs.rmSync(work, { recursive: true, force: true })
  console.log(process.exitCode ? 'FAILED (page errors above)' : 'All checks passed')
})().catch(async (err) => {
  console.error(err)
  if (shots && currentPage) await currentPage.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => {})
  process.exit(1)
})
