#!/usr/bin/env node
'use strict';
/*
 * antigravity-bidi — patch/restore Antigravity's Electron preload so Arabic
 * (and other RTL scripts) render right-to-left in chat and in the composer.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const VERSION = require('./package.json').version;
const MARK = '>>> antigravity-bidi';
const ENTRY = ['dist', 'preload.js'];
const BACKUP = '.antigravity-bidi-backup';
const LOCKED = { EACCES: 1, EPERM: 1, EBUSY: 1, ETXTBSY: 1 };

// --- asar (Electron archive) read/write, no dependencies --------------------
// Format: [u32 = 4][u32 headerSize][u32 jsonPickle][u32 jsonLen][json][pad][body]
function readAsar(file) {
  const buf = fs.readFileSync(file);
  const headerSize = buf.readUInt32LE(4);
  const jsonLen = buf.readUInt32LE(12);
  const header = JSON.parse(buf.subarray(16, 16 + jsonLen).toString('utf8'));
  return { header, body: buf.subarray(8 + headerSize) };
}

function writeAsar(file, { header, body }) {
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const pad = Buffer.alloc((4 - (json.length % 4)) % 4);
  const sizes = Buffer.alloc(16);
  sizes.writeUInt32LE(4, 0);
  sizes.writeUInt32LE(json.length + pad.length + 8, 4);
  sizes.writeUInt32LE(json.length + pad.length + 4, 8);
  sizes.writeUInt32LE(json.length, 12);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, Buffer.concat([sizes, json, pad, body]));
  // Windows hands out EPERM/EBUSY when an antivirus or the search indexer is
  // still holding the file it just saw appear, so give the rename a few tries.
  for (let i = 0; ; i++) {
    try { return fs.renameSync(tmp, file); } catch (e) {
      if (i >= 4 || !LOCKED[e.code]) {
        try { fs.unlinkSync(tmp); } catch (_) {}
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
}

// The app keeps app.asar memory-mapped while it runs, so on Windows every
// write to it fails — as a permission error, which it is not. Find that out
// before touching anything, and say the useful thing instead.
function ensureWritable(file) {
  try {
    fs.closeSync(fs.openSync(file, 'r+'));
  } catch (e) {
    if (!LOCKED[e.code]) throw e;
    failLocked(file);
  }
}

function failLocked(file) {
  fail('cannot write ' + file + '\n\n' +
      'Quit Antigravity completely first: close the window, then quit it from the\n' +
      (process.platform === 'darwin'
        ? 'menu bar / Dock (Cmd+Q) — closing the window alone leaves it running.\n' +
          'If it still fails: sudo npx antigravity-bidi'
      : 'system tray (right-click > Quit) — closing the window alone leaves it running.\n' +
        'Check Task Manager for any remaining "Antigravity" process.\n' +
        'If it still fails, run the terminal as Administrator.'));
}

function entryOf(header, parts) {
  let node = header;
  for (const p of parts) {
    node = node.files && node.files[p];
    if (!node) throw new Error('not found in archive: ' + parts.join('/'));
  }
  return node;
}

function readEntry(asar, parts) {
  const e = entryOf(asar.header, parts);
  return asar.body.subarray(Number(e.offset), Number(e.offset) + e.size).toString('utf8');
}

function replaceEntry(asar, parts, text) {
  const e = entryOf(asar.header, parts);
  const data = Buffer.from(text, 'utf8');
  e.offset = String(asar.body.length);
  e.size = data.length;
  delete e.integrity; // recomputing it is pointless: the fuse is off
  // ponytail: the old bytes stay as dead space (a few KB) instead of
  // rewriting every offset in the archive.
  asar.body = Buffer.concat([asar.body, data]);
}

// --- locating the app -------------------------------------------------------
function candidates() {
  const home = os.homedir();
  const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  if (process.platform === 'darwin') {
    return ['/Applications/Antigravity.app', '/Applications/Antigravity IDE.app',
      path.join(home, 'Applications', 'Antigravity.app'),
      path.join(home, 'Applications', 'Antigravity IDE.app')];
  }
  if (process.platform === 'win32') {
    return [path.join(local, 'Programs', 'Antigravity'),
      path.join(local, 'Programs', 'Antigravity IDE'),
      'C:\\Program Files\\Antigravity', 'C:\\Program Files\\Antigravity IDE'];
  }
  return ['/opt/Antigravity', '/usr/share/antigravity', '/usr/lib/antigravity',
    path.join(home, '.local', 'share', 'antigravity-ide')];
}

// Accepts an .app bundle, an install dir, or the app.asar itself.
function resolveAsar(input) {
  const tries = [input, path.join(input, 'Contents', 'Resources', 'app.asar'),
    path.join(input, 'resources', 'app.asar'), path.join(input, 'app.asar')];
  for (const t of tries) {
    if (fs.existsSync(t) && fs.statSync(t).isFile()) return t;
  }
  return null;
}

function findAsar(override) {
  if (override) {
    const p = resolveAsar(path.resolve(override));
    if (!p) fail('no app.asar under ' + override);
    return p;
  }
  const found = candidates().map(resolveAsar).filter(Boolean);
  if (!found.length) {
    fail('Antigravity not found. Pass the path explicitly:\n' +
      '  npx antigravity-bidi --app "/Applications/Antigravity.app"');
  }
  return found[0];
}

// --- commands ---------------------------------------------------------------
function payload() {
  const src = fs.readFileSync(path.join(__dirname, 'rtl.js'), 'utf8');
  return '\n/* ' + MARK + ' v' + VERSION + ' */\ntry {\n' + src +
    '\n} catch (e) { console.error("[antigravity-bidi]", e); }\n/* <<< antigravity-bidi <<< */\n';
}

function patch(asarPath) {
  ensureWritable(asarPath);
  const backup = asarPath + BACKUP;
  const asar = readAsar(asarPath);
  const preload = readEntry(asar, ENTRY);

  if (preload.includes(MARK)) {
    // Re-patching: the backup is only for --restore, so a missing one must not
    // stop us. Our block is always appended last and delimited, so cutting at
    // the marker recovers the original preload on its own.
    if (!fs.existsSync(backup)) console.warn('warning: backup missing, --restore will not work');
  } else {
    // Pristine app (fresh install, or after an auto-update): snapshot it.
    fs.copyFileSync(asarPath, backup);
  }

  const patched = preload.split('\n/* ' + MARK)[0] + payload();
  // A preload that does not parse takes every contextBridge API down with it,
  // so never write one out.
  new Function(patched); // eslint-disable-line no-new-func
  replaceEntry(asar, ENTRY, patched);
  writeAsar(asarPath, asar);
  console.log('patched  ' + asarPath);
  console.log('backup   ' + backup);
  console.log('\nRestart Antigravity to apply. Re-run this after an app update.');
}

function restore(asarPath) {
  const backup = asarPath + BACKUP;
  if (!fs.existsSync(backup)) fail('no backup next to ' + asarPath);
  ensureWritable(asarPath);
  fs.copyFileSync(backup, asarPath);
  fs.unlinkSync(backup);
  console.log('restored ' + asarPath);
}

function status(asarPath) {
  const preload = readEntry(readAsar(asarPath), ENTRY);
  const m = preload.match(/>>> antigravity-bidi v([\d.]+)/);
  console.log(asarPath);
  console.log(m ? 'patched, v' + m[1] + (m[1] === VERSION ? '' : ' (this tool is v' + VERSION + ')') : 'not patched');
}

function fail(msg) {
  console.error('antigravity-bidi: ' + msg);
  process.exit(1);
}

function main(argv) {
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log('antigravity-bidi v' + VERSION + '\n\n' +
      '  npx antigravity-bidi              patch the installed app\n' +
      '  npx antigravity-bidi --restore    undo the patch\n' +
      '  npx antigravity-bidi --status     show patch state\n' +
      '  npx antigravity-bidi --app <path> point at a specific install\n');
    return;
  }
  const i = argv.indexOf('--app');
  const asarPath = findAsar(i >= 0 ? argv[i + 1] : null);
  try {
    if (argv.includes('--restore')) restore(asarPath);
    else if (argv.includes('--status')) status(asarPath);
    else patch(asarPath);
  } catch (e) {
    if (LOCKED[e.code]) failLocked(asarPath);
    fail(e.message);
  }
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { readAsar, writeAsar, readEntry, replaceEntry, resolveAsar };
