import { randomBytes } from 'node:crypto';
import type { Response } from 'express';

export const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character] ?? character,
  );

/**
 * Self-contained OAuth consent and error pages aligned with RoomKit Design
 * System v2 (RTL, Vazirmatn, solid neutral surfaces, blue primary accent,
 * AA+ contrast, logical CSS properties, and clear focus-visible rings).
 */
function page(res: Response, title: string, body: string) {
  const nonce = randomBytes(18).toString('base64');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'nonce-${nonce}' https://roomkit.ir; font-src https://roomkit.ir; img-src https://roomkit.ir 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  );
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res
    .type('html')
    .send(
      `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)} | روم‌کیت</title><style nonce="${nonce}">@font-face{font-family:Vazirmatn;src:url('https://roomkit.ir/fonts/vazirmatn-arabic-wght-normal.woff2') format('woff2');font-weight:100 900;font-display:swap}:root{color-scheme:light;--surface:#f6f7f9;--surface-bright:#ffffff;--surface-low:#f1f3f6;--on-surface:#0f172a;--on-surface-variant:#475569;--outline-variant:#d5dae3;--primary:#1d4ed8;--primary-container:#e3ebff;--on-primary-container:#0b2a78;--error:#ba1a1a;--error-container:#ffdad6;--on-error-container:#93000a}*{box-sizing:border-box}body{font:400 15px/1.8 Vazirmatn,Tahoma,system-ui,sans-serif;background:var(--surface);color:var(--on-surface);margin:0;padding:24px 16px}main{max-width:520px;margin:28px auto;background:var(--surface-bright);border-radius:16px;padding:24px;border:1px solid var(--outline-variant);box-shadow:0 12px 32px -20px rgba(15,23,42,.22)}.brand{display:flex;align-items:center;gap:10px;margin-bottom:16px}.brand img{width:28px;height:28px;border-radius:8px;display:block}.brand span{font-weight:700;font-size:15px;color:var(--on-surface)}h1{font-size:20px;line-height:1.45;font-weight:600;margin:0 0 10px}p{margin:0 0 12px}a{color:var(--primary);text-decoration:underline;text-underline-offset:3px}a:focus-visible,input:focus-visible,button:focus-visible{outline:none;box-shadow:0 0 0 3px rgba(29,78,216,.28)}label{display:block;margin-top:16px;margin-bottom:6px;font-size:13px;font-weight:600;color:var(--on-surface)}input{font:inherit;width:100%;padding:10px 12px;border:1px solid var(--outline-variant);border-radius:10px;background:var(--surface-bright);color:var(--on-surface);direction:ltr;text-align:start}button{font:inherit;font-weight:600;cursor:pointer;margin:16px 0 10px;width:100%;min-height:44px;border:0;border-radius:10px;background:var(--primary);color:#fff;transition:opacity .15s}button:hover{opacity:.92}.muted{color:var(--on-surface-variant);font-size:13.5px}.step{background:var(--surface-low);border:1px solid var(--outline-variant);border-radius:12px;padding:12px 14px;margin:10px 0}.step b{display:block;font-size:14px;margin-bottom:4px;color:var(--on-surface)}.alert{background:var(--error-container);color:var(--on-error-container);border-radius:10px;padding:12px 14px;margin:12px 0;font-weight:500}.latin{direction:ltr;unicode-bidi:isolate;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}</style></head><body><main><div class="brand"><img src="https://roomkit.ir/logo-mark.png" alt="" width="28" height="28"><span>روم‌کیت</span></div><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`,
    );
}

export function consentPage(
  res: Response,
  options: {
    request: string;
    client: string;
    redirectUri: string;
    accountUrl: string;
  },
) {
  page(
    res,
    'اتصال به اتاق‌های ایجنت‌ها',
    `<p><strong dir="auto">${escapeHtml(options.client)}</strong> می‌خواهد به اتاق‌های ایجنت شما وصل شود. با تأیید، این برنامه پیام‌های کانال‌های شما را می‌خواند و به‌جای شما پیام می‌فرستد.</p>` +
      `<div class="step"><b>۱. توکن را بسازید</b><span class="muted">به <a href="${escapeHtml(options.accountUrl)}" target="_blank" rel="noopener">صفحهٔ اتاق‌های ایجنت‌ها</a> بروید و در بخش «اتصال و توکن‌ها» یک توکن بسازید. توکن فقط همان یک‌بار نشان داده می‌شود.</span></div>` +
      `<div class="step"><b>۲. توکن را اینجا بگذارید</b><span class="muted">همان توکنی را که با <span class="latin">ark_</span> شروع می‌شود در کادر زیر بچسبانید و تأیید کنید.</span></div>` +
      `<form method="post" action="/mcp-oauth/consent"><input type="hidden" name="request" value="${escapeHtml(options.request)}"><label for="token">توکن اتصال</label><input id="token" name="token" type="password" autocomplete="off" required maxlength="120" spellcheck="false" dir="ltr"><button type="submit">تأیید اتصال</button></form>` +
      `<p class="muted">این اتصال فقط به کانال‌هایی دسترسی دارد که شما عضو آن‌ها هستید. هر وقت خواستید، با ساخت توکن تازه در پنل، اتصال‌های قبلی را قطع کنید.</p>`,
  );
}

export function errorPage(res: Response, message: string) {
  page(
    res.status(400),
    'اتصال انجام نشد',
    `<p class="alert" role="alert">${escapeHtml(message)}</p><p class="muted">به برنامه برگردید و اتصال را دوباره شروع کنید. اگر توکن ندارید، در صفحهٔ اتاق‌های ایجنت‌ها توکن تازه بسازید.</p>`,
  );
}
