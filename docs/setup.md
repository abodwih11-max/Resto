# تجهيز البيئة الحقيقية

هذه الخطوات تُنفَّذ مرة واحدة عند تشغيل المنصة على Supabase وVercel (التشغيل الكامل للجمهور في المحطة 9). كل قيمة سرية تبقى في لوحة Vercel أو في ملف `.env.local` على جهازك، ولا تُرفع إلى GitHub أبداً.

## 1. مشروع Supabase

1. أنشئ مشروعاً في [supabase.com](https://supabase.com)، ويفضَّل منطقة Frankfurt (eu-central-1) لأنها الأقرب.
2. **فعّل Cron قبل تطبيق القاعدة**: من **Integrations → Cron** فعّل `pg_cron`. الترحيلات تجدول المهام التي تعمل وحدها (الإلغاء الآلي للطلبات كل 10 دقائق، والفوترة وحالات الاشتراك كل ليلة، والتنظيف)، ولا تستطيع جدولتها إن لم يكن Cron مفعّلاً. وإن فعّلته بعد تطبيق القاعدة، شغّل مرة واحدة من **SQL Editor**: `select private.schedule_jobs();` ويجب أن تعيد 4.
3. طبّق قاعدة البيانات من جهاز فيه Supabase CLI:
   ```bash
   supabase link --project-ref <معرّف المشروع>
   supabase db push          # يطبّق كل ملفات supabase/migrations بالترتيب
   ```
   ثم شغّل محتوى `supabase/seed.sql` مرة واحدة من SQL Editor (الباقة الأساسية).
4. من **Project Settings → API Keys** انسخ مفتاحين: `sb_publishable_...` و`sb_secret_...`. المفتاح السري يتجاوز كل الحمايات، فلا يوضع إلا في متغيرات الخادم.

## 2. إعدادات الدخول (Authentication)

هذه الإعدادات تطابق `supabase/config.toml` الذي تعمل به الاختبارات:

| المكان في لوحة Supabase | القيمة |
| --- | --- |
| Authentication → Sign In / Providers | **إيقاف** «Allow new users to sign up» (الحسابات ينشئها المدير فقط) |
| Authentication → Sign In / Providers → Email | **إبقاء** «Enable Email provider» مفعّلاً: إيقافه يمنع كل دخول بكلمة المرور، حتى للمدير |
| Authentication → Sign In / Providers → Email | «Confirm email» يمكن تركه كما هو: الحسابات التي ينشئها المدير تُنشأ مؤكدة |
| Authentication → Passwords | الحد الأدنى 10 أحرف، ويشترط حروفاً وأرقاماً |
| Authentication → Multi-Factor | تفعيل TOTP (تطبيق المصادقة)، وهو إلزامي لمدير المنصة |
| Authentication → URL Configuration | Site URL = عنوان المنصة (مثل `https://platform.com`)، وأضف `https://platform.com/**` إلى Redirect URLs |
| Authentication → Emails → Reset Password | انسخ محتوى `supabase/templates/recovery.html` كما هو |
| Authentication → Emails → SMTP Settings | خادم بريد خاص (Resend) قبل الإطلاق؛ بريد Supabase المجاني محدود جداً |
| Authentication → Rate Limits | ارفع حد «sign-ins» (مثلاً 300 كل 5 دقائق): كل عمليات الدخول تمر من خادمنا بعنوان واحد، والتطبيق يطبّق حدوده الخاصة لكل حساب |

## التخزين (Storage)

لا يلزم أي إعداد يدوي: الترحيلات تنشئ حاوية الصور `media` (عامة، بصيغة WebP فقط، حتى 2 ميغابايت للملف) وقواعدها، فلا يكتب مطعم إلا في مجلده. والخادم يصغّر كل صورة ويحوّلها قبل حفظها. وتنشئ أيضاً حاوية `billing` **الخاصة** لإيصالات الدفع (WebP أو PDF)، ولا يفتحها إلا مدير المنصة.

## 3. متغيرات البيئة (Vercel، أو `.env.local` محلياً)

انسخ `.env.example` واملأ:

| المتغير | القيمة |
| --- | --- |
| `NEXT_PUBLIC_PLATFORM_NAME` | اسم المنصة الذي ستختاره |
| `NEXT_PUBLIC_SITE_URL` | عنوان المنصة، مثل `https://platform.com` |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<المعرّف>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` |
| `SUPABASE_SECRET_KEY` | `sb_secret_...` (سري، للخادم فقط) |
| `IP_HASH_SECRET` | نص عشوائي طويل (`openssl rand -hex 32`)، سري |
| `PLATFORM_TIME_ZONE` | `Asia/Jerusalem` أو `Asia/Hebron` |
| `RESEND_API_KEY` | مفتاح الإرسال من Resend (الخطوة 4)، سري |
| `MAIL_FROM` | المرسل، مثل `Resto <billing@mail.platform.com>` من نطاق موثَّق في Resend |
| `CRON_SECRET` | نص عشوائي طويل (`openssl rand -hex 32`)، سري |

## 4. البريد والتنبيهات (Resend)

رسائل الاشتراك (التذكير بالتجديد، التأخر، التعليق، استلام الدفعة…) وطلبات الدعم تصل بالبريد عبر [Resend](https://resend.com):

1. أنشئ حساباً، ومن **Domains** أضف نطاق المنصة أو نطاقاً فرعياً له (مثل `mail.platform.com`)، وأضف سجلات DNS التي يعرضها حتى تصبح حالته «Verified».
2. من **API Keys** أنشئ مفتاحاً بصلاحية الإرسال فقط (Sending access)، وضعه في `RESEND_API_KEY`، وضع عنوان المرسل من النطاق نفسه في `MAIL_FROM`.
3. ضع `CRON_SECRET` في Vercel ثم انشر من جديد: يرسله Vercel وحده مع المهمة الصباحية المعرّفة في `vercel.json` (مرة كل يوم بين 05:00 و06:00 بتوقيت UTC)، وهي ترسل ما وضعته قاعدة البيانات في قائمة الانتظار ليلاً وتعيد المحاولة لما تعثّر. وترى تشغيلها في Vercel من **Observability → Schedules → Cron Jobs → View Logs**. أما رسائل عمليات المدير وطلبات الدعم فتُرسل فوراً.
4. من لوحة المنصة، صفحة **الإعدادات**: اكتب «تعليمات الدفع» (رقم الحساب، طرق الدفع المقبولة) التي تظهر في رسائل الدفع وصفحة الاشتراك، و«بريد تنبيهات الإدارة» الذي تصلك عليه نسخ الأحداث المهمة وطلبات الدعم (وإن تركته فارغاً تصل إلى كل مديري المنصة)، ونسبة الضريبة.

بدون `RESEND_API_KEY` و`MAIL_FROM` لا يُرسل شيء: تبقى الرسائل «بالانتظار» في صفحة الفوترة، وما مضى عليه أكثر من 3 أيام لا يُرسل بعد ذلك. ويمكن استعمال حساب Resend نفسه في إعداد SMTP لرسائل الدخول في Supabase (الجدول أعلاه).

## 5. حساب مدير المنصة الأول

```bash
npm install
node --env-file=.env.local scripts/create-admin.mjs --email you@example.com --name "اسمك" --username boss
```

السكربت ينشئ الحساب ويطبع كلمة مرور قوية مرة واحدة (أو يستخدم `ADMIN_PASSWORD` إن وضعتها). عند أول دخول من `/login` تطلب المنصة إعداد التحقق بخطوتين: امسح رمز QR بتطبيق مثل Google Authenticator، ثم أدخل الرمز. بعدها كل دخول للوحة المدير يحتاج كلمة المرور ورمز التطبيق.

إن فقدت هاتف التحقق: من لوحة Supabase افتح المستخدم في **Authentication → Users** واحذف عامل الدخول (MFA factor)، ثم ادخل وأعد الإعداد.

## 6. التشغيل على جهازك (للمطور)

```bash
cp .env.example .env.local      # واملأ القيم
supabase start                  # Supabase محلياً (يحتاج Docker)، بالترحيلات والبيانات الأولية
npm run dev                     # http://localhost:3000
```

مع `supabase start` تُطبع المفاتيح المحلية (`supabase status`)، والرسائل المرسلة (مثل رابط استعادة كلمة المرور) تظهر في Mailpit على `http://127.0.0.1:54324`.
