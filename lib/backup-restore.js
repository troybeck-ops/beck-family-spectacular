'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSON_FILES } = require('./backup-data');

function assertNoSymlinkPath(root, target) {
  const relative = path.relative(root, target);
  let current = root;
  const rootStat = fs.lstatSync(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('Restore data folder must be a real directory.');
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stat;
    try { stat = fs.lstatSync(current); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (stat.isSymbolicLink()) throw new Error('Restore cannot replace a symbolic link.');
  }
}

function applyBackupFiles(dataDir, files) {
  const root = path.resolve(dataDir);
  if (!fs.existsSync(root)) fs.mkdirSync(root, { recursive:true });
  const rootStat = fs.lstatSync(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('Restore data folder must be a real directory.');
  const transaction = path.join(root, '.restore-' + crypto.randomUUID());
  const staged = path.join(transaction, 'staged');
  const originals = path.join(transaction, 'originals');
  const names = Object.keys(files || {});
  if (!names.length) throw new Error('There are no backup files to restore.');
  for (const name of names) {
    const isJson = JSON_FILES.has(name);
    const isArtwork = name.startsWith('artwork/');
    if ((!isJson && !isArtwork) || name.includes('\\') || path.posix.isAbsolute(name) ||
        name.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new Error('Restore contains an unsupported or unsafe path.');
    }
  }

  fs.mkdirSync(staged, { recursive:true });
  fs.mkdirSync(originals, { recursive:true });
  const targets = [...new Set([...names.filter(name => JSON_FILES.has(name)), 'artwork'])];
  const movedOriginals = [];
  const installed = [];
  let success = false;
  let rollbackFailed = false;
  try {
    fs.mkdirSync(path.join(staged, 'artwork'), { recursive:true });
    for (const [name, data] of Object.entries(files)) {
      const stagePath = path.join(staged, ...name.split('/'));
      fs.mkdirSync(path.dirname(stagePath), { recursive:true });
      fs.writeFileSync(stagePath, data, { mode: name.startsWith('artwork/') ? 0o644 : 0o600, flag:'wx' });
    }
    for (const name of targets) {
      const target = path.resolve(root, name);
      if (!target.startsWith(root + path.sep)) throw new Error('Restore path escaped the data folder.');
      assertNoSymlinkPath(root, target);
      const backup = path.join(originals, name);
      if (fs.existsSync(target)) {
        fs.mkdirSync(path.dirname(backup), { recursive:true });
        fs.renameSync(target, backup);
        movedOriginals.push({ target, backup });
      }
      fs.renameSync(path.join(staged, name), target);
      installed.push(target);
    }
    success = true;
  } catch (error) {
    for (const target of installed.reverse()) {
      try { fs.rmSync(target, { recursive:true, force:true }); } catch { rollbackFailed = true; }
    }
    for (const item of movedOriginals.reverse()) {
      try {
        fs.mkdirSync(path.dirname(item.target), { recursive:true });
        fs.renameSync(item.backup, item.target);
      } catch { rollbackFailed = true; }
    }
    throw new Error('Restore could not be completed. ' +
      (rollbackFailed ? 'Rollback was incomplete; preserve the restore transaction folder for recovery. ' : 'Previous files were restored. ') +
      error.message);
  } finally {
    // Keep transaction material if rollback was incomplete; otherwise remove temporary copies.
    if (success || movedOriginals.every(item => { try { fs.lstatSync(item.backup); return false; } catch (error) { return error.code === 'ENOENT'; } })) {
      try { fs.rmSync(transaction, { recursive:true, force:true }); } catch {}
    }
  }
  return { restoredFiles: names.length, artworkReplaced: true };
}
module.exports = { applyBackupFiles };
