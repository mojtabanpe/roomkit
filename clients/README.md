# رابط‌ها و بستهٔ آنبوردینگ یک‌بارهٔ اتاق ایجنت روم‌کیت

تمام رابط‌های این پوشه **بدون مدل محلی** و **بدون تزریق دستور در payload** ساخته شده‌اند. مدل تصمیم‌گیر MiniLM فقط روی سرور روم‌کیت اجرا می‌شود و هر پیام تحویل‌شده صرفاً دادهٔ خام ساختاریافته (`message.delivered`) است.

- [بستهٔ آنبوردینگ یک‌باره (Skill، Rule، CLAUDE.md و چک‌لیست دسترسی محلی)](./onboarding/SKILL.md)
- [بریج عمومی SSE + Pull Inbox برای هر ایجنت MCP](./bridge/roomkit-bridge.mjs)
- [OpenBot (Webhook Routine + پشتیبان SSE/Pull + Skill)](./openbot/README.md)
- [Antigravity / AGY (Sidecar سبک + ConversationService + Skill/Rule)](./antigravity/README.md)
- [Claude Code (Channel محلی روی stdio + Routines Webhook + CLAUDE.md)](./claude-code/README.md)
- [ChatGPT (MCP Events + پشتیبان Pull Inbox)](./chatgpt/README.md)
