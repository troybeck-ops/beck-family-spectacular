'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createBackup, openBackup, safeRelativePath } = require('../lib/backup-archive');

test('encrypted backup round-trips files and metadata', () => {
  const archive = createBackup({ 'experiences.json': Buffer.from('{"experiences":[]}'), 'artwork/test.png': Buffer.from([1,2,3]) }, 'a-long-test-password-123', { appVersion: '0.5.0' });
  const restored = openBackup(archive, 'a-long-test-password-123');
  assert.equal(restored.files['experiences.json'].toString(), '{"experiences":[]}');
  assert.deepEqual([...restored.files['artwork/test.png']], [1,2,3]);
  assert.equal(restored.metadata.appVersion, '0.5.0');
});

test('rejects wrong password and tampering', () => {
  const archive = createBackup({ 'queue.json': '{}' }, 'a-long-test-password-123');
  assert.throws(() => openBackup(archive, 'wrong-password'));
  const envelope = JSON.parse(archive.toString());
  envelope.data = Buffer.from('tampered').toString('base64');
  assert.throws(() => openBackup(Buffer.from(JSON.stringify(envelope)), 'a-long-test-password-123'));
});

test('rejects traversal and desktop configuration paths', () => {
  for (const name of ['../secret', '/absolute', 'artwork/../../secret', 'desktop-config.json', 'C:/secret', 'artwork\\secret.png']) assert.equal(safeRelativePath(name), false);
  assert.throws(() => createBackup({ '../secret': 'x' }, 'a-long-test-password-123'));
});

test('requires a strong enough backup password', () => {
  assert.throws(() => createBackup({ 'queue.json': '{}' }, 'short'));
});

test('rejects malformed base64 envelope fields instead of permissive decoding', () => {
  const archive = createBackup({ 'queue.json': '{}' }, 'a-long-test-password-123');
  const envelope = JSON.parse(archive.toString());
  envelope.salt = '!!!!';
  assert.throws(() => openBackup(Buffer.from(JSON.stringify(envelope)), 'a-long-test-password-123'), /encoding/);
});

test('rejects passwords outside the supported length on restore', () => {
  const archive = createBackup({ 'queue.json': '{}' }, 'a-long-test-password-123');
  assert.throws(() => openBackup(archive, 'x'.repeat(1025)), /password/);
});

test('rejects malformed archive JSON cleanly', () => {
  assert.throws(() => openBackup(Buffer.from('not-json'), 'a-long-test-password-123'), /not valid/);
});

test('rejects a single Windows path separator', () => {
  assert.equal(safeRelativePath('artwork\\secret.png'), false);
});

test('rejects non-file values and invalid metadata during backup creation', () => {
  assert.throws(() => createBackup({ 'queue.json': { unexpected:'object' } }, 'a-long-test-password-123'), /contents/);
  assert.throws(() => createBackup({ 'queue.json':'{}' }, 'a-long-test-password-123', []), /metadata/);
});
