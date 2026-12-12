const { cpSync, existsSync, mkdirSync, renameSync } = require('node:fs')
const { join, dirname } = require('node:path')
const { spawnSync } = require('node:child_process')
const { productName, version } = require('./package.json')

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw Error('Build the Windows x64 distribution on Windows x64.')
}

const name = 'HNNShare-' + version + '-win-x64'
const release = join(__dirname, 'release')
const bundle = join(release, name)
const app = join(bundle, 'resources', 'app')
const audio = join('audio', 'dist', 'HNNShare.Audio.exe')
const executable = require('electron')
const brandedExe = join(bundle, 'HNNShare.exe')
mkdirSync(app, { recursive: true })
cpSync(dirname(executable), bundle, { recursive: true, force: true })
renameSync(join(bundle, 'electron.exe'), brandedExe)

for (const file of [
  'package.json', 'main.cjs', 'preload.cjs', 'capture-policy.cjs', 'prompt-preload.cjs',
  'prompt.html', 'prompt.js', audio,
]) {
  mkdirSync(dirname(join(app, file)), { recursive: true })
  cpSync(join(__dirname, file), join(app, file), { force: true })
}
cpSync(join(__dirname, '..', 'src', 'assets', 'hnnshare-icon.png'), join(app, 'hnnshare-icon.png'))
cpSync(join(__dirname, 'audio', 'LICENSE-NAudio.txt'), join(app, 'LICENSE-NAudio.txt'))
const project = require('./audio/obj/project.assets.json')
const runtime = Object.values(project.project.frameworks).flatMap(framework => framework.downloadDependencies ?? [])
  .find(dependency => dependency.name === 'Microsoft.NETCore.App.Runtime.win-x64')
const runtimeVersion = runtime?.version.match(/\d+(?:\.\d+)+/)?.[0]
const runtimeDirectory = Object.keys(project.packageFolders).map(folder =>
  join(folder, 'microsoft.netcore.app.runtime.win-x64', runtimeVersion ?? ''))
  .find(folder => existsSync(join(folder, 'LICENSE.TXT')))
if (!runtimeDirectory) throw Error('Missing .NET runtime notices')
for (const file of ['LICENSE.TXT', 'THIRD-PARTY-NOTICES.TXT']) {
  cpSync(join(runtimeDirectory, file), join(app, 'DOTNET-' + file))
}
async function archiveApp() {
  const { resedit } = await import('@electron/packager/resedit')
  await resedit(brandedExe, {
    iconPath: join(__dirname, 'icons', 'hnnshare.ico'), productName, productVersion: version, fileVersion: version,
  })
  const zip = join(release, name + '.zip')
  const archive = spawnSync('tar.exe', ['-a', '-cf', zip, '-C', release, name], { stdio: 'inherit' })
  if (archive.error) throw archive.error
  if (archive.status !== 0) throw Error('Could not write the archive')
  console.log(zip)
}

archiveApp().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
