const { execFileSync } = require('node:child_process')
const { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { productName, version, devDependencies } = require('./package.json')

const bundleId = 'org.hnnshare.desktop'

async function packageMac() {
  if (process.platform !== 'darwin') throw Error('Build the macOS app on a Mac with Xcode Command Line Tools.')
  const [argument, ...rest] = process.argv.slice(2)
  const arch = argument?.match(/^--arch=(arm64|x64)$/)?.[1] ?? (argument === undefined ? process.arch : undefined)
  if (!['arm64', 'x64'].includes(arch) || rest.length) throw Error('Use --arch=arm64 or --arch=x64.')

  const { packager } = await import('@electron/packager')
  const release = join(__dirname, 'release')
  mkdirSync(release, { recursive: true })
  const stage = mkdtempSync(join(release, '.mac-'))
  try {
    const source = join(stage, 'source')
    mkdirSync(source)
    for (const filename of ['package.json', 'main.cjs', 'preload.cjs', 'capture-policy.cjs',
      'prompt-preload.cjs', 'prompt.html', 'prompt.js']) {
      copyFileSync(join(__dirname, filename), join(source, filename))
    }
    copyFileSync(join(__dirname, '..', 'src', 'assets', 'hnnshare-icon.png'), join(source, 'hnnshare-icon.png'))

    const helper = join(stage, 'HNNShare.Audio')
    const swiftArch = arch === 'x64' ? 'x86_64' : arch
    execFileSync('xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-O',
      '-target', `${swiftArch}-apple-macos13.0`, join(__dirname, 'audio', 'CaptureMac.swift'), '-o', helper],
    { stdio: 'inherit' })
    execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--identifier', bundleId + '.audio', helper],
      { stdio: 'inherit' })

    const [bundle] = await packager({
      dir: source, out: join(stage, 'bundled'), name: productName, platform: 'darwin', arch,
      electronVersion: devDependencies.electron, appVersion: version, appBundleId: bundleId,
      asar: true, prune: false, extraResource: helper, icon: join(__dirname, 'icons', 'hnnshare.icns'),
      extendInfo: {
        LSMinimumSystemVersion: '13.0',
        NSScreenCaptureUsageDescription: 'HNNShare uses screen recording to share the app window and its audio that you choose.',
      },
      osxSign: {
        identity: '-', identityValidation: false,
        preAutoEntitlements: false, preEmbedProvisioningProfile: false, continueOnError: false,
        optionsForFile: () => ({ hardenedRuntime: false, timestamp: 'none' }),
      },
    })
    const app = join(bundle, productName + '.app')
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', join(app, 'Contents', 'Resources', 'HNNShare.Audio')],
      { stdio: 'inherit' })
    const zip = `${productName}-${version}-mac-${arch}.zip`
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, join(stage, zip)], { stdio: 'inherit' })
    renameSync(join(stage, zip), join(release, zip))
    console.log(join(release, zip))
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

packageMac().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
