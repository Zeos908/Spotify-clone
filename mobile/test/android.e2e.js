// Runs the real app on an Android emulator (or a phone plugged in over adb):
// installs the APK, adds songs, plays them, then checks that the music keeps
// going in the background with the media notification, that headset/Bluetooth
// buttons work, that Even out volume really evens out a test tone and a quiet song, and that the
// library, the playing song and the settings survive a restart.
//
//   APK=android/app/build/outputs/apk/debug/app-debug.apk SCREENSHOTS=shots node test/android.e2e.js
//
// Needs a debug build (so the WebView can be inspected) and adb on the PATH with
// one device connected.
'use strict'
const { _android: android } = require('playwright-core')
const assert = require('node:assert/strict')
const { spawn, execSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const fx = require('../../desktop/test/fixtures.js')

const PKG = 'com.oto.player'
const APK = path.resolve(process.env.APK || path.join(__dirname, '..', 'android/app/build/outputs/apk/debug/app-debug.apk'))
const shots = process.env.SCREENSHOTS
const TEST_DIR = `/data/user/0/${PKG}/cache/test` // the app may import from its own cache folder
let step = 0
let device
let page
const log = (msg) => console.log(`${String(++step).padStart(2)}. ${msg}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const sh = async (cmd) => (await device.shell(cmd)).toString()

const ADB = process.env.ANDROID_HOME ? path.join(process.env.ANDROID_HOME, 'platform-tools', 'adb') : 'adb'

/** Streams the device log to SCREENSHOTS/logcat.txt, so it survives the device going away. */
function startLogcat() {
  if (!shots) return null
  fs.mkdirSync(shots, { recursive: true })
  const out = fs.openSync(path.join(shots, 'logcat.txt'), 'w')
  const p = spawn(ADB, ['-s', device.serial(), 'logcat', '-v', 'threadtime'], { stdio: ['ignore', out, out] })
  p.on('error', (err) => console.error('logcat:', err.message))
  return p
}

/** What the host saw, for when the emulator itself goes away mid-test. */
function hostDiagnostics() {
  const cmds = ['pgrep -a qemu-system || echo "the emulator process is gone"', 'free -m', 'sudo -n dmesg -T 2>/dev/null | tail -n 40', 'ls -la /tmp/android-runner 2>/dev/null || true']
  for (const cmd of cmds) {
    try {
      console.error(`$ ${cmd}\n${execSync(cmd, { encoding: 'utf8', timeout: 15000 })}`)
    } catch (err) {
      console.error(`$ ${cmd}: ${err.message}`)
    }
  }
}

async function shot(name) {
  if (!shots) return
  fs.mkdirSync(shots, { recursive: true })
  await sleep(600)
  await device.screenshot({ path: path.join(shots, `${name}.png`) })
}

/** Our media session as the system sees it. */
async function session() {
  const out = await sh('dumpsys media_session')
  const at = out.indexOf(`package=${PKG}`)
  let ours = at < 0 ? '' : out.slice(at)
  const end = ours.indexOf('ownerPid=')
  if (end > 0) ours = ours.slice(0, end)
  const state = /state=PlaybackState \{state=(?:[A-Z_]+\()?(\d+)/.exec(ours)
  const position = /position=(\d+)/.exec(ours)
  const meta = /description=([^\n]*)/.exec(ours)
  return { raw: ours, state: state ? Number(state[1]) : -1, position: position ? Number(position[1]) : -1, description: meta ? meta[1].trim() : '' }
}
const PLAYING = 3
const PAUSED = 2

async function until(what, fn, timeout = 30000) {
  const end = Date.now() + timeout
  let last
  while (Date.now() < end) {
    last = await fn()
    if (last) return last
    await sleep(500)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

async function openApp() {
  await sh(`am start -W -n ${PKG}/.MainActivity`)
  const webView = await device.webView({ pkg: PKG }, { timeout: 60000 })
  page = await webView.page()
  page.setDefaultTimeout(30000)
  page.on('pageerror', (err) => {
    console.error('PAGE ERROR:', err)
    process.exitCode = 1
  })
  page.on('console', (m) => m.type() === 'error' && console.error('console.error:', m.text()))
  await page.waitForSelector('body.ready')
}

const playerState = () =>
  page.evaluate(() => {
    const o = window.__oto
    return { current: o.player.track ? o.player.track.title : null, playing: o.player.playing, wants: o.player.wants, count: o.player.entries.length }
  })

async function main() {
  const devices = await android.devices()
  assert.ok(devices.length, 'No Android device found (is the emulator running?)')
  device = devices[0]
  device.setDefaultTimeout(60000)
  await sh('logcat -c').catch(() => {})
  const logcat = startLogcat()
  console.log(`Device: ${device.model()} (${device.serial()}), Android ${(await sh('getprop ro.build.version.release')).trim()}, WebView ${(await sh('dumpsys webviewupdate | grep "Current WebView package"')).trim()}`)

  try {
    log('install the app fresh')
    await sh(`pm uninstall ${PKG}`).catch(() => {})
    await device.installApk(fs.readFileSync(APK))
    assert.match(await sh(`pm list packages ${PKG}`), new RegExp(PKG))

    log('open it: empty library')
    await openApp()
    await page.getByRole('heading', { name: 'Add your music' }).waitFor()
    await shot('01-empty')

    log('add six songs (copied into the app, tags read, covers saved for the lock screen)')
    const files = fx.library({ extra: 120 })
    await sh('mkdir -p /data/local/tmp/oto')
    await sh(`run-as ${PKG} mkdir -p ${TEST_DIR}`)
    const picked = []
    for (const [i, f] of files.entries()) {
      // ASCII names on the device; the app is told the real name (as the file picker would).
      await device.push(f.bytes, `/data/local/tmp/oto/f${i}.mp3`, 0o644)
      await sh(`run-as ${PKG} cp /data/local/tmp/oto/f${i}.mp3 ${TEST_DIR}/f${i}.mp3`)
      picked.push({ uri: `file://${TEST_DIR}/f${i}.mp3`, name: f.name, rel: f.name, size: f.bytes.length })
    }
    await page.evaluate((list) => window.__oto.addFiles(list), picked)
    await page.waitForFunction(() => window.__oto.lib.tracks.size === 6 && !window.__oto.imp.running, null, { timeout: 120000 })
    const tracks = await page.evaluate(() => [...window.__oto.lib.tracks.values()])
    for (const f of files) {
      const t = tracks.find((x) => x.title === f.expect.title)
      assert.ok(t, `missing ${f.expect.title}`)
      assert.equal(t.artist, f.expect.artist)
      assert.equal(t.album, f.expect.album)
      assert.equal(!!t.coverId, f.expect.cover, `cover of ${t.title}`)
      assert.equal(!!t.art, f.expect.cover, `lock-screen art of ${t.title}`)
      assert.match(t.path, /\/files\/music\/[\w-]+\.mp3$/)
      assert.ok(Math.abs(t.duration - (f.bytes.length / 417) * (1152 / 44100)) < 2, `duration of ${t.title}: ${t.duration}`)
    }
    const music = (await sh(`run-as ${PKG} ls files/music`)).trim().split(/\s+/).filter(Boolean)
    assert.equal(music.length, 6, `files/music: ${music}`)
    const covers = (await sh(`run-as ${PKG} ls files/covers`)).trim().split(/\s+/).filter(Boolean)
    assert.equal(covers.length, 4, `files/covers: ${covers}`)
    await page.waitForTimeout(1000)
    await shot('02-home')

    log('play from All songs')
    await page.click('.tab[data-tab="library"]')
    await page.click('.lrow[href="#/songs"]')
    await page.waitForSelector('#main[data-view="songs"]')
    const order = await page.$$eval('#main .rows .row .row-title', (els) => els.map((e) => e.textContent))
    await page.locator('#main .row').first().click()
    await page.waitForFunction((t) => window.__oto.player.playing && window.__oto.player.track.title === t, order[0])
    let s = await until('the system to see it playing', async () => {
      const x = await session()
      return x.state === PLAYING && x.description.startsWith(order[0]) && x
    })
    console.log(`    media session: ${s.description}`)

    log('full-screen player')
    await page.click('#mini-open')
    await page.waitForSelector('#np.open')
    await page.waitForTimeout(1500)
    await shot('03-now-playing')
    assert.equal(await page.textContent('#np-title'), order[0])

    log('next and previous go through the native player')
    await page.click('#np-next')
    await until('next song', async () => (await session()).description.startsWith(order[1]))
    await page.waitForFunction((t) => window.__oto.player.track.title === t, order[1])
    await page.click('#np-prev')
    await until('previous song', async () => (await session()).description.startsWith(order[0]))
    await page.click('#np-close')

    log('home button: music keeps playing in the background with a notification')
    await sh('input keyevent KEYCODE_HOME')
    await sleep(6000)
    assert.equal((await session()).state, PLAYING, 'still playing in the background')
    const services = await sh(`dumpsys activity services ${PKG}`)
    assert.match(services, /isForeground=true/, 'playback service is a foreground service')
    const notes = await sh('dumpsys notification --noredact')
    assert.ok(notes.includes(`pkg=${PKG}`), 'media notification is showing')
    await sh('cmd statusbar expand-notifications')
    await shot('04-notification')
    await sh('cmd statusbar collapse')

    log('headset / Bluetooth buttons work while the app is in the background')
    await sh('input keyevent KEYCODE_MEDIA_NEXT')
    await until('media key next', async () => (await session()).description.startsWith(order[1]))
    await sh('input keyevent KEYCODE_MEDIA_PAUSE')
    await until('media key pause', async () => (await session()).state === PAUSED)
    await sh('input keyevent KEYCODE_MEDIA_PLAY')
    await until('media key play', async () => (await session()).state === PLAYING)

    log('lock screen shows the player')
    await sh('input keyevent KEYCODE_SLEEP')
    await sleep(1500)
    await sh('input keyevent KEYCODE_WAKEUP')
    await shot('05-lock-screen')
    assert.equal((await session()).state, PLAYING, 'still playing with the screen locked')
    await sh('wm dismiss-keyguard').catch(() => {})
    await sh('input keyevent 82').catch(() => {})

    log('back in the app, the UI shows what the background player did')
    await sh(`am start -W -n ${PKG}/.MainActivity`)
    await page.waitForFunction((t) => window.__oto.player.track?.title === t && window.__oto.player.playing, order[1])
    assert.equal(await page.textContent('#mini-title'), order[1])
    assert.ok((await page.evaluate(() => window.__oto.curPos())) > 1, 'the song moved on while the app was away')
    await shot('06-back-in-app')

    log('back button from Home sends the app to the background without stopping music')
    await page.click('.tab[data-tab="home"]')
    await page.waitForSelector('#main[data-view="home"]')
    await sh('input keyevent KEYCODE_BACK')
    await until('app in background', async () => !(await sh('dumpsys activity activities | grep -E "mResumedActivity|topResumedActivity"')).includes(PKG))
    assert.equal((await session()).state, PLAYING)
    await sh(`am start -W -n ${PKG}/.MainActivity`)

    log('queue a song with "Play next" and skip to it')
    await page.click('.tab[data-tab="library"]')
    await page.click('.lrow[href="#/songs"]')
    await page.locator('#main .row').nth(4).locator('.row-more').click()
    await page.locator('.sheet-wrap.open .sheet-item', { hasText: 'Play next' }).click()
    await page.waitForFunction(() => window.__oto.player.entries.some((e) => e.q))
    await page.click('#mini-open')
    await page.click('#np-next')
    await until('queued song', async () => (await session()).description.startsWith(order[4]))
    await page.click('#np-close')

    log('delete a song: its file is removed too')
    await page.locator('#main .row', { hasText: order[5] }).locator('.row-more').click()
    await page.locator('.sheet-wrap.open .sheet-item', { hasText: 'Delete from Oto' }).click()
    await page.click('.dialog button[type="submit"]')
    await page.waitForFunction(() => window.__oto.lib.tracks.size === 5)
    await until('file deleted', async () => (await sh(`run-as ${PKG} ls files/music`)).trim().split(/\s+/).filter(Boolean).length === 5)

    log('even out volume: the native player brings quiet and loud parts closer together')
    const tone = fs.readFileSync(path.join(__dirname, '..', '..', 'desktop', 'test', 'loud-and-quiet.mp3'))
    await device.push(tone, '/data/local/tmp/oto/tone.mp3', 0o644)
    await sh(`run-as ${PKG} cp /data/local/tmp/oto/tone.mp3 ${TEST_DIR}/tone.mp3`)
    await page.evaluate((f) => window.__oto.addFiles([f]), { uri: `file://${TEST_DIR}/tone.mp3`, name: 'loud-and-quiet.mp3', rel: 'loud-and-quiet.mp3', size: tone.length })
    await page.waitForFunction(() => window.__oto.lib.tracks.size === 6 && !window.__oto.imp.running, null, { timeout: 60000 })
    assert.equal((await page.evaluate(() => window.__oto.engine.getLeveler())).settings.on, false, 'off until you turn it on')
    await page.click('.tab[data-tab="home"]')
    await page.waitForSelector('#main[data-view="home"]')
    await page.click('[data-act="settings"]')
    await page.locator('.sheet-wrap.open .sheet-item', { hasText: 'Even out volume' }).click()
    await page.waitForSelector('.sheet-wrap.open #leveler')
    await page.click('[data-lev-toggle]')
    await page.waitForFunction(() => window.__oto.engine.getLeveler().then((r) => r.settings.on && r.settings.ratio === 2.2 && r.settings.match === 0.5))
    // Turning it on measures each song's loudness natively, in the background ("Between songs").
    const lufsOf = (title) => page.evaluate((t) => [...window.__oto.lib.tracks.values()].find((x) => x.title.startsWith(t))?.lufs, title)
    await page.waitForFunction(() => [...window.__oto.lib.tracks.values()].every((t) => t.lufs !== undefined), null, { timeout: 60000 })
    const toneLufs = await lufsOf('Loud and quiet')
    console.log(`    the tone measures ${toneLufs} LUFS (ffmpeg: -6.6)`)
    assert.ok(Math.abs(toneLufs + 6.55) < 0.3, 'the phone measures the tone like ffmpeg does')
    await page.evaluate(() => window.__oto.back())
    const V = process.env.VARIANT || ''
    console.log(`    probe variant ${V}`)
    if (V === 'd') await sleep(3000)
    await page.click('.tab[data-tab="library"]')
    if (V === 'c') await page.$eval('.lrow[href="#/songs"]', (a) => a.click())
    else await page.click('.lrow[href="#/songs"]')
    console.log('    probe: songs opened')
    await page.waitForSelector('#main[data-view="songs"]')
    await page.locator('#main .row', { hasText: 'Loud and quiet' }).click()
    await until('the tone to play', async () => {
      const x = await session()
      return x.state === PLAYING && x.description.startsWith('Loud and quiet')
    })
    // The tone is 3 s at −8.5 dB, then 3 s at −32.6 dB (24 dB quieter), twice. The
    // player works a little ahead of what you hear, so read well inside each part.
    const reading = async (from, to, atLeast = -100, title = 'Loud and quiet', period = 6) => {
      for (const end = Date.now() + 30000; Date.now() < end; await sleep(100)) {
        const r = await page.evaluate(
          async ([a, b, min, title, period]) => {
            const o = window.__oto
            const q = await o.engine.getQueue()
            const e = o.player.entries.find((x) => x.key === q.key)
            if (!e || !o.lib.tracks.get(e.id)?.title.startsWith(title) || !q.playing) return null
            const { stats } = await o.engine.getLeveler()
            const t = q.position % period
            return t > a && t < b && stats.age >= 0 && stats.age < 1000 && stats.inLevel > min ? { ...stats, position: q.position } : null
          },
          [from, to, atLeast, title, period],
        )
        if (r) return r
      }
      throw new Error(`no reading of ${title} between ${from} and ${to} s`)
    }
    const loud = await reading(1.0, 2.0, -20)
    const quiet = await reading(4.3, 5.0)
    const inGap = loud.inLevel - quiet.inLevel
    const outGap = loud.outLevel - quiet.outLevel
    console.log(`    before: ${inGap.toFixed(1)} dB apart, after: ${outGap.toFixed(1)} dB apart (turned down ${loud.reduction.toFixed(1)} dB when loud, at ${loud.position.toFixed(1)} s and ${quiet.position.toFixed(1)} s)`)
    assert.ok(inGap > 20, `the tone's sections are ${inGap.toFixed(1)} dB apart`)
    assert.ok(outGap < inGap - 5, 'loud and quiet parts are closer together')
    assert.ok(outGap > 6, 'but you can still tell them apart')
    assert.ok(loud.reduction > 4 && quiet.reduction < 1, `reduction ${loud.reduction} when loud, ${quiet.reduction} when quiet`)
    // Between songs is on too (Closer): the tone is a loud song, so all of it is turned down 2.2 dB first.
    assert.ok(Math.abs(loud.song + 2.22) < 0.5 && Math.abs(quiet.song + 2.22) < 0.5, `the loud song is turned down (${loud.song}, ${quiet.song})`)
    assert.ok(Math.abs(quiet.outLevel - quiet.inLevel - quiet.song - 5) < 1.5, 'quiet parts get the Medium boost of 5 dB')
    await page.click('.tab[data-tab="home"]')
    await page.waitForSelector('#main[data-view="home"]')
    await page.click('[data-act="settings"]')
    await page.locator('.sheet-wrap.open .sheet-item', { hasText: 'Even out volume' }).click()
    await page.waitForFunction(() => /turned (up|down) by/.test(document.querySelector('#lev-now')?.textContent))
    await shot('07-even-out-volume')
    await page.evaluate(() => window.__oto.back())

    log('even out volume between songs: the next song, a quiet one, is turned up from its first sound')
    const quietSong = fs.readFileSync(path.join(__dirname, '..', '..', 'desktop', 'test', 'quiet-song.mp3'))
    await device.push(quietSong, '/data/local/tmp/oto/quiet.mp3', 0o644)
    await sh(`run-as ${PKG} cp /data/local/tmp/oto/quiet.mp3 ${TEST_DIR}/quiet.mp3`)
    await page.evaluate((f) => window.__oto.addFiles([f]), { uri: `file://${TEST_DIR}/quiet.mp3`, name: 'quiet-song.mp3', rel: 'quiet-song.mp3', size: quietSong.length })
    await page.waitForFunction(() => window.__oto.lib.tracks.size === 7 && !window.__oto.imp.running, null, { timeout: 60000 })
    await page.waitForFunction(() => [...window.__oto.lib.tracks.values()].every((t) => t.lufs !== undefined), null, { timeout: 60000 })
    const quietLufs = await lufsOf('Quiet song')
    console.log(`    the quiet song measures ${quietLufs} LUFS (ffmpeg: -28.1)`)
    assert.ok(Math.abs(quietLufs + 28.13) < 0.3, 'the phone measures the quiet song like ffmpeg does')
    await page.click('.tab[data-tab="library"]')
    await page.click('.lrow[href="#/songs"]')
    await page.waitForSelector('#main[data-view="songs"]')
    await page.locator('#main .row', { hasText: 'Quiet song' }).click()
    await until('the quiet song to play', async () => {
      const x = await session()
      return x.state === PLAYING && x.description.startsWith('Quiet song')
    })
    const soft = await reading(3, 8, -40, 'Quiet song', 1e9)
    const gapBefore = loud.inLevel - soft.inLevel
    const gapAfter = loud.outLevel - soft.outLevel
    console.log(`    ${gapBefore.toFixed(1)} dB apart before, ${gapAfter.toFixed(1)} dB after (quiet song turned up ${soft.song.toFixed(1)} dB, loud one ${loud.song.toFixed(1)} dB)`)
    assert.ok(Math.abs(soft.song - 8.57) < 0.5, `the quiet song is turned up about 8.6 dB (${soft.song})`)
    assert.ok(gapAfter < gapBefore - 10, 'the quiet song is a lot closer to the loud one')
    assert.ok(gapAfter > 2, 'but it is still a bit quieter')
    await page.evaluate(() => window.__oto.engine.seek(1)) // the song is 20 s: leave time for the checks below
    await page.click('.tab[data-tab="home"]')
    await page.waitForSelector('#main[data-view="home"]')
    await page.click('[data-act="settings"]')
    await page.locator('.sheet-wrap.open .sheet-item', { hasText: 'Even out volume' }).click()
    await page.waitForFunction(() => document.querySelector('#lev-songs')?.textContent === 'This song: turned up by 8.6 dB.')
    await page.click('[data-lev-between="same"]')
    await until('Same level turns it up 10 dB', () => page.evaluate(() => window.__oto.engine.getLeveler().then((r) => r.settings.match === 1 && Math.abs(r.stats.song - 10) < 0.5)))
    await shot('07b-between-songs')
    await page.click('[data-lev-between="closer"]')
    await until('back to Closer', () => page.evaluate(() => window.__oto.engine.getLeveler().then((r) => r.settings.match === 0.5 && Math.abs(r.stats.song - 8.57) < 0.5)))
    await page.evaluate(() => window.__oto.back())

    log('pause, force-stop and reopen: library and the paused song come back')
    await page.click('#mini-play')
    await until('paused', async () => (await session()).state === PAUSED)
    const was = await playerState()
    await page.waitForTimeout(800)
    await sh(`am force-stop ${PKG}`)
    await sleep(1000)
    await openApp()
    assert.equal(await page.evaluate(() => window.__oto.lib.tracks.size), 7)
    assert.equal((await page.evaluate(() => window.__oto.engine.getLeveler())).settings.on, true, 'Even out volume is still on')
    assert.ok(Math.abs((await lufsOf('Quiet song')) + 28.13) < 0.3, 'measured loudness is kept')
    await page.waitForFunction(() => window.__oto.player.track)
    const now = await playerState()
    assert.equal(now.current, was.current)
    assert.equal(now.count, was.count)
    assert.equal(now.wants, false)
    await page.click('#mini-play')
    await until('playing after restart', async () => (await session()).state === PLAYING)
    // The quiet song's loudness comes back with the library, so it's turned up again straight away.
    await until('the leveler working after restart', () => page.evaluate(() => window.__oto.engine.getLeveler().then((r) => r.stats.frames > 0 && r.stats.age >= 0 && Math.abs(r.stats.song - 8.57) < 0.5)))
    await page.waitForTimeout(1000)
    await shot('08-after-restart')
    await page.click('#mini-play')

    console.log('\nAll Android checks passed.')
  } catch (err) {
    if (shots) await device.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => {})
    console.error('media_session:', (await session().catch(() => ({}))).raw)
    hostDiagnostics()
    throw err
  } finally {
    logcat?.kill()
    await device.close().catch(() => {})
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
