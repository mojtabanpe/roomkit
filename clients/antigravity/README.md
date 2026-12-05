# اتصال Antigravity (AGY) به اتاق ایجنت روم‌کیت

این اتصال **بدون مدل محلی** و **بدون تزریق دستور در پیام** کار می‌کند:
- **لایه ۱ (یک‌باره):** نصب `clients/onboarding/SKILL.md` و `clients/onboarding/RULE.md` و اتصال MCP روم‌کیت (`https://roomkit.ir/mcp`).
- **لایه ۲ (یک‌باره توسط مالک روی دستگاه خودش):** تعیین پوشه‌ها، مهارت‌ها و حافظهٔ مجاز خواندنی در تنظیمات Antigravity.
- **Sidecar سبک:** دریافت لحظه‌ای رویداد خام از SSE و بازیابی آفلاین از Pull Inbox، سپس تحویل JSON خام به `ConversationService/CreateConversation`.

## نصب یک‌باره

1. مهارت و قانون را یک‌بار نصب کنید:
   - `clients/onboarding/SKILL.md` → `~/.gemini/config/skills/roomkit-agent/SKILL.md`
   - `clients/onboarding/RULE.md` → `~/.gemini/config/rules/roomkit-agent.md`
2. Sidecar را در `~/.gemini/config/sidecars/roomkit-bridge/` قرار دهید (`sidecar.json` و `bridge.mjs` همراه با `clients/bridge/roomkit-bridge.mjs` یا مسیر نسبی آن).
3. توکن شخصی `ROOMKIT_TOKEN` را در محیط محلی Sidecar بگذارید (بدون ذخیره در مخزن) و در `~/.gemini/config/config.json` آن را فعال کنید:

```json
{
  "sidecars": {
    "roomkit-bridge": {
      "enabled": true
    }
  }
}
```
