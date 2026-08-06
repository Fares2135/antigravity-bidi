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

// --- the real archive, if Antigravity is installed --------------------------
const real = process.platform === 'darwin'
  ? '/Applications/Antigravity.app/Contents/Resources/app.asar'
  : null;
if (real && fs.existsSync(real)) {
  const p = readEntry(readAsar(real), ['dist', 'preload.js']);
  assert.ok(p.includes('contextBridge'), 'preload.js parsed out of the real asar');
}

console.log('ok');
