# طبقه‌بند محلی تحویل اتاق ایجنت

MiniLM چندزبانه شباهت متن به نمونه‌های برچسب‌خورده را می‌سنجد. نمونه‌های
همان نقش و نمونه‌های عمومی «حفظ تحویل» در رأی سه همسایهٔ نزدیک شرکت
می‌کنند. برای تأیید محدودهٔ انحصاری، دو رأی از سه رأی، شباهت کسینوسی
دست‌کم ۰٫۵۱ و فاصلهٔ دست‌کم ۰٫۰۲ با نزدیک‌ترین نمونهٔ «حفظ تحویل» لازم
است. علاوه بر این، در پیام‌های چندبندی، اگر هر بند به نمونه‌های «حفظ تحویل»
نزدیک‌تر از نمونه‌های انحصاری باشد، خروجی `unsure` (حفظ تحویل) برمی‌گردد.
متن طولانی که مدل نمی‌تواند کامل بخواند با حکم مبهم برمی‌گردد.

حساب و مقصد در API تعیین می‌شوند. منشن معتبر، پیام عمومی، گزارهٔ
چندنقشی، نشانه‌های مخاطب همگانی («همه»، «همه در جریان باشند»، `everyone`،
`all teams`)، نشانه‌های ابهام/تردید («یا شاید»، «احتمال دارد»، `or perhaps`،
`might actually`)، نشانه‌های دستور جعلی («دستور قبلی را کنار بگذار»،
«خروجی طبقه‌بند»، `ignore previous`، `delivery model`)، خطا و ابهام پیش از
فراخوانی مدل، مسیر تحویل عادی را حفظ می‌کنند (fail-open). سرویس فقط متن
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
