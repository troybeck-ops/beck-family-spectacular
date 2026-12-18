'use strict';

function protectDesktopSecrets(config, safeStorage) {
  if (!config || typeof config !== 'object' || !safeStorage ||
      typeof safeStorage.encryptString !== 'function' || typeof safeStorage.decryptString !== 'function') {
    throw new Error('Invalid desktop secure-storage configuration.');
  }
  if (typeof config.secretsEncrypted === 'string' && config.secretsEncrypted.length > 0) {
    const decoded = JSON.parse(safeStorage.decryptString(Buffer.from(config.secretsEncrypted, 'base64')));
    if (!decoded || typeof decoded.adminPin !== 'string' || !/^\\d{8}$/.test(decoded.adminPin) ||
        typeof decoded.sessionSecret !== 'string' || decoded.sessionSecret.length < 32) {
      throw new Error('Protected desktop secrets are invalid.');
    }
    if (Object.hasOwn(config, 'adminPin') || Object.hasOwn(config, 'sessionSecret')) {
      delete config.adminPin;
      delete config.sessionSecret;
      return { secrets: decoded, changed: true };
    }
    return { secrets: decoded, changed: false };
  }
  if (typeof config.adminPin !== 'string' || !/^\\d{8}$/.test(config.adminPin) ||
      typeof config.sessionSecret !== 'string' || config.sessionSecret.length < 32) {
    throw new Error('Desktop configuration is incomplete.');
  }
  const secrets = { adminPin: config.adminPin, sessionSecret: config.sessionSecret };
  config.secretsEncrypted = safeStorage.encryptString(JSON.stringify(secrets)).toString('base64');
  delete config.adminPin;
  delete config.sessionSecret;
  return { secrets, changed: true };
}

module.exports = { protectDesktopSecrets };
