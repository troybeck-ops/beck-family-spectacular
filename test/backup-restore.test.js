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
