'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { applyBackupFiles } = require('../lib/backup-restore');

test('restore replaces selected files while preserving unrelated desktop config', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfs-restore-'));
  try {
    fs.writeFileSync(path.join(dir, 'desktop-config.json'), '{"adminPin":"keep"}');
    fs.writeFileSync(path.join(dir, 'queue.json'), '{"old":true}');
    const result = applyBackupFiles(dir, {
      'queue.json':Buffer.from('{"paused":false,"queue":[],"history":[]}'),
      'experiences.json':Buffer.from('{"experiences":[]}'),
      'experience-settings.json':Buffer.from('{}'),
      'controllers.json':Buffer.from('[{"id":"default"}]')
    });
    assert.equal(result.restoredFiles, 4);
    assert.match(fs.readFileSync(path.join(dir, 'queue.json'), 'utf8'), /paused/);
    assert.equal(fs.readFileSync(path.join(dir, 'desktop-config.json'), 'utf8'), '{"adminPin":"keep"}');
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});
test('restore refuses unsafe paths before changing files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfs-restore-'));
  try {
    fs.writeFileSync(path.join(dir, 'queue.json'), 'original');
    assert.throws(() => applyBackupFiles(dir, { '../queue.json':Buffer.from('bad') }), /unsafe/);
    assert.equal(fs.readFileSync(path.join(dir, 'queue.json'), 'utf8'), 'original');
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});

test('restore replaces the artwork tree and removes files absent from the backup', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfs-artwork-'));
  try {
    const artwork = path.join(dir, 'artwork');
    fs.mkdirSync(artwork, { recursive:true });
    fs.writeFileSync(path.join(artwork, 'stale.png'), 'old artwork');
    fs.mkdirSync(path.join(artwork, 'christmas'));
    fs.writeFileSync(path.join(artwork, 'christmas', 'old.webp'), 'old nested artwork');
    applyBackupFiles(dir, {
      'experiences.json':Buffer.from('{"experiences":[]}'),
      'experience-settings.json':Buffer.from('{}'),
      'controllers.json':Buffer.from('[{"id":"default"}]'),
      'artwork/halloween/new.png':Buffer.from('new artwork')
    });
    assert.equal(fs.existsSync(path.join(artwork, 'stale.png')), false);
    assert.equal(fs.existsSync(path.join(artwork, 'christmas')), false);
    assert.equal(fs.readFileSync(path.join(artwork, 'halloween', 'new.png'), 'utf8'), 'new artwork');
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});

test('restore refuses an artwork directory that is a symbolic link', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfs-symlink-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'bfs-outside-'));
  try {
    fs.symlinkSync(outside, path.join(dir, 'artwork'), 'dir');
    assert.throws(() => applyBackupFiles(dir, {
      'experiences.json':Buffer.from('{"experiences":[]}'),
      'experience-settings.json':Buffer.from('{}'),
      'controllers.json':Buffer.from('[{"id":"default"}]'),
      'artwork/owned.png':Buffer.from('data')
    }), /symbolic link/);
    assert.equal(fs.existsSync(path.join(outside, 'owned.png')), false);
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
    fs.rmSync(outside, { recursive:true, force:true });
  }
});

test('restore rejects a single Windows separator before changing files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfs-backslash-'));
  try {
    fs.writeFileSync(path.join(dir, 'queue.json'), 'original');
    assert.throws(() => applyBackupFiles(dir, { 'artwork\\secret.png':Buffer.from('bad') }), /unsafe/);
    assert.equal(fs.readFileSync(path.join(dir, 'queue.json'), 'utf8'), 'original');
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});


test('restore refuses a data folder that is itself a symbolic link', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'bfs-root-link-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'bfs-root-outside-'));
  const link = path.join(parent, 'data');
  try {
    fs.symlinkSync(outside, link, 'dir');
    assert.throws(() => applyBackupFiles(link, {
      'experiences.json':Buffer.from('{"experiences":[]}'),
      'experience-settings.json':Buffer.from('{}'),
      'controllers.json':Buffer.from('[{"id":"default"}]')
    }), /real directory/);
    assert.deepEqual(fs.readdirSync(outside), []);
  } finally {
    fs.rmSync(parent, { recursive:true, force:true });
    fs.rmSync(outside, { recursive:true, force:true });
  }
});

test('restore refuses a JSON target that is a symbolic link', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfs-target-link-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'bfs-target-outside-'));
  try {
    const outsideFile = path.join(outside, 'queue.json');
    fs.writeFileSync(outsideFile, 'keep me');
    fs.symlinkSync(outsideFile, path.join(dir, 'queue.json'));
    assert.throws(() => applyBackupFiles(dir, {
      'queue.json':Buffer.from('{"queue":[],"history":[]}'),
      'experiences.json':Buffer.from('{"experiences":[]}'),
      'experience-settings.json':Buffer.from('{}'),
      'controllers.json':Buffer.from('[{"id":"default"}]')
    }), /symbolic link/);
    assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'keep me');
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
    fs.rmSync(outside, { recursive:true, force:true });
  }
});
