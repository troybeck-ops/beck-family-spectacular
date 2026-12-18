'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createBackup, openBackup } = require('../lib/backup-archive');
test('encrypted portable archive roundtrips credential map without exposing it', () => {
  const files = {
    'experiences.json':Buffer.from('{"experiences":[]}'),
    'experience-settings.json':Buffer.from('{}'),
    'controllers.json':Buffer.from('[{"id":"default"}]'),
    'webhook-credentials.json':Buffer.from('{"Halloween_Token":"TEST_ONLY_NOT_A_REAL_WEBHOOK"}')
  };
  const archive = createBackup(files, 'a-long-backup-password');
  assert.equal(archive.toString('utf8').includes('TEST_ONLY_NOT_A_REAL_WEBHOOK'), false);
  const opened = openBackup(archive, 'a-long-backup-password');
  assert.equal(JSON.parse(opened.files['webhook-credentials.json'].toString()).Halloween_Token, 'TEST_ONLY_NOT_A_REAL_WEBHOOK');
});
