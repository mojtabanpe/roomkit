# انتشار کنترل‌شدهٔ روم‌کیت

`publish` تصاویر نسخهٔ فعلی `master` و `publish_rollback` تصاویر نسخهٔ
سازگار بازگشت را می‌سازد. خروجی ماتریس برای هر سرویس digest تصویر را
گزارش می‌کند. خروجی کار web نیز digest آرشیو استقرار را دارد. انتشار
تصویر از اعمال نسخه روی سرور جداست. رویداد سبز CI یا اجرای دستی
`release` فقط نسخه‌ای را اعمال می‌کند که از قبل روی سرور تأیید شده است.

## پیش از فعال‌سازی مدل

۱. مدیر سرور `deploy/roomkit-release.py` را با مالکیت root و دسترسی
اجرایی در `/usr/local/sbin/roomkit-release` نصب می‌کند. مسیر اجرایی و
فایل تأییدها خارج از `/opt/roomkit` هستند و همگام‌سازی فایل‌های نسخه
آن‌ها را تغییر نمی‌دهد. سرور به Python 3، Compose و rsync نیاز دارد.
حساب انتشار باید از قبل برای خواندن تصاویر مشخص GHCR مجاز باشد.

۲. کلید CI را به حساب اختصاصی انتشار محدود کنید. ورودی این کلید در
`authorized_keys` باید فقط فرمان اجباری زیر را اجازه دهد. کلید یا مسیر
ورود دیگری برای همین حساب که بتواند shell یا rsync مستقیم اجرا کند از
مسیر انتشار حذف شود. `SSH_KNOWN_HOSTS` باید کلید میزبان را از مسیر
مطمئن مدیر سرور داشته باشد.

```text
restrict,command="/usr/bin/python3 -I /usr/local/sbin/roomkit-release" <کلید عمومی اختصاصی CI>
```

جای قید SSH را با بررسی اتصال تأیید کنید. فرمان خواندنی
`roomkit-release check release <sha>` برای نسخهٔ مصوب پاسخ موفق می‌دهد؛
فرمان مستقیم shell و rsync با همین کلید باید رد شود. این آزمون، مسیر
اجراهای قدیمی GitHub Actions را هم می‌بندد. اپراتورهای دارای دسترسی
مستقیم Docker یا root همین راه‌انداز را برای عملیات عادی اجرا می‌کنند.

۳. پوشهٔ `/etc/roomkit-release` و فایل `approved.json` متعلق به root
باشند و حساب انتشار فقط بتواند فایل را بخواند.
برای مقصد ثابت بازگشت digestهای **API و MCP** را از نتیجهٔ ساخت همان
کامیت بگیرید. برای هر نسخهٔ انتشار، digestهای **API، MCP، web** و
آرشیو را اضافه کنید. ساختار زیر نمونه است و مقادیر داخل زاویه جایگزین
digestهای واقعی می‌شوند.

```json
{
  "37d3f30952b05099bd4233fab2034bd0b3f90bc2": {
    "api": "sha256:<digest تصویری API همان کامیت>",
    "mcp": "sha256:<digest تصویری MCP همان کامیت>"
  },
  "<SHA کامل نسخهٔ مصوب انتشار>": {
    "api": "sha256:<digest API>",
    "mcp": "sha256:<digest MCP>",
    "web": "sha256:<digest web>",
    "bundle": "sha256:<digest آرشیو deploy>"
  }
}
```

مسیر `/var/lib/roomkit-release` را برای وضعیت راه‌انداز بسازید و فایل
خالی `lock` را در آن بگذارید. فقط حساب انتشار باید این مسیر وضعیت را
بنویسد. فایل `.env` پیکربندی برنامه را نگه می‌دارد. مقادیر قدیمی
`API_IMAGE`، `MCP_IMAGE` و `WEB_IMAGE` دیگر ورودی Compose نیستند.
اولین انتشار کنترل‌شده هر دو تصویر بازگشت را پیش از اجرای مهاجرت
می‌کشد و زوج digest را یک‌جا ذخیره می‌کند. تغییر بعدی زوج در فایل
تأییدها خودکار پذیرفته نمی‌شود.

## بازگشت

در گردش‌کار Deploy روی `master` گزینهٔ `rollback` و SHA کامل
`37d3f30952b05099bd4233fab2034bd0b3f90bc2` را وارد کنید. راه‌انداز فقط
API و MCP را از زوج ثابت بازمی‌گرداند. وب و فایل‌های استقرار جاری
باقی می‌مانند. مهاجرت‌های پایگاه داده را برنگردانید. `820f98f` قدیمی
و نسخهٔ ناشناخته پیش از فرمان‌های Docker و همگام‌سازی رد می‌شوند.
دادهٔ ارجاع خصوصی در بازگشت حفظ می‌شود و پس از ارتقای دوباره قابل
مشاهده است.

## آزمون محلی

```bash
python3 -B -m unittest discover -s tools/tests -p test_roomkit_release.py -v
```

آزمون فهرست فرمان‌ها و وضعیت فایل‌ها را برای ورودی ردشده مقایسه
می‌کند. برای زوج آزمایشی معتبر، دو digest، محدودهٔ API/MCP و ترتیب
دریافت زوج پیش از راه‌اندازی بررسی می‌شوند. Docker، رجیستری و SSH
در این آزمون فراخوانی واقعی ندارند. آزمون دسترسی به داده پس از
بازگشت در `apps/mcp-server/recipient-e2e.mjs` قرار دارد.

## انتشار web (nginx داخل image)

تنظیم `real_ip` در `deploy/nginx/roomkit.conf` داخل **image وب** است؛
بعد از pull تصویر web جدید، کانتینر `web` را با همان مسیر `release` بالا
بیاورید. **nginx میزبان** (`roomkit-proxy.conf`) لازم نیست عوض شود اگر
همین حالا `X-Real-IP` را از آدرس واقعی بازدیدکننده به پورت ۸۴۴۳
می‌فرستد.

**Rollback وب:** digest قبلی web در `approved.json`؛ فقط سرویس web.
تنظیم `real_ip` در نسخهٔ قبلی image نبود؛ برگشت به digest قبل از این
تغییر، دوباره همهٔ بازدیدکنندگان را پشت یک IP (مثلاً ۱۷۲.۱۸.۰.۱) به
API می‌برد و سقف حدس رمز اتاق اشتراکی می‌شود.

آزمون زنجیرهٔ دو nginx (پروکسی میزبان → nginx کانتینر):

```bash
bash deploy/nginx/real-ip-chain-test/run.sh
```

## به‌روزرسانی sitemap

هر انتشاری که متن یا ساختار صفحه‌های عمومی را عوض می‌کند، پیش از merge به
`master` تاریخ `lastmod` را در `apps/web/public/sitemap.xml` به‌روز کند:

```bash
node tools/seo/update-sitemap.mjs            # تاریخ امروز (UTC)
node tools/seo/update-sitemap.mjs 2026-12-08 # تاریخ مشخص
node tools/seo/update-sitemap.mjs 2026-12-08 --check  # فقط بررسی
```

صفحهٔ عمومی تازه با `robots: 'index, follow'` باید در sitemap هم بیاید.
آزمون `sitemap.spec.ts` در `apps/web` اگر فهرست sitemap با مسیرهای
قابل‌ایندکس فرق داشته باشد شکست می‌خورد.

## Adtrace `purchase` (شاخه `feat/adtrace-purchase-fix`)

ترتیب انتشار: اول **web** (شامل `deploy/nginx/roomkit.conf` در image؛ مسیر
`/payment/return` باید HTTP 200 + `noindex` بگیرد، نه `@not_found`)، بعد از
تأیید همان مسیر روی محیط هدف، **API** (callback به
`roomkit.ir/payment/return` و `adtrace-receipt`). اگر API زودتر برود، callback
زیبال مشتری را به `/payment/return` می‌فرستد در حالی که وب قدیمی آن صفحه را
ندارد → not-found. وب جدید با API قدیمی بی‌خطر است چون callback قدیمی مستقیم
به پنل tenant می‌رود. میزبان nginx بدون تغییر می‌ماند اگر callback همان
`roomkit.ir` باشد.

```bash
# آزمون محلی مسیر بازگشت (نیاز به باینری nginx در /tmp/nginx-root یا NGINX_BIN)
bash deploy/nginx/payment-return-route-test/run-local.sh
```

بازگشت (معکوس انتشار): اول **API** به digest قبلی (callback دوباره مستقیم
به tenant)؛ سپس **web**. بازگشت تنها web همان گیر not-found را برای پرداخت‌های
در جریان برمی‌گرداند. مهاجرت DB لازم نیست (dedupe فعلاً `localStorage` در
مرورگر).
