# antigravity-bidi

دعم العربية (RTL) لتطبيق **Google Antigravity**: رسائل المحادثة تُعرض من اليمين إلى اليسار،
والنص المختلط عربي/إنجليزي يظهر بشكل صحيح في المحادثة وفي مربع الكتابة.

Arabic / Hebrew / Persian RTL support for Google Antigravity — right-to-left chat messages
and correct bidirectional text in the composer. Zero dependencies, ~190 lines injected at runtime.

## الاستخدام · Usage

```bash
npx antigravity-bidi              # تركيب التعديل
npx antigravity-bidi --status     # عرض الحالة
npx antigravity-bidi --restore    # التراجع
npx antigravity-bidi --app "/path/to/Antigravity.app"
```

ثم أعد تشغيل Antigravity. أعد تنفيذ الأمر بعد كل تحديث للتطبيق (التحديث يستبدل الملف المعدَّل).

Restart Antigravity afterwards, and re-run after every app update — the updater replaces
the patched file.

> **أغلق Antigravity تمامًا قبل التنفيذ.** التطبيق يُبقي `app.asar` مربوطًا في الذاكرة،
> فيفشل التعديل حتى لو كنت أدمن. أغلق النافذة ثم أنهِ التطبيق من شريط المهام (Windows:
> كليك يمين على أيقونة الـ tray > Quit، وتفقّد Task Manager) أو من الـ Dock بـ Cmd+Q على macOS.
>
> **Quit Antigravity completely first** — it keeps `app.asar` memory-mapped, so the patch
> fails even as Administrator. Closing the window is not enough; quit it from the tray/Dock.

## كيف يعمل · How it works

Antigravity تطبيق Electron وواجهته تُخدَّم من خادم محلي، فلا يوجد فيه نظام إضافات
يمكن الاعتماد عليه. لذلك تقوم الأداة بحقن سكربت صغير في `dist/preload.js` داخل
`app.asar`. السكربت يعمل في العالم المعزول (isolated world) ولا يلمس أي واجهة برمجية
للتطبيق — فقط DOM.

Antigravity is an Electron app whose UI is served from a local server, so there is no
extension API to hook into. This tool injects a small script into `dist/preload.js` inside
`app.asar`. It runs in the isolated world and touches nothing but the DOM.

- `Resources/app.asar` يُنسخ احتياطيًا إلى `app.asar.antigravity-bidi-backup` قبل أي تعديل.
- الأداة تتحقق من أن الملف الناتج صالح نحويًا قبل كتابته.
- `EnableEmbeddedAsarIntegrityValidation` معطّل في هذا التطبيق، لذا التعديل لا يمنع الإقلاع.
  لكنه يُبطل توقيع Apple للحزمة؛ التطبيق يعمل عادةً، وللتراجع الكامل استخدم `--restore`.

## قواعد الاتجاه · Direction rules

| الحالة | النتيجة |
|---|---|
| فقرة عربية | RTL |
| `Fix the bug وأضف اختبارًا للدالة` | RTL — الاتجاه يُحدَّد بغلبة الأحرف لا بأول حرف |
| فقرة إنجليزية فيها كلمة عربية واحدة | LTR، والكلمة العربية تظهر صحيحة داخلها |
| كتل الكود `<pre>` `<code>` ومحرر Monaco | LTR دائمًا |
| مربع الكتابة | يتبدّل حسب ما تكتبه، مع بقاء الإنجليزية LTR داخل السطر |

الاتجاه يُطبَّق على أصغر كتلة نصية تحتوي النص فقط — لا على `body` ولا على حاويات
flex/grid — حتى لا تنقلب الأيقونات ولا تتغير هيكلة الواجهة.

معامل الضبط `BIAS` في أعلى `rtl.js` (الافتراضي `1.5`) يحدد ميل القرار نحو RTL.

Direction is decided by **script dominance**, not by the first strong character
(`unicode-bidi: plaintext`), which is what makes an English-opening sentence with an Arabic
body come out RTL. Only the smallest text block is flipped — never `body`, never a
flex/grid container — so no icon row gets mirrored.

## الأداء · Performance

مراقب `MutationObserver` واحد، تُجمَّع تغييراته في إطار عرض واحد (`requestAnimationFrame`)،
ويفحص العناصر المتغيرة فقط لا المستند كامل. لا CSS عام، لا polling، لا تبعيات.

One `MutationObserver`, batched into a single animation frame, scanning only the mutated
elements. No global CSS, no polling, no dependencies.

## المنصات · Platforms

macOS · Windows · Linux. المسارات تُكتشف تلقائيًا، أو مرّرها بـ `--app`.

## الاختبار · Tests

```bash
npm test                 # منطق تحديد الاتجاه + قراءة/كتابة app.asar
open domtest.html        # 21 فحصًا لسلوك DOM حقيقي في المتصفح
```

## الترخيص · License

MIT
