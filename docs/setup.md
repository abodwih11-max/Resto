# تجهيز البيئة الحقيقية

هذه الخطوات تُنفَّذ مرة واحدة عند تشغيل المنصة على Supabase وVercel (التشغيل الكامل للجمهور في المحطة 9). كل قيمة سرية تبقى في لوحة Vercel أو في ملف `.env.local` على جهازك، ولا تُرفع إلى GitHub أبداً.

## 1. مشروع Supabase

1. أنشئ مشروعاً في [supabase.com](https://supabase.com)، ويفضَّل منطقة Frankfurt (eu-central-1) لأنها الأقرب.
2. طبّق قاعدة البيانات من جهاز فيه Supabase CLI:
   ```bash
   supabase link --project-ref <معرّف المشروع>
   supabase db push          # يطبّق كل ملفات supabase/migrations بالترتيب
   ```
   ثم شغّل محتوى `supabase/seed.sql` مرة واحدة من SQL Editor (الباقة الأساسية).
3. من **Project Settings → API Keys** انسخ مفتاحين: `sb_publishable_...` و`sb_secret_...`. المفتاح السري يتجاوز كل الحمايات، فلا يوضع إلا في متغيرات الخادم.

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

لا يلزم أي إعداد يدوي: الترحيلات تنشئ حاوية الصور `media` (عامة، بصيغة WebP فقط، حتى 2 ميغابايت للملف) وقواعدها، فلا يكتب مطعم إلا في مجلده. والخادم يصغّر كل صورة ويحوّلها قبل حفظها.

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

## 4. حساب مدير المنصة الأول

```bash
npm install
node --env-file=.env.local scripts/create-admin.mjs --email you@example.com --name "اسمك" --username boss
```

السكربت ينشئ الحساب ويطبع كلمة مرور قوية مرة واحدة (أو يستخدم `ADMIN_PASSWORD` إن وضعتها). عند أول دخول من `/login` تطلب المنصة إعداد التحقق بخطوتين: امسح رمز QR بتطبيق مثل Google Authenticator، ثم أدخل الرمز. بعدها كل دخول للوحة المدير يحتاج كلمة المرور ورمز التطبيق.

إن فقدت هاتف التحقق: من لوحة Supabase افتح المستخدم في **Authentication → Users** واحذف عامل الدخول (MFA factor)، ثم ادخل وأعد الإعداد.

## 5. التشغيل على جهازك (للمطور)

```bash
cp .env.example .env.local      # واملأ القيم
supabase start                  # Supabase محلياً (يحتاج Docker)، بالترحيلات والبيانات الأولية
npm run dev                     # http://localhost:3000
```

مع `supabase start` تُطبع المفاتيح المحلية (`supabase status`)، والرسائل المرسلة (مثل رابط استعادة كلمة المرور) تظهر في Mailpit على `http://127.0.0.1:54324`.
