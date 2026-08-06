/*
 * antigravity-bidi — RTL/bidi fix for the Antigravity renderer.
 * Injected into Antigravity's Electron preload script, so it runs in the
 * isolated world with plain DOM access. No app APIs are touched.
 */
(function () {
  'use strict';

  // ponytail: direction is decided by script *dominance*, not by the first
  // strong character (CSS `unicode-bidi: plaintext`), because a line like
  // "Fix the bug وأضف اختبارًا للدالة" must come out RTL. Arabic words are
  // shorter than their Latin equivalents, hence the bias. This is the tuning
  // knob: raise it to make RTL win more often, lower it for the opposite.
  var BIAS = 1.5;

  // Arabic, Hebrew, Syriac, Thaana, Arabic Supplement/Extended + presentation forms.
  var RTL_RE = /[\u0590-\u05FF\u0600-\u06FF\u0700-\u074F\u0750-\u077F\u0780-\u07BF\u07C0-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
  var RTL_G = new RegExp(RTL_RE.source, 'g');
  var LTR_G = /[A-Za-zÀ-ɏ]/g;
  var ATTR = 'data-agrtl';
  var SEL = '[' + ATTR + ']';
  var MAX = 20000; // cap the scan so a huge paste stays O(1)-ish per keystroke

  function hits(re, s) {
    re.lastIndex = 0;
    var m = s.match(re);
    return m ? m.length : 0;
  }

  function isRtl(text) {
    if (!text) return false;
    if (text.length > MAX) text = text.slice(0, MAX);
    if (!RTL_RE.test(text)) return false;
    return hits(RTL_G, text) * BIAS >= hits(LTR_G, text);
  }

  if (typeof window === 'undefined') {
    // Loaded by test.js under Node.
    module.exports = { isRtl: isRtl };
    return;
  }

  var CSS =
    SEL + '{direction:rtl!important}' +
    SEL + ',' + SEL + ' *{unicode-bidi:isolate!important}' +
    '[' + ATTR + '="a"]{text-align:right!important}' +
    SEL + ' pre,' + SEL + ' code,' + SEL + ' kbd,' + SEL + ' samp,' + SEL + ' .monaco-editor{direction:ltr!important;text-align:left!important}';

  // Never re-flow these: code, form controls we handle separately, drawings.
  var SKIP = { PRE: 1, CODE: 1, KBD: 1, SAMP: 1, VAR: 1, SCRIPT: 1, STYLE: 1, TEXTAREA: 1, INPUT: 1, CANVAS: 1, SVG: 1, svg: 1 };

  function cs(el) {
    var v = el.ownerDocument.defaultView;
    return v ? v.getComputedStyle(el) : null;
  }

  function skipped(el) {
    for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (SKIP[n.nodeName]) return true;
      if (n.classList && n.classList.contains('monaco-editor')) return true;
    }
    return false;
  }

  // Climb out of purely inline wrappers (<strong>, <span>) so the whole
  // paragraph flips, but stop at flex/grid items so no UI row gets mirrored.
  function blockOf(el) {
    for (var n = el, i = 0; i < 8 && n.parentElement && n.parentElement.nodeType === 1; i++) {
      var s = cs(n);
      if (!s || s.display !== 'inline') break;
      n = n.parentElement;
    }
    return n;
  }

  function mark(el) {
    var on = el.getAttribute(ATTR);
    if (isRtl(el.textContent)) {
      if (on) return;
      var s = cs(el);
      var a = s && (s.textAlign === 'left' || s.textAlign === 'start');
      el.setAttribute(ATTR, a ? 'a' : '1');
    } else if (on) {
      el.removeAttribute(ATTR);
    }
  }

  function scan(root) {
    if (!root || root.nodeType !== 1 || !root.isConnected || skipped(root)) return;
    var doc = root.ownerDocument;
    var w = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var seen = new Set();
    var n;
    while ((n = w.nextNode())) {
      var p = n.parentElement;
      if (!p) continue;
      var rtl = RTL_RE.test(n.nodeValue);
      var owner = p.closest(SEL);
      if (owner) {
        // Already inside a flipped block — just re-check it (text may have
        // streamed in and changed the balance).
        if (!seen.has(owner)) { seen.add(owner); mark(owner); }
        continue;
      }
      if (!rtl || skipped(p)) continue;
      var b = blockOf(p);
      if (!seen.has(b)) { seen.add(b); mark(b); }
    }
    if (root.hasAttribute(ATTR) && !seen.has(root)) mark(root);
  }

  // --- composer -------------------------------------------------------------
  // Only <textarea>/<input>: their text is a value, not DOM, so the scanner
  // cannot see it. contenteditable composers are handled per block by scan(),
  // which is what keeps an English line inside an Arabic draft left-to-right.
  function fixInput(el) {
    if (!el || el.nodeType !== 1) return;
    if (el.nodeName !== 'TEXTAREA' && el.nodeName !== 'INPUT') return;
    if (el.nodeName === 'INPUT' && !/^(text|search|url|email|)$/i.test(el.type)) return;
    var v = el.value;
    if (isRtl(v)) {
      el.style.setProperty('direction', 'rtl', 'important');
      el.style.setProperty('text-align', 'right', 'important');
    } else {
      el.style.removeProperty('direction');
      el.style.removeProperty('text-align');
    }
  }

  // --- install --------------------------------------------------------------
  function install(doc) {
    if (!doc || doc.__agrtl) return;
    doc.__agrtl = 1;

    var style = doc.createElement('style');
    style.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(style);

    var pending = new Set();
    var queued = false;

    function flush() {
      queued = false;
      var batch = pending;
      pending = new Set();
      if (batch.size > 200) { scan(doc.body); return; } // storm guard
      batch.forEach(scan);
      hookFrames(doc);
    }

    new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var r = records[i];
        var t = r.type === 'characterData' ? r.target.parentElement : r.target;
        if (t && t.nodeType === 1) pending.add(t);
      }
      if (!queued) {
        queued = true;
        (doc.defaultView || window).requestAnimationFrame(flush);
      }
      // attributes are not observed, so our own marks never re-trigger this
    }).observe(doc.body, { childList: true, subtree: true, characterData: true });

    var onInput = function (e) { fixInput(e.target); };
    doc.addEventListener('input', onInput, true);
    doc.addEventListener('focusin', onInput, true);

    scan(doc.body);
    doc.querySelectorAll('textarea,input').forEach(fixInput);
    hookFrames(doc);
  }

  // Same-origin iframes only; the preload does not run in sub-frames and
  // cross-origin ones (plugin://) throw, which is what the catch is for.
  function hookFrames(doc) {
    doc.querySelectorAll('iframe').forEach(function (f) {
      try {
        var d = f.contentDocument;
        if (d && d.body && !d.__agrtl) install(d);
        if (!f.__agrtl) {
          f.__agrtl = 1;
          f.addEventListener('load', function () {
            try { install(f.contentDocument); } catch (e) {}
          });
        }
      } catch (e) {}
    });
  }

  if (window.__agrtl) return;
  window.__agrtl = true;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { install(document); }, { once: true });
  } else {
    install(document);
  }
})();
