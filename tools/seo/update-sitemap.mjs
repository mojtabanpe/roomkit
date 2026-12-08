#!/usr/bin/env node
// Sets <lastmod> of every URL in apps/web/public/sitemap.xml.
// Usage: node tools/seo/update-sitemap.mjs [YYYY-MM-DD] [--check]
//   no date  -> today's date (UTC)
//   --check  -> exit 1 if any lastmod differs from the date (no write)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const file = resolve(root, 'apps/web/public/sitemap.xml');
const args = process.argv.slice(2);
const check = args.includes('--check');
const date =
  args.find((a) => a !== '--check') ?? new Date().toISOString().slice(0, 10);

if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
  console.error(`Invalid date "${date}". Use YYYY-MM-DD.`);
  process.exit(2);
}

const xml = readFileSync(file, 'utf8');
const urls = (xml.match(/<url>/g) ?? []).length;
const stale = [...xml.matchAll(/<lastmod>([^<]*)<\/lastmod>/g)].filter(
  (m) => m[1] !== date,
).length;
const missing = urls - (xml.match(/<lastmod>/g) ?? []).length;

if (check) {
  if (stale || missing) {
    console.error(
      `sitemap.xml: ${stale + missing} of ${urls} URLs not at ${date}.`,
    );
    process.exit(1);
  }
  console.log(`sitemap.xml: all ${urls} URLs at ${date}.`);
  process.exit(0);
}

const next = xml.replace(/<url>[\s\S]*?<\/url>/g, (block) =>
  block.includes('<lastmod>')
    ? block.replace(/<lastmod>[^<]*<\/lastmod>/, `<lastmod>${date}</lastmod>`)
    : block.replace(
        /(\s*)(<loc>[^<]*<\/loc>)/,
        `$1$2$1<lastmod>${date}</lastmod>`,
      ),
);
writeFileSync(file, next);
console.log(`sitemap.xml: ${urls} URLs set to lastmod ${date}.`);
