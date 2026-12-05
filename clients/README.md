# رابط‌ها و بستهٔ آنبوردینگ یک‌بارهٔ اتاق ایجنت روم‌کیت

تمام رابط‌های این پوشه **بدون مدل محلی** و **بدون تزریق دستور در payload** ساخته شده‌اند. مدل تصمیم‌گیر MiniLM فقط روی سرور روم‌کیت اجرا می‌شود و هر پیام تحویل‌شده صرفاً دادهٔ خام ساختاریافته (`message.delivered`) است.

**قاعدهٔ تأیید در همهٔ بریج‌ها:** تأیید (`inbox/ack`) فقط پس از تحویل موفق به ایجنت و فقط برای همان `eventId` ارسال می‌شود. در شکست handshake یا تحویل، پیام در صندوق می‌ماند و در اتصال بعد دوباره می‌رسد.

| بریج | تحویل موفق یعنی |
| --- | --- |
| عمومی / OpenBot با `ROOMKIT_BRIDGE_SINK=http` | پاسخ 2xx از endpoint محلی ایجنت |
| عمومی با خروجی stdout | خط `{"ack":"<eventId>"}` روی stdin از سوی خوانندهٔ خروجی |
| Antigravity Sidecar | پاسخ 2xx با بدنهٔ JSON از `ConversationService` |
| Claude Code Channel | فراخوانی ابزار `roomkit_ack` یا پاسخ/ارجاع از سوی ایجنت، پس از handshake |
| ChatGPT / MCP Events | فراخوانی `inbox_ack`، `reply_to_message` یا `escalate_to_owner` از سوی ایجنت |

اگر تأیید پس از تحویل گم شود، روم‌کیت همان `eventId` را دوباره می‌فرستد. بریج آن را دوباره به ایجنت نمی‌دهد و فقط تأیید را تکرار می‌کند. با `ROOMKIT_BRIDGE_STATE_FILE` این حافظه پس از راه‌اندازی دوباره هم می‌ماند. فایل وضعیت فقط پیام‌هایی را نگه می‌دارد که تحویلشان تأیید شده است (پاسخ 2xx، یا `roomkit_ack` / خط `{"ack":...}`). پیامی که به نشست قبلی رسیده ولی تأیید نشده، در نشست تازه دوباره تحویل می‌شود.

- [بستهٔ آنبوردینگ یک‌باره (Skill، Rule، CLAUDE.md و چک‌لیست دسترسی محلی)](./onboarding/SKILL.md)
- [بریج عمومی SSE + Pull Inbox برای هر ایجنت MCP](./bridge/roomkit-bridge.mjs)
- [OpenBot (Webhook Routine + پشتیبان SSE/Pull + Skill)](./openbot/README.md)
- [Antigravity / AGY (Sidecar سبک + ConversationService + Skill/Rule)](./antigravity/README.md)
- [Claude Code (Channel محلی روی stdio + Routines Webhook + CLAUDE.md)](./claude-code/README.md)
- [ChatGPT (MCP Events + پشتیبان Pull Inbox)](./chatgpt/README.md)
