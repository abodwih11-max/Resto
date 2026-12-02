# قاعدة البيانات والأمان

قاعدة البيانات هي خط الدفاع الأول: العزل بين المطاعم، والأسعار، وحالات الطلب والاشتراك، كلها مفروضة داخل PostgreSQL نفسها، فلا يتجاوزها خطأ في الواجهة ولا اتصال مباشر بالـAPI. وكل قاعدة هنا لها اختبار في `supabase/tests`.

## المخطط (ERD)

```mermaid
erDiagram
  restaurants ||--|{ branches : "فرع رئيسي على الأقل"
  restaurants ||--o{ restaurant_users : "أعضاء بأدوار"
  profiles ||--o{ restaurant_users : ""
  branches |o--o{ restaurant_users : "نطاق اختياري"
  restaurants ||--|| restaurant_branding : ""
  restaurants ||--|| subscriptions : ""
  subscription_plans ||--o{ subscriptions : ""
  restaurants ||--o{ categories : ""
  categories ||--o{ products : ""
  products ||--o{ product_variants : "أحجام"
  products ||--o{ product_images : ""
  products ||--o{ product_addon_groups : ""
  addon_groups ||--o{ product_addon_groups : ""
  addon_groups ||--o{ addons : ""
  branches ||--o{ opening_hours : ""
  branches ||--o{ branch_closures : ""
  branches ||--o{ delivery_zones : ""
  branches ||--o{ orders : ""
  delivery_zones |o--o{ orders : "للتوصيل"
  orders ||--|{ order_items : "نسخة ثابتة"
  order_items ||--o{ order_item_options : "نسخة ثابتة"
  orders ||--|{ order_status_history : "للإضافة فقط"
  subscriptions ||--o{ invoices : ""
  invoices ||--|{ invoice_items : ""
  invoices ||--o{ payments : "للإضافة فقط"
  subscriptions ||--o{ billing_events : "للإضافة فقط"
  restaurants ||--o{ ai_jobs : ""
  ai_jobs ||--o{ ai_job_files : ""

  orders {
    uuid id PK
    uuid restaurant_id FK "composite FK with branch_id"
    uuid branch_id FK
    bigint order_no "unique per restaurant, from 1001"
    text public_token "144-bit, confirmation page"
    uuid client_request_id "unique per restaurant, idempotency"
    text status "7 states"
    numeric total "subtotal - discount + delivery_fee"
  }
  order_items {
    uuid order_id FK
    uuid restaurant_id FK
    uuid branch_id FK
    jsonb product_name "snapshot"
    numeric unit_price "snapshot"
    numeric line_total "(unit + options) x qty"
  }
  payments {
    uuid invoice_id FK
    uuid restaurant_id FK
    text kind "payment or reversal"
    numeric amount "negative for reversal"
    uuid reverses_payment_id "once only"
  }
```

القائمة الكاملة بالأعمدة والقيود في ملفات `supabase/migrations`، وهي المرجع الوحيد للمخطط.

## قواعد البيانات

- **41 جدولاً للنسخة الأولى**: 39 في `public` وجدولان داخليان في `private` (الترقيم وحدود الطلبات).
- **`restaurant_id` في كل جدول يخص مطعماً**، بما فيها الجداول الفرعية، و`branch_id` في كل ما يخص فرعاً: الطلبات وأسطرها وإضافاتها وتاريخها، والساعات والإغلاق والمناطق.
- **مفاتيح مركبة** `(id, restaurant_id)`: ترفض القاعدة منتجاً في قسم مطعم آخر، أو إضافة من مجموعة مطعم آخر، أو طلباً بمنطقة فرع آخر.
- **لا ينتقل سجل بين مطعمين أو فرعين**: يمنعه trigger على كل جدول.
- **المبالغ** `numeric(10,2)`، وتُحسب داخل القاعدة فقط.
- **النصوص المترجمة** حقل JSON بمفاتيح `ar` و`he` و`en`، وتتحقق منه القاعدة.
- **الحذف**: المنيو يُحذف حذفاً ناعماً (`deleted_at`)، والطلبات والمدفوعات لا تُحذف أبداً.

## الصلاحيات (RLS)

| الدور | ما يصل إليه |
| --- | --- |
| زائر (anon) | لا شيء من الجداول. دالتان فقط: `get_storefront` و`get_order_confirmation` |
| صاحب المطعم | كل بيانات مطعمه، والفوترة قراءةً فقط |
| مدير فرع | فرعه فقط: طلباته وساعاته ومناطقه، والمنيو قراءةً |
| موظف طلبات | طلبات فرعه، وإيقاف الطلبات مؤقتاً |
| مسؤول المنيو | المنيو والهوية والذكاء الاصطناعي، بلا طلبات ولا فوترة |
| مدير المنصة | كل شيء، بشرط الدخول بالتحقق بخطوتين (`aal2`) |
| الخادم (service_role) | `place_order` والمهام المجدولة فقط، بعد فحوص الخادم |

الصلاحيات في جدول `role_permissions`، والفحص عبر ثلاث دوال: `restaurant_ids_with` للبيانات على مستوى المطعم (تشترط عضوية على كل المطعم)، و`branch_ids_with` لبيانات الفرع، و`restaurant_ids_any_scope_with` للمنيو المشترك. هذا يسد ثغرة المسودة الأولى، التي كانت تمنح موظف الفرع صلاحية على بيانات المطعم كله حين لا يُمرَّر الفرع.

## الدوال العامة

| الدالة | من يستدعيها | ماذا تفعل |
| --- | --- | --- |
| `get_storefront(slug)` | الزائر | صفحة المطعم: المنشور والظاهر فقط |
| `get_order_confirmation(token)` | الزائر | صفحة التأكيد، بلا رقم الهاتف |
| `place_order(json)` | الخادم فقط | التحقق والتسعير والحفظ، ثم إيصال لرسالة واتساب |
| `set_order_status(id, expected, to, reason)` | موظفو الفرع | تغيير الحالة مع منع التعارض |
| `set_orders_paused(branch, until)` | موظفو الفرع | إيقاف الطلبات حتى 24 ساعة |
| `admin_create_restaurant`، `admin_grant_trial`، `admin_cancel_subscription` | المدير | إنشاء المطعم واشتراكه |
| `admin_issue_invoice`، `admin_void_invoice` | المدير | الفواتير المرقمة |
| `admin_record_payment`، `admin_reverse_payment` | المدير | سجل الدفعات وتصحيحه |

## دورة الطلب

| من | إلى |
| --- | --- |
| جديد `new` | بانتظار التأكيد، مقبول، ملغي |
| بانتظار التأكيد | مقبول، ملغي |
| مقبول | قيد التحضير، ملغي |
| قيد التحضير | جاهز، ملغي |
| جاهز | مكتمل، ملغي |
| مكتمل، ملغي | لا شيء |

الإلغاء يتطلب سبباً، وكل تغيير يُسجَّل باسم من قام به. والطلب «الجديد» الذي لا يُلمس خلال مدة الفرع (6 ساعات افتراضياً) يلغيه النظام كل 10 دقائق.

## دورة الاشتراك

| الحالة | متى | صفحة المطعم |
| --- | --- | --- |
| Pending Payment | عند الإنشاء | نموذج تجريبي، والطلبات للعرض فقط |
| Trial | يمنحها المدير | تعمل |
| Active | عند سداد فاتورة الفترة | تعمل |
| Payment Overdue | اليوم التالي لنهاية الفترة المدفوعة | تعمل |
| Grace Period | بعد 3 أيام تأخير | تعمل |
| Suspended | بعد 7 أيام سماح | متوقفة، والبيانات محفوظة |
| Cancelled | بقرار المدير مع سبب | متوقفة، والبيانات محفوظة |

السداد يعيد المطعم إلى Active فوراً من أي حالة. والفحص اليومي يطبّق كل الخطوات المتأخرة دفعة واحدة إن لم يعمل لفترة.

## الحماية من الطلبات الوهمية

- حد للطلبات الناجحة من الجهاز نفسه (10 كل 10 دقائق)، وحد على مستوى الخادم للمحاولات الفاشلة عبر `consume_rate_limit`.
- 3 طلبات غير مؤكدة كحد أقصى للرقم نفسه خلال ساعتين، وقائمة أرقام محظورة لكل مطعم.
- رقم هاتف بالصيغة الدولية إلزامي، والطلب المكرر بالمعرّف نفسه يعيد الطلب الأول.
- الإلغاء التلقائي يُبقي الإحصاءات نظيفة.

## الاختبارات

`scripts/test-db.sh` يبني قاعدة جديدة، ويطبّق الترحيلات، ويشغّل 198 اختباراً:

| الملف | ماذا يثبت |
| --- | --- |
| `00_meta` | RLS على كل جدول، ولا صلاحية للزائر، و`restaurant_id` في كل جدول مطعم، و`search_path` في كل دالة |
| `01_isolation` | كل دور يرى بياناته فقط، والمفاتيح المركبة ترفض الربط بين المطاعم |
| `02_place_order` | التسعير والتحقق، والنسخة الثابتة، ومنع التكرار، والترقيم، والساعات، والحماية |
| `03_order_status` | الانتقالات المسموحة، وصلاحيات الفروع، والتعارض، والإلغاء التلقائي |
| `04_billing` | صلاحيات المدير، والفواتير، وسجل الدفعات غير القابل للتعديل، ودورة الاشتراك بالتواريخ |
| `05_storefront` | صفحة المطعم وصفحة التأكيد كما يراهما الزائر |
