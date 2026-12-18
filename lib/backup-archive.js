'use strict';
const crypto = require('crypto');

const FORMAT = 'BFSBACKUP1';
const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 500;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const SCRYPT_N = 1 << 15;

function safeRelativePath(value) {
  if (typeof value !== 'string' || !value || value.length > 240 || value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  const parts = value.split('/');
  return parts.every(part => part && part !== '.' && part !== '..' && /^[A-Za-z0-9._ -]+$/.test(part)) &&
    value !== 'desktop-config.json' && !value.startsWith('desktop-config.json/');
}
function sha256(buffer) { return crypto.createHash('sha256').update(buffer).digest('hex'); }
function decodeBase64Strict(value, label) {
  if (typeof value !== 'string' || !value.length || value.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error('Backup ' + label + ' encoding is invalid.');
  }
  const decoded = Buffer.from(value, 'base64');
  if (decoded.toString('base64') !== value) throw new Error('Backup ' + label + ' encoding is invalid.');
  return decoded;
}

function createBackup(files, password, metadata = {}) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 1024) throw new Error('Backup password must be between 12 and 1,024 characters.');
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('Backup files must be supplied as a file map.');
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('Backup metadata must be an object.');
  const entries = Object.entries(files);
  if (!entries.length || entries.length > MAX_FILES) throw new Error('Backup contains an invalid number of files.');
  const packed = {};
  let total = 0;
  for (const [name, raw] of entries) {
    if (!safeRelativePath(name)) throw new Error('Backup contains an unsafe file path.');
    if (!Buffer.isBuffer(raw) && typeof raw !== 'string') throw new Error('Backup file contents must be text or binary data.');
    const data = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8');
    total += data.length;
    if (data.length > MAX_FILE_BYTES || total > MAX_ARCHIVE_BYTES) throw new Error('Backup exceeds the supported size limit.');
    packed[name] = { data: data.toString('base64'), sha256: sha256(data), size: data.length };
  }
  const payload = Buffer.from(JSON.stringify({ version: 1, createdAt: new Date().toISOString(), metadata, files: packed }));
  if (payload.length > MAX_ARCHIVE_BYTES) throw new Error('Backup exceeds the supported size limit.');
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(password, salt, 32, { N: SCRYPT_N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
  const archive = Buffer.from(JSON.stringify({ format: FORMAT, kdf: 'scrypt', N: SCRYPT_N, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: ciphertext.toString('base64') }));
  if (archive.length > MAX_ARCHIVE_BYTES) throw new Error('Backup exceeds the supported size limit.');
  return archive;
}

function openBackup(input, password) {
  const archive = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (archive.length > MAX_ARCHIVE_BYTES || typeof password !== 'string' || password.length < 12 || password.length > 1024) throw new Error('Backup file is too large or the password is invalid.');
  let envelope;
  try { envelope = JSON.parse(archive.toString('utf8')); } catch { throw new Error('Backup file is not valid.'); }
  if (!envelope || envelope.format !== FORMAT || envelope.kdf !== 'scrypt' || envelope.N !== SCRYPT_N) throw new Error('Unsupported backup format.');
  const salt = decodeBase64Strict(envelope.salt, 'salt');
  const iv = decodeBase64Strict(envelope.iv, 'IV');
  const tag = decodeBase64Strict(envelope.tag, 'authentication tag');
  const data = decodeBase64Strict(envelope.data, 'payload');
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16 || !data.length || data.length > MAX_ARCHIVE_BYTES) throw new Error('Backup envelope is invalid.');
  const key = crypto.scryptSync(password, salt, 32, { N: SCRYPT_N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  let clear;
  try { clear = Buffer.concat([decipher.update(data), decipher.final()]); } catch { throw new Error('Backup password is incorrect or the file has been altered.'); }
  if (clear.length > MAX_ARCHIVE_BYTES) throw new Error('Backup contents exceed the supported size limit.');
  let payload;
  try { payload = JSON.parse(clear.toString('utf8')); } catch { throw new Error('Backup contents are invalid.'); }
  if (!payload || payload.version !== 1 || !payload.files || typeof payload.files !== 'object' || Array.isArray(payload.files)) throw new Error('Backup contents are invalid.');
  if (typeof payload.createdAt !== 'string' || !Number.isFinite(Date.parse(payload.createdAt)) ||
      !payload.metadata || typeof payload.metadata !== 'object' || Array.isArray(payload.metadata)) throw new Error('Backup metadata is invalid.');
  const names = Object.keys(payload.files);
  if (!names.length || names.length > MAX_FILES) throw new Error('Backup contains an invalid number of files.');
  const files = {};
  let total = 0;
  for (const name of names) {
    const entry = payload.files[name];
    if (!safeRelativePath(name) || !entry || typeof entry !== 'object' || Array.isArray(entry) ||
        !Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > MAX_FILE_BYTES ||
        typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw new Error('Backup contains an unsafe or invalid file entry.');
    if (typeof entry.data !== 'string' || entry.data.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 4) throw new Error('Backup file entry exceeds the supported size limit.');
    const dataBuffer = decodeBase64Strict(entry.data, 'file');
    total += dataBuffer.length;
    if (dataBuffer.length > MAX_FILE_BYTES || total > MAX_ARCHIVE_BYTES || dataBuffer.length !== entry.size || sha256(dataBuffer) !== entry.sha256) throw new Error('Backup file validation failed.');
    files[name] = dataBuffer;
  }
  return { metadata: payload.metadata, createdAt: payload.createdAt, files };
}

module.exports = { createBackup, openBackup, safeRelativePath, MAX_ARCHIVE_BYTES };
