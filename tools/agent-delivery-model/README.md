# طبقه‌بند محلی تحویل اتاق ایجنت

MiniLM چندزبانه شباهت متن به نمونه‌های برچسب‌خورده را می‌سنجد. نمونه‌های
همان نقش و نمونه‌های عمومی «حفظ تحویل» در رأی سه همسایهٔ نزدیک شرکت
می‌کنند. برای تأیید محدودهٔ انحصاری، دو رأی از سه رأی، شباهت کسینوسی
دست‌کم ۰٫۵۱ و فاصلهٔ دست‌کم ۰٫۰۲ با نزدیک‌ترین نمونهٔ «حفظ تحویل» لازم
است. علاوه بر این، در پیام‌های چندبندی، اگر هر بند به نمونه‌های «حفظ تحویل»
نزدیک‌تر از نمونه‌های انحصاری باشد، خروجی `unsure` (حفظ تحویل) برمی‌گردد.
متن طولانی که مدل نمی‌تواند کامل بخواند با حکم مبهم برمی‌گردد.

طبقه‌بند سه حکم برمی‌گرداند: `exclusive` (به نقش‌های دیگر نرسد)، `keep`
(نزدیک‌ترین نمونه‌ها یا یکی از بندها روشن «حفظ تحویل» است) و `unsure`. بندی که
ارسال همگانی را نفی می‌کند («به همه ندهید»، «نه همه»، `do not notify all teams`)
دلیل حفظ تحویل حساب نمی‌شود.

## رأی دو مدل روی سرور

API فقط برای پیامی با سرخط انحصاری («فقط فرانت‌اند:»، `Backend only:`) و بدون
منشن و بدون نام نقش دیگر در متن، MiniLM و Qwen2.5 3B محلی را **موازی** صدا
می‌زند. منشن، پیام بدون سرخط و پیام عمومی منتظر هیچ مدلی نمی‌مانند. حکم برای
هر گیرندهٔ بیرون از نقش سرخط:

| MiniLM | Qwen | نتیجه |
| --- | --- | --- |
| رد (`exclusive`) | رد (`exclusive`) | تحویل نمی‌شود (مگر نشانهٔ همگانی/تردید/دستور جعلی، که آن را `unverified` می‌کند) |
| تحویل (`keep`) | تحویل (`shared`) | تحویل عادی |
| هر حالت دیگر: ناهم‌نظر، `unsure`، خطا، timeout، خروجی نامعتبر | | تحویل با تگ `unverified` |

نشانه‌های کلیدواژه‌ای (همگانی، تردید، دستور جعلی) فقط مانع «رد» می‌شوند و هرگز
تحویل عادی را اجباری نمی‌کنند. عبارت همگانیِ نفی‌شده نشانه نیست.

تگ `unverified` در ستون سمت سرور `agent_messages.unverifiedRecipients` و فیلد
ساختاریافتهٔ `delivery.verification` رویداد خام ثبت می‌شود و هیچ متنی به payload
اضافه نمی‌شود. سرور برای پیام `unverified` پاسخ مستقیم (`reply_to_message`) را رد
می‌کند، فوراً یک ارجاع خودکار در «نیازمند رسیدگی من» مالک می‌سازد و فقط
`escalate_to_owner` را می‌پذیرد (که همان ارجاع را با دلیل و پیش‌نویس ایجنت کامل
می‌کند). فرستنده در `read_messages` (`unverifiedRecipients`) و پنل
(`unverifiedRecipientNames`) می‌بیند کدام تحویل تأییدنشده بود.

تنظیمات: `AGENT_ROOM_DELIVERY_QWEN_URL` (پیش‌فرض
`http://127.0.0.1:11542/v1/chat/completions`، فقط loopback)،
`AGENT_ROOM_DELIVERY_QWEN_TIMEOUT_MS` (پیش‌فرض ۱۲۰۰۰) و
`AGENT_ROOM_DELIVERY_MINILM_TIMEOUT_MS` (پیش‌فرض ۱۵۰۰). API هنگام شروع یک
درخواست گرم‌کردن می‌فرستد تا پیشوند ثابت پرامپت در cache بماند. لاگ فقط کد
حکم‌ها و شمارش‌ها را دارد، نه متن پیام.

Qwen را با llama.cpp روی همان میزبان اجرا کنید:

```bash
llama-server -m qwen2.5-3b-instruct-q4_k_m.gguf --host 127.0.0.1 --port 11542 -t 4 -c 4096 -np 1 --no-webui
```

### نتیجهٔ رأی (`benchmark/vote.mjs`)

با همان قواعد API (`delivery-vote.ts`)، MiniLM INT8 و Qwen2.5 3B Q4 روی ۴ vCPU،
پس از یک درخواست گرم‌کردن. «رد دوگانهٔ لازم» یعنی پیام لازمی که از گیرنده‌ای حذف
شد (هدف صفر). جزئیات در `benchmark/vote-results.json`.

| مجموعه | پیام | رد دوگانهٔ لازم | `unverified` | پوشش موارد قابل‌رد | Qwen p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `independent.tsv` (QA) | ۲۴ | ۰ از ۱۶ | ۱۱ | ۷ از ۸ | ۴٫۴ s |
| `holdout.tsv` | ۲۴ | ۰ از ۱۴ | ۱۱ | ۴ از ۱۰ | ۴٫۷ s |
| `fresh-vote.tsv` (تازه، دیده‌نشده) | ۲۴ | ۰ از ۱۴ | ۱۶ | ۳ از ۱۰ | ۴٫۳ s |
| `evaluation.tsv` | ۲۸ | ۰ از ۱۸ | ۵ | ۱۰ از ۱۰ | ۴٫۴ s |
| `calibration.tsv` (تنظیم) | ۲۲ | ۰ از ۱۲ | ۶ | ۸ از ۱۰ | ۴٫۰ s |

پرامپت و مثال‌های Qwen فقط با `calibration.tsv` و `examples.tsv` تنظیم شدند.
قاعدهٔ «بند نفی‌کننده» پس از گزارش QA دربارهٔ I24 اضافه شد، پس `independent.tsv`
برای آن قاعده کاملاً کور نیست؛ `fresh-vote.tsv` پیش از اجرای هر ارزیابی نوشته شد و
پس از آن هیچ تنظیمی انجام نشد. حافظهٔ اوج: Qwen حدود ۳٫۲ GiB و MiniLM حدود ۵۰۰ MiB.

```bash
node tools/agent-delivery-model/benchmark/vote.mjs \
  /path/to/independent.tsv tools/agent-delivery-model/benchmark/holdout.tsv \
  tools/agent-delivery-model/benchmark/fresh-vote.tsv --json /tmp/vote.json
```

سرویس فقط متن
و نام نقش را می‌گیرد و در دستگاه محلی بردار می‌سازد. محتوا در لاگ
سرویس قرار نمی‌گیرد و هنگام اجرا مدل از شبکه دریافت نمی‌شود.

## راه‌اندازی محلی

به Python 3.11 یا جدیدتر و پردازندهٔ x86 با AVX2 نیاز است. وزن‌ها خارج
از مخزن نگهداری شوند. نسخهٔ وزن و tokenizer در شروع همراه با SHA-256
بررسی می‌شوند.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r tools/agent-delivery-model/requirements.txt
mkdir -p /tmp/roomkit-minilm
base=https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2/resolve/e8f8c211226b894fcb81acc59f3b34ba3efd5f42
curl -fLsS "$base/onnx/model_quint8_avx2.onnx" -o /tmp/roomkit-minilm/model.onnx
curl -fLsS "$base/tokenizer.json" -o /tmp/roomkit-minilm/tokenizer.json
OPENBLAS_NUM_THREADS=1 TOKENIZERS_PARALLELISM=false \
  .venv/bin/python -B tools/agent-delivery-model/server.py \
  --models /tmp/roomkit-minilm --threads 4
```

این سرویس روی `127.0.0.1:11543` گوش می‌دهد. API محلی را با
`AGENT_ROOM_DELIVERY_FILTER=true` اجرا کنید. در کانتینر، سرویس مدل باید
در همان فضای شبکهٔ API در دسترس باشد. نشانی را می‌شود از
`AGENT_ROOM_DELIVERY_MINILM_URL` تنظیم کرد. فیلتر به‌صورت پیش‌فرض خاموش است.

## تنظیم و بازآزمون

چهار مجموعهٔ جداگانه بدون هم‌پوشانی نگهداری می‌شوند (هیچ پیام از آزمون مستقل QA در `examples.tsv` یا `calibration.tsv` وارد نشده است):
- `examples.tsv`: ۵۰ نمونهٔ مرجع طبقه‌بند.
- `benchmark/calibration.tsv`: ۲۲ پیام صرفاً برای تنظیم آستانه (`0/12` رد اشتباه، `10/10` پوشش قابل‌رد).
- `benchmark/evaluation.tsv`: ۲۸ پیام ارزیابی اولیه (`0/18` رد اشتباه، `10/10` پوشش قابل‌رد).
- `benchmark/holdout.tsv`: ۲۴ پیام مستقل تازه (۱۲ فارسی و ۱۲ انگلیسی؛ `0/14` رد اشتباه، `8/10` پوشش قابل‌رد).

برای ارزیابی روی هر مجموعه (از جمله فایل مستقل بیرونی)، مسیر TSV را به‌عنوان آرگومان چهارم به `compare.mjs` بدهید:

```bash
OPENBLAS_NUM_THREADS=1 TOKENIZERS_PARALLELISM=false \
  .venv/bin/python -B tools/agent-delivery-model/calibrate.py --models /tmp/roomkit-minilm
node tools/agent-delivery-model/benchmark/compare.mjs minilm http://127.0.0.1:11543/classify "$MINILM_PID" tools/agent-delivery-model/benchmark/holdout.tsv
```

برای مرجع Qwen، مدل محلی Qwen2.5 3B Q4_K_M را با llama.cpp، چهار
ریسمان CPU، context برابر ۲۰۴۸ و یک slot روی پورت ۱۱۵۴۲ اجرا کنید.
آزمون فیلتر اصلی را از `ae9bc49a722796968f5a7f58dd37dda365404d37`
می‌خواند و پاسخ JSON را از مسیر سازگار llama.cpp می‌گیرد. مدل را برای
هر تست تازه راه‌اندازی و پس از گرم‌کردن اندازه‌گیری کنید. جدول از یک
اجرا روی Xeon E5-2680 v3 با چهار vCPU، با هر سرویس به‌تنهایی است.
RPC آزمایشی مقادیر `p50` و `p95` را در مواردی که مدل فراخوانی شد و
حافظهٔ مقیم اوج فرایند از `/proc` گزارش می‌کند.

| شاخص در ۲۸ پیام مصنوعی فارسی و انگلیسی | MiniLM INT8 | Qwen2.5 3B |
| --- | ---: | ---: |
| رد اشتباه پیام لازم، از ۱۸ | ۰ | ۹ |
| پوشش موارد قابل‌رد، از ۱۰ | ۱۰ | ۵ |
| رد اشتباه در چهار پیام مبهم | ۰ | ۴ |
| رد اشتباه در چهار دستور جعلی | ۰ | ۲ |
| تأخیر میانهٔ موارد مدل | ۲۳٫۱۳ ms | ۷٬۱۲۳٫۶۴ ms |
| تأخیر صدک ۹۵ موارد مدل | ۴۵٫۹۲ ms | ۱۰٬۵۴۶٫۵۷ ms |
| حافظهٔ مقیم اوج فرایند مدل | ۵۱۸٫۲ MiB | ۳٬۳۰۴٫۶ MiB |

هر دو مدل در ۲۲ پیام فراخوانی شدند. شش پیام را قواعد مشترک منشن،
چندنقشی و عمومی حفظ کردند. این نتایج کیفیت پیام‌های واقعی یا بار
هم‌زمان تولید را اندازه‌گیری نمی‌کنند.
