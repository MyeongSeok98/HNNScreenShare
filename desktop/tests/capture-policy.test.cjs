const { test } = require('node:test')
const assert = require('node:assert/strict')
const { parseInvite, parseWindowSource, allowedPage } = require('../capture-policy.cjs')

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

test('only an external window can be selected for native audio', () => {
  assert.equal(parseWindowSource('window:12576:0'), '12576')
  assert.equal(parseWindowSource('window:12576:1'), null)
  assert.equal(parseWindowSource('screen:0:0'), null)
  assert.equal(parseWindowSource('window:12576:0:0'), null)
  assert.equal(parseWindowSource('window:0:0'), null)
})
