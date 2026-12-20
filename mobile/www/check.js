/* Runs first, in old-browser-safe JavaScript: if the phone's WebView is too old for Oto, say how to fix it. */
;(function () {
  var ok = false
  try {
    ok = !!(window.CSS && CSS.supports('color', 'color-mix(in srgb, red, blue)') && window.crypto && crypto.randomUUID && window.indexedDB)
  } catch (e) {}
  if (ok) return
  window.OTO_TOO_OLD = true
  document.addEventListener('DOMContentLoaded', function () {
    document.body.innerHTML =
      '<div style="padding:48px 24px;font:16px/1.5 sans-serif;color:#fff;background:#000;min-height:100vh">' +
      '<h1 style="font-size:22px">Please update Android System WebView</h1>' +
      '<p style="color:#b3b3b3">Oto needs a newer version of Android System WebView (or Chrome). Update it from the Play Store, then open Oto again.</p></div>'
  })
})()
