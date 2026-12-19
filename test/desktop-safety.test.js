'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { effectivePlaybackMode, serverHost } = require('../lib/desktop-safety');

test('desktop mode forces simulation even when live playback is configured', () => {
  assert.equal(effectivePlaybackMode(true, 'live'), 'simulate');
  assert.equal(effectivePlaybackMode(true, 'controller'), 'simulate');
});

test('desktop mode binds only to localhost', () => {
  assert.equal(serverHost(true), '127.0.0.1');
});

test('non-desktop mode preserves configured playback and network binding', () => {
  assert.equal(effectivePlaybackMode(false, 'live'), 'live');
  assert.equal(serverHost(false), '0.0.0.0');
});
