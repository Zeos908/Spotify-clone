// A tiny static server for www/ (the UI tests run the app in a phone-sized browser).
'use strict'
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' }

function serve(root, port = 0) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    const file = path.join(root, path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '') || 'index.html')
    if (!file.startsWith(root)) {
      res.writeHead(403).end()
      return
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404).end('Not found')
        return
      }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' })
      res.end(data)
    })
  })
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` })))
}

module.exports = { serve }

if (require.main === module) {
  serve(path.join(__dirname, '..', 'www'), Number(process.env.PORT) || 8080).then(({ url }) => console.log(`Serving www/ at ${url}`))
}
