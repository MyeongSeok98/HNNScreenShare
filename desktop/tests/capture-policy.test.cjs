const { test } = require('node:test')
const assert = require('node:assert/strict')
const { parseInvite, parseWindowSource, allowedPage, nativeWindowAudio } = require('../capture-policy.cjs')

const origin = 'https://hnnshare.duckdns.org'
const code = 'a'.repeat(32)

test('desktop invite accepts the deployed site and a code, and rejects other websites', () => {
  assert.equal(parseInvite(code, origin), origin + '/r/' + code)
  assert.equal(parseInvite(origin + '/r/' + code + '/', origin), origin + '/r/' + code)
  assert.equal(parseInvite('hnnshare://join/' + code, origin), origin + '/r/' + code)
  assert.equal(parseInvite('https://example.com/r/' + code, origin), null)
  assert.equal(parseInvite('https://person@hnnshare.duckdns.org/r/' + code, origin), null)
  assert.equal(parseInvite(origin + '/r/' + code + '?open=other', origin), null)
  assert.equal(allowedPage(origin + '/r/' + code, origin), true)
  assert.equal(allowedPage(origin + '/sample.html', origin), false)
})

test('the desktop shell can open the room directory, creation form and listed room on the deployed site', () => {
  for (const path of ['/rooms', '/rooms/', '/rooms/new', '/rooms/new/', '/rooms/' + code]) {
    assert.equal(allowedPage(origin + path, origin), true)
  }
  for (const url of [origin + '/rooms/abc', origin + '/rooms/new/extra', origin + '/admin', 'https://example.com/rooms/new']) {
    assert.equal(allowedPage(url, origin), false)
  }
  assert.equal(parseInvite(origin + '/rooms/' + code, origin), null)
})

test('only an external window can be selected for native audio', () => {
  assert.equal(parseWindowSource('window:12576:0'), '12576')
  assert.equal(parseWindowSource('window:12576:1'), null)
  assert.equal(parseWindowSource('screen:0:0'), null)
  assert.equal(parseWindowSource('window:12576:0:0'), null)
  assert.equal(parseWindowSource('window:0:0'), null)
})

test('Windows native capture keeps the selected HWND and stereo 44.1 kHz', () => {
  assert.deepEqual(nativeWindowAudio('window:4294967296:0', 'win32', 1234), {
    args: ['4294967296', '1234'], sampleRate: 44100,
  })
})

test('Mac native capture requires an external CGWindowID and uses stereo 48 kHz', () => {
  assert.deepEqual(nativeWindowAudio('window:654:0', 'darwin', 1234), {
    args: ['654', '1234'], sampleRate: 48000,
  })
  for (const source of ['window:654:1', 'screen:1:0', 'window:4294967296:0', 'window:0:0']) {
    assert.equal(nativeWindowAudio(source, 'darwin', 1234), null)
  }
  assert.equal(nativeWindowAudio('window:654:0', 'linux', 1234), null)
})
