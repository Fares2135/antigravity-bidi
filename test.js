'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isRtl } = require('./rtl.js');
const { readAsar, writeAsar, readEntry, replaceEntry } = require('./cli.js');

// --- direction heuristic ----------------------------------------------------
assert.equal(isRtl('مرحبا كيف حالك'), true);
assert.equal(isRtl('hello world'), false);
assert.equal(isRtl(''), false);
assert.equal(isRtl('```js\nconst x = 1;\n```'), false);
// English first, Arabic body -> still RTL (the whole point of the bias).
assert.equal(isRtl('Fix the bug وأضف اختبارًا للدالة الجديدة'), true);
// Mostly English with one Arabic word -> stays LTR.
assert.equal(isRtl('Please refactor this function and rename it: مرحبا'), false);
// Arabic sentence carrying a long identifier -> still RTL.
assert.equal(isRtl('استخدم الدالة calculateTotal هنا في الملف'), true);
assert.equal(isRtl('שלום עולם'), true);

// --- asar round-trip + entry replacement ------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agrtl-'));
const file = path.join(dir, 'app.asar');
const body = Buffer.from('AAAABBBBBBCC');
writeAsar(file, {
  header: { files: { dist: { files: {
    'preload.js': { offset: '0', size: 4 },
    'main.js': { offset: '4', size: 6, integrity: { hash: 'x' } },
  } } } },
  body,
});

let a = readAsar(file);
assert.equal(readEntry(a, ['dist', 'preload.js']), 'AAAA');
assert.equal(readEntry(a, ['dist', 'main.js']), 'BBBBBB');

replaceEntry(a, ['dist', 'preload.js'], 'AAAA// injected');
writeAsar(file, a);
a = readAsar(file);
assert.equal(readEntry(a, ['dist', 'preload.js']), 'AAAA// injected');
assert.equal(readEntry(a, ['dist', 'main.js']), 'BBBBBB', 'other entries must survive');
assert.throws(() => readEntry(a, ['dist', 'nope.js']));
fs.rmSync(dir, { recursive: true, force: true });

// --- re-patching works even with no backup, and never double-injects --------
{
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agbidi-'));
  const f = path.join(d, 'app.asar');
  const cli = [path.join(__dirname, 'cli.js'), '--app', f];
  const run = require('child_process').spawnSync;
  writeAsar(f, {
    header: { files: { dist: { files: { 'preload.js': { offset: '0', size: 11 } } } } },
    body: Buffer.from('const a = 1;'),
  });
  assert.equal(run(process.execPath, cli).status, 0);
  fs.unlinkSync(f + '.antigravity-bidi-backup'); // simulate a lost backup
  assert.equal(run(process.execPath, cli).status, 0, 're-patch survives a missing backup');
  const p = readEntry(readAsar(f), ['dist', 'preload.js']);
  assert.equal(p.split('>>> antigravity-bidi').length - 1, 1, 'exactly one injected block');
  assert.ok(p.startsWith('const a = 1'), 'original preload preserved');
  new Function(p); // still parses
  fs.rmSync(d, { recursive: true, force: true });
}

// --- a locked/unwritable archive must not read as "run as Administrator" ----
// (the app keeps app.asar mapped while it runs, which is the real cause)
if (process.getuid && process.getuid() !== 0) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agbidi-'));
  const f = path.join(d, 'app.asar');
  fs.copyFileSync(path.join(__dirname, 'package.json'), f); // contents irrelevant
  fs.chmodSync(f, 0o444);
  const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'cli.js'), '--app', f]);
  const err = r.stderr.toString();
  assert.ok(r.status === 1, 'unwritable archive exits non-zero');
  assert.ok(/Quit Antigravity completely/.test(err), 'names the real cause:\n' + err);
  assert.ok(!fs.existsSync(f + '.antigravity-bidi-backup'), 'no backup left behind on failure');
  fs.rmSync(d, { recursive: true, force: true });
}

// --- the real archive, if Antigravity is installed --------------------------
const real = process.platform === 'darwin'
  ? '/Applications/Antigravity.app/Contents/Resources/app.asar'
  : null;
if (real && fs.existsSync(real)) {
  const p = readEntry(readAsar(real), ['dist', 'preload.js']);
  assert.ok(p.includes('contextBridge'), 'preload.js parsed out of the real asar');
}

console.log('ok');
