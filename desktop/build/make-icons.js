// Draws the app icon and the taskbar button icons, and packs icon.ico.
// Run with: CHROMIUM=/path/to/chrome node build/make-icons.js
// The results are committed, so this only needs to run when the artwork changes.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright-core')

const ROOT = path.join(__dirname, '..')

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect x="2" y="2" width="60" height="60" rx="15" fill="#1ed760"/>
  <rect x="17" y="24" width="7" height="16" rx="3.5" fill="#121212"/>
  <rect x="28.5" y="14" width="7" height="36" rx="3.5" fill="#121212"/>
  <rect x="40" y="20" width="7" height="24" rx="3.5" fill="#121212"/>
</svg>`

// Filled glyphs for the taskbar thumbnail buttons.
const GLYPHS = {
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/>',
  pause: '<rect x="5" y="4" width="5" height="16" rx="1.2"/><rect x="14" y="4" width="5" height="16" rx="1.2"/>',
  prev: '<rect x="4" y="4" width="3" height="16" rx="1"/><path d="M20 5.2v13.6a1 1 0 0 1-1.55.83L8.6 12.83a1 1 0 0 1 0-1.66l9.85-6.8A1 1 0 0 1 20 5.2z"/>',
  next: '<rect x="17" y="4" width="3" height="16" rx="1"/><path d="M4 5.2v13.6a1 1 0 0 0 1.55.83l9.85-6.8a1 1 0 0 0 0-1.66L5.55 4.37A1 1 0 0 0 4 5.2z"/>',
}
const glyphSvg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#ffffff">${inner}</svg>`

/** Render an SVG at a size; returns { png: Buffer, rgba: Uint8Array }. */
async function render(page, svg, size) {
  const result = await page.evaluate(
    async ({ svg, size }) => {
      const img = new Image()
      img.src = 'data:image/svg+xml;base64,' + btoa(svg)
      await img.decode()
      const c = document.createElement('canvas')
      c.width = c.height = size
      const cx = c.getContext('2d')
      cx.imageSmoothingQuality = 'high'
      cx.drawImage(img, 0, 0, size, size)
      return { png: c.toDataURL('image/png'), rgba: Array.from(cx.getImageData(0, 0, size, size).data) }
    },
    { svg, size },
  )
  return { png: Buffer.from(result.png.split(',')[1], 'base64'), rgba: Uint8Array.from(result.rgba) }
}

/** Classic 32-bit BMP icon entry (best compatibility, incl. the NSIS installer). */
function dibEntry(size, rgba) {
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const src = ((size - 1 - y) * size + x) * 4 // bottom-up
      const dst = (y * size + x) * 4
      pixels[dst] = rgba[src + 2]
      pixels[dst + 1] = rgba[src + 1]
      pixels[dst + 2] = rgba[src]
      pixels[dst + 3] = rgba[src + 3]
    }
  }
  const maskRow = Math.ceil(size / 32) * 4
  const mask = Buffer.alloc(maskRow * size) // all zero: alpha channel decides
  return Buffer.concat([header, pixels, mask])
}

function ico(entries) {
  const head = Buffer.alloc(6)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(entries.length, 4)
  const dir = Buffer.alloc(16 * entries.length)
  let offset = 6 + dir.length
  entries.forEach((e, i) => {
    const o = i * 16
    dir[o] = e.size >= 256 ? 0 : e.size
    dir[o + 1] = e.size >= 256 ? 0 : e.size
    dir.writeUInt16LE(1, o + 4)
    dir.writeUInt16LE(32, o + 6)
    dir.writeUInt32LE(e.data.length, o + 8)
    dir.writeUInt32LE(offset, o + 12)
    offset += e.data.length
  })
  return Buffer.concat([head, dir, ...entries.map((e) => e.data)])
}

;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined })
  const page = await browser.newPage()
  await page.setContent('<!doctype html><title>icons</title>')

  const entries = []
  for (const size of [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]) {
    const { png, rgba } = await render(page, LOGO, size)
    entries.push({ size, data: size >= 256 ? png : dibEntry(size, rgba) })
  }
  const icon = ico(entries)
  fs.mkdirSync(path.join(ROOT, 'assets', 'thumbar'), { recursive: true })
  fs.writeFileSync(path.join(ROOT, 'build', 'icon.ico'), icon)
  fs.writeFileSync(path.join(ROOT, 'assets', 'icon.ico'), icon)
  fs.writeFileSync(path.join(ROOT, 'assets', 'icon.png'), (await render(page, LOGO, 512)).png)

  for (const [name, inner] of Object.entries(GLYPHS)) {
    fs.writeFileSync(path.join(ROOT, 'assets', 'thumbar', `${name}.png`), (await render(page, glyphSvg(inner), 16)).png)
    fs.writeFileSync(path.join(ROOT, 'assets', 'thumbar', `${name}@2x.png`), (await render(page, glyphSvg(inner), 32)).png)
  }
  await browser.close()
  console.log('Wrote build/icon.ico, assets/icon.ico, assets/icon.png and assets/thumbar/*.png')
})().catch((err) => {
  console.error(err)
  process.exit(1)
})
