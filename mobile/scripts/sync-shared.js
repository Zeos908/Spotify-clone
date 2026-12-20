// Copies the code shared with the desktop app into www/, plus Capacitor's runtime.
// Run before `cap sync` (npm run sync does both). The copies are not committed.
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const www = path.join(root, 'www')
const shared = path.join(root, '..', 'desktop', 'app')

const copies = [
  [path.join(shared, 'tags.js'), 'tags.js'],
  [path.join(shared, 'db.js'), 'db.js'],
  [path.join(shared, 'icons.js'), 'icons.js'],
  [path.join(shared, 'leveler.js'), 'leveler.js'],
  [require.resolve('@capacitor/core/dist/capacitor.js'), 'capacitor.js'],
]
for (const [from, to] of copies) {
  fs.copyFileSync(from, path.join(www, to))
  console.log(`${path.relative(root, from)} -> www/${to}`)
}
