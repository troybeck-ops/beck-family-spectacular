'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { protectDesktopSecrets } = require('../lib/desktop-secrets');

function fakeSafeStorage() {
  return {
    encryptString(value) { return Buffer.from(value, 'utf8'); },
    decryptString(value) { return value.toString('utf8'); }
  };
}

test('new desktop secrets are OS-encrypted and removed from plaintext config', () => {
  const config = { adminPin:'12345678', sessionSecret:'s'.repeat(48) };
  const result = protectDesktopSecrets(config, fakeSafeStorage());
  assert.deepEqual(result.secrets, { adminPin:'12345678', sessionSecret:'s'.repeat(48) });
  assert.equal(result.changed, true);
  assert.equal(Object.hasOwn(config, 'adminPin'), false);
  assert.equal(Object.hasOwn(config, 'sessionSecret'), false);
  assert.equal(typeof config.secretsEncrypted, 'string');
});

test('existing protected secrets unlock without changing config', () => {
  const storage = fakeSafeStorage();
  const config = { secretsEncrypted:storage.encryptString(JSON.stringify({adminPin:'87654321',sessionSecret:'t'.repeat(48)})).toString('base64') };
  const result = protectDesktopSecrets(config, storage);
  assert.equal(result.secrets.adminPin, '87654321');
  assert.equal(result.changed, false);
});

test('legacy plaintext secrets migrate and are removed', () => {
  const config = { adminPin:'12345678', sessionSecret:'s'.repeat(48), installationName:'Show' };
  const result = protectDesktopSecrets(config, fakeSafeStorage());
  assert.equal(result.changed, true);
  assert.equal(config.installationName, 'Show');
  assert.equal(Object.hasOwn(config, 'adminPin'), false);
  assert.equal(Object.hasOwn(config, 'sessionSecret'), false);
  assert.ok(config.secretsEncrypted);
});

test('invalid or unreadable protected secrets fail closed', () => {
  const config = { secretsEncrypted:Buffer.from('not-json').toString('base64') };
  assert.throws(() => protectDesktopSecrets(config, fakeSafeStorage()));
  assert.throws(() => protectDesktopSecrets({adminPin:'123',sessionSecret:'short'}, fakeSafeStorage()));
});
