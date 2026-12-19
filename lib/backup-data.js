'use strict';

const path = require('path');

const JSON_FILES = new Set([
  'queue.json',
  'experiences.json',
  'experience-settings.json',
  'controllers.json',
  'geofence.json',
  'webhook-credentials.json'
]);
const REQUIRED_FILES = ['experiences.json', 'experience-settings.json', 'controllers.json'];
const MAX_ARTWORK_FILES = 450;
const MAX_ARTWORK_BYTES = 5 * 1024 * 1024;

function validatePortableFiles(files) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('Backup contents are invalid.');
  const names = Object.keys(files);
  if (names.length > 500) throw new Error('Backup contains too many files.');
  for (const required of REQUIRED_FILES) {
    if (!Object.prototype.hasOwnProperty.call(files, required)) throw new Error('Backup is missing required data: ' + required);
  }

  const parsed = {};
  let artworkCount = 0;
  for (const [name, buffer] of Object.entries(files)) {
    if (typeof name !== 'string' || name.includes('\\') || path.posix.isAbsolute(name) ||
        name.split('/').some(part => !part || part === '.' || part === '..') ||
        name.startsWith('desktop-config') || name.startsWith('.')) {
      throw new Error('Backup contains an unsafe file path.');
    }
    if (JSON_FILES.has(name)) {
      let value;
      try { value = JSON.parse(buffer.toString('utf8')); }
      catch { throw new Error('Backup contains invalid JSON: ' + name); }
      if (name === 'experiences.json') {
        if (!value || !Array.isArray(value.experiences) || value.experiences.length < 1 || value.experiences.length > 50) throw new Error('Experience registry is invalid.');
        const ids = new Set();
        for (const experience of value.experiences) {
          if (!experience || typeof experience !== 'object' || !/^[a-z0-9][a-z0-9-]{1,59}$/.test(String(experience.id || '')) ||
              ids.has(experience.id) || !Array.isArray(experience.hosts) || !Array.isArray(experience.shows)) throw new Error('Experience registry contains an invalid or duplicate experience.');
          ids.add(experience.id);
        }
        if (value.defaultExperience && !ids.has(value.defaultExperience)) throw new Error('Default experience does not exist in the registry.');
      }
      if (name === 'experience-settings.json' && (!value || typeof value !== 'object' || Array.isArray(value))) throw new Error('Experience settings are invalid.');
      if (name === 'controllers.json' && (!Array.isArray(value) || value.length < 1 || value.length > 20)) throw new Error('Controller configuration is invalid.');
      if (name === 'webhook-credentials.json') validateWebhookCredentials(value);
      if (name === 'geofence.json' && value !== null && (!value || typeof value !== 'object' || Array.isArray(value))) throw new Error('Location boundary data is invalid.');
      if (name === 'queue.json' && (!value || typeof value !== 'object' || !Array.isArray(value.queue) || !Array.isArray(value.history))) throw new Error('Queue data is invalid.');
      parsed[name] = value;
      continue;
    }
    if (!name.startsWith('artwork/')) throw new Error('Backup contains an unsupported file: ' + name);
    const relative = name.slice('artwork/'.length);
    if (!relative || relative.split('/').some(part => !/^[A-Za-z0-9._ -]+$/.test(part))) throw new Error('Backup contains an unsafe artwork path.');
    if (!/\.(png|jpe?g|webp)$/i.test(name)) throw new Error('Only PNG, JPEG, and WebP artwork can be restored.');
    if (!Buffer.isBuffer(buffer) || buffer.length < 12 || buffer.length > MAX_ARTWORK_BYTES) throw new Error('An artwork file has an invalid size.');
    const png = buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const jpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const webp = buffer.subarray(0,4).toString('ascii') === 'RIFF' && buffer.subarray(8,12).toString('ascii') === 'WEBP';
    if (!png && !jpeg && !webp) throw new Error('An artwork file does not match its file type.');
    if (++artworkCount > MAX_ARTWORK_FILES) throw new Error('Backup contains too many artwork files.');
  }
  return { parsed, artworkCount };
}

function validateWebhookCredentials(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Backup webhook credentials are invalid.');
  const entries = Object.entries(value);
  if (entries.length > 200) throw new Error('Backup contains too many webhook credentials.');
  for (const [name, credential] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9_]{1,72}$/.test(name) || typeof credential !== 'string' || !credential.trim() || credential.length > 2048) {
      throw new Error('Backup contains an invalid webhook credential entry.');
    }
  }
  return value;
}

module.exports = { validatePortableFiles, validateWebhookCredentials, JSON_FILES, REQUIRED_FILES };
