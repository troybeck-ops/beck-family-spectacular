'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePortableFiles, validateWebhookCredentials } = require('../lib/backup-data');

function base() {
  return {
    'experiences.json': Buffer.from(JSON.stringify({ defaultExperience:'christmas', experiences:[{id:'christmas',hosts:[],shows:[]}] })),
    'experience-settings.json': Buffer.from('{}'),
    'controllers.json': Buffer.from('[{"id":"default"}]')
  };
}
test('accepts valid required portable configuration', () => {
  assert.equal(validatePortableFiles(base()).artworkCount, 0);
});
test('rejects missing required configuration', () => {
  assert.throws(() => validatePortableFiles({}), /missing required data/);
});
test('rejects traversal and Windows separators', () => {
  for (const name of ['artwork/../secret.png', 'artwork\\secret.png', '../queue.json', 'desktop-config.json']) {
    assert.throws(() => validatePortableFiles({ ...base(), [name]:Buffer.from('bad') }));
  }
});
test('checks artwork signature against extension', () => {
  assert.throws(() => validatePortableFiles({ ...base(), 'artwork/photo.png':Buffer.from('not an image') }), /file type/);
});
test('validates webhook credential names and values', () => {
  assert.deepEqual(validateWebhookCredentials({ Halloween_Token:'test-token' }), { Halloween_Token:'test-token' });
  assert.throws(() => validateWebhookCredentials({ 'bad-name':'token' }));
  assert.throws(() => validateWebhookCredentials({ Good_Name:'' }));
});
