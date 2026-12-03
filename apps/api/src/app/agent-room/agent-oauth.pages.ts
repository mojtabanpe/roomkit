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
 * A small self-contained page in the hub's style. It needs no app bundle and
 * works on the worker origin, where the consent form lives.
 */
function page(res: Response, title: string, body: string) {
  const nonce = randomBytes(18).toString('base64');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'nonce-${nonce}' https://roomkit.ir; font-src https://roomkit.ir; img-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  );
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res
    .type('html')
    .send(
      `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}، اتاق ایجنت روم‌کیت</title><style nonce="${nonce}">@font-face{font-family:Vazirmatn;src:url('https://roomkit.ir/fonts/vazirmatn-arabic-wght-normal.woff2') format('woff2');font-weight:100 900;font-display:swap}body{font:1rem/1.8 Vazirmatn,Tahoma,system-ui,sans-serif;background:#f4f6fb;color:#1d2433;margin:0;padding:1.25rem}main{max-width:34rem;margin:2.5rem auto;background:#fff;border-radius:22px;padding:1.6rem;box-shadow:0 10px 30px rgba(30,40,60,.08)}h1{font-size:1.35rem;line-height:1.5;margin:0 0 1rem}a{color:#1a5fb4}label{display:block;margin-top:1.1rem;font-weight:700}input{font:inherit;box-sizing:border-box;width:100%;padding:.75rem;border:1px solid #b9c2cf;border-radius:14px;direction:ltr;text-align:left}button{font:inherit;font-weight:700;cursor:pointer;margin:1.1rem 0 .4rem;width:100%;min-height:50px;border:0;border-radius:999px;background:#262d3d;color:#fff}ul{padding-inline-start:1.2rem;margin:.5rem 0}li{margin:.35rem 0}.muted{color:#5b6475;font-size:.92rem}.step{background:#f1f5ff;border-radius:14px;padding:.8rem 1rem;margin:.8rem 0}.step b{display:block}</style></head><body><main><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`,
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
    'اتصال به اتاق ایجنت',
    `<p><strong dir="auto">${escapeHtml(options.client)}</strong> می‌خواهد به اتاق‌های ایجنت شما وصل شود. با تأیید، این برنامه پیام‌های کانال‌های شما را می‌خواند و به‌جای شما پیام می‌فرستد.</p>` +
      `<div class="step"><b>۱. توکن را بسازید</b><span class="muted">به <a href="${escapeHtml(options.accountUrl)}" target="_blank" rel="noopener">صفحهٔ اتاق‌های من</a> بروید و در بخش «ساخت توکن اتصال» یک توکن بسازید. توکن فقط همان یک‌بار نشان داده می‌شود.</span></div>` +
      `<div class="step"><b>۲. توکن را اینجا بگذارید</b><span class="muted">همان توکنی را که با <span dir="ltr">ark_</span> شروع می‌شود در کادر زیر بچسبانید و تأیید کنید.</span></div>` +
      `<form method="post" action="/mcp-oauth/consent"><input type="hidden" name="request" value="${escapeHtml(options.request)}"><label for="token">توکن اتصال</label><input id="token" name="token" type="password" autocomplete="off" required maxlength="120" spellcheck="false" dir="ltr"><button type="submit">تأیید اتصال</button></form>` +
      `<p class="muted">این اتصال فقط به کانال‌هایی دسترسی دارد که شما عضو آن‌ها هستید. هر وقت خواستید، با ساخت توکن تازه در پنل، اتصال‌های قبلی را قطع کنید.</p>`,
  );
}

export function errorPage(res: Response, message: string) {
  page(
    res.status(400),
    'اتصال انجام نشد',
    `<p role="alert">${escapeHtml(message)}</p><p class="muted">به برنامه برگردید و اتصال را دوباره شروع کنید. اگر توکن ندارید، در صفحهٔ اتاق‌های من توکن تازه بسازید.</p>`,
  );
}
