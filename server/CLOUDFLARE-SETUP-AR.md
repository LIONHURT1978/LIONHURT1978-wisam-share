# WISAM SHARE Cloudflare Worker

هذا المجلد هو جذر النشر في Cloudflare Workers Builds.

## إعداد مرة واحدة من لوحة Cloudflare

1. افتح Workers & Pages ثم Create application ثم GitHub.
2. اربط حساب GitHub واختر المستودع `LIONHURT1978/LIONHURT1978-wisam-share` والفرع `main`.
3. في إعدادات المشروع اجعل **Root directory** = `server`، واترك Build command فارغاً، واجعل Deploy command = `npx wrangler deploy`.
4. اسم Worker يجب أن يكون `wisam-share-signal` تماماً.
5. أنشئ D1 database باسم `wisam-share-users`، ثم انسخ Database ID وأرسله لي حتى أضعه في `wrangler.toml`.
6. افتح قاعدة D1 ثم Console/SQL، والصق محتوى `schema.sql` ونفّذه. الملف الآن ينشئ جدول الحسابات وجدول طلبات الإرسال المؤجلة؛ تشغيله مرة أخرى لا يحذف الحسابات الموجودة.
7. بعد أول نشر ناجح، افتح Worker > Settings > Variables and Secrets وأضف secret باسم `AUTH_SECRET` وقيمة عشوائية طويلة (48 بايت على الأقل). لا ترسل القيمة لأحد.

بعد إكمال الخطوات 1-4، سيبدأ Cloudflare ببناء المشروع من GitHub. لا يمكن أن يكتمل النشر قبل وضع Database ID الصحيح وإنشاء D1 secret.

## التحقق

بعد النشر افتح `https://اسم-worker.اسم-حسابك.workers.dev/health` ويجب أن ترى JSON يحتوي `ok: true`.

تفاصيل إعداد Cloudflare Git integration: https://developers.cloudflare.com/workers/ci-cd/builds/
تفاصيل D1: https://developers.cloudflare.com/d1/get-started/
\n\n## الإرسال المؤجل والجماعي\n\nيُخزّن الخادم بيانات طلب الإرسال فقط (المستلمون وأسماء الملفات وأحجامها وحالة الطلب)، ولا يخزن محتوى الملفات. عند اتصال المستلم تظهر له الطلبات المعلقة ويستطيع قبولها أو رفضها. يجب أن يبقى الملف الأصلي متاحاً على جهاز المرسل وأن يعاود الاتصال حتى يبدأ النقل. يمكن تحديد عدة مستلمين، وينشأ طلب مستقل لكل مستلم.\n