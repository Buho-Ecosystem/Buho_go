// Run on macOS with the app's built Metadata.appintents directory.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = process.argv[2]
assert.ok(directory, 'Pass the path to App.app/Metadata.appintents')
const app = fileURLToPath(new URL('../src-capacitor/ios/App/App/', import.meta.url))
const metadata = JSON.parse(readFileSync(join(directory, 'extract.actionsdata'), 'utf8'))
const { actions, autoShortcuts, enums } = metadata

assert.deepEqual(autoShortcuts.map(item => item.shortTitle.key).sort(), ['Contacts', 'Receive', 'Scan QR', 'Send'])
for (const { actionIdentifier, phraseTemplates } of autoShortcuts) {
  const intent = actions[actionIdentifier]
  assert.equal(intent.isDiscoverable, true, actionIdentifier)
  assert.deepEqual(intent.parameters, [], actionIdentifier)
  assert.equal(phraseTemplates.length, 2, actionIdentifier)
}

const control = actions.OpenWalletControl
assert.equal(control.isDiscoverable, false)
assert.deepEqual(control.parameters.map(p => p.name), ['target'])
const screens = enums.find(item => item.identifier === 'WalletControlDestination')
assert.deepEqual(screens.cases.map(item => item.identifier).sort(), ['receive', 'scan', 'send'])
for (const intent of [control, ...autoShortcuts.map(item => actions[item.actionIdentifier])]) {
  assert.equal(intent.openAppWhenRun, true, intent.identifier)
  assert.equal(intent.isAuthPolExplicit, true, intent.identifier)
  // Xcode 26 encodes requiresLocalDeviceAuthentication as 2.
  assert.equal(intent.authenticationPolicy, 2, intent.identifier)
}

function strings(file) {
  return JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' }))
}

const appName = strings(join(app, 'Info.plist')).CFBundleDisplayName
for (const lang of ['en', 'de', 'es']) {
  const resources = join(app, lang + '.lproj')
  const file = join(resources, 'AppShortcuts.strings')
  execFileSync('xcrun', [
    'appshortcutstringsprocessor', '--source-file', file, '--input-data-path', resolve(directory),
    '--platform-family', 'iOS', '--deployment-target', '15.5',
  ], { stdio: 'inherit' })
  const phrases = strings(file)
  const guide = strings(join(resources, 'Localizable.strings'))
  const example = phrase => phrase.replace('${applicationName}', appName)
  for (const { phraseTemplates } of autoShortcuts) {
    for (const { key } of phraseTemplates) {
      assert.ok(phrases[key]?.includes('${applicationName}'), lang + ' missing ' + key)
    }
    const primary = phraseTemplates[0].key
    assert.equal(guide[example(primary)], example(phrases[primary]), lang + ' guide for ' + primary)
  }
  console.log(lang + ' • Siri phrases and Quick access examples match the compiled actions')
}
