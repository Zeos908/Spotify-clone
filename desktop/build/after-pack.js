// Puts Oto's icon and name into Oto.exe. electron-builder normally does this
// with rcedit, which needs Windows (or Wine). resedit is plain JavaScript, so
// this works the same when building on Linux, macOS or Windows.
'use strict'
const fs = require('node:fs')
const path = require('node:path')

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return
  const { NtExecutable, NtExecutableResource, Data, Resource } = await import('resedit')
  const info = context.packager.appInfo
  const exePath = path.join(context.appOutDir, `${info.productFilename}.exe`)
  const icoPath = path.join(__dirname, 'icon.ico')

  const exe = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true })
  const res = NtExecutableResource.from(exe)

  // Replace every icon group (Electron ships one) with ours.
  const iconFile = Data.IconFile.from(fs.readFileSync(icoPath))
  const groups = Resource.IconGroupEntry.fromEntries(res.entries)
  const targets = groups.length ? groups.map((g) => ({ id: g.id, lang: g.lang })) : [{ id: 1, lang: 1033 }]
  for (const { id, lang } of targets) {
    Resource.IconGroupEntry.replaceIconsForResource(res.entries, id, lang, iconFile.icons.map((i) => i.data))
  }

  // File details shown in Explorer and Task Manager.
  const [version] = Resource.VersionInfo.fromEntries(res.entries)
  if (version) {
    const v = info.version.split('.').map((n) => parseInt(n, 10) || 0)
    while (v.length < 4) v.push(0)
    version.setFileVersion(...v.slice(0, 4), 1033)
    version.setProductVersion(...v.slice(0, 4), 1033)
    const strings = {
      ProductName: info.productName,
      FileDescription: info.productName,
      CompanyName: info.companyName || info.productName,
      LegalCopyright: info.copyright || '',
      InternalName: info.productName,
      OriginalFilename: `${info.productFilename}.exe`,
      FileVersion: info.version,
      ProductVersion: info.version,
    }
    for (const lang of version.getAllLanguagesForStringValues()) version.setStringValues(lang, strings)
    version.outputToResourceEntries(res.entries)
  }

  res.outputResource(exe)
  fs.writeFileSync(exePath, Buffer.from(exe.generate()))
  console.log(`  • set icon and version info on ${path.basename(exePath)}`)
}
