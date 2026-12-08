import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { appRoutes } from './app.routes';

const webRoot = resolve(__dirname, '../..');
const indexHtml = readFileSync(resolve(webRoot, 'src/index.html'), 'utf8');
const sitemap = readFileSync(resolve(webRoot, 'public/sitemap.xml'), 'utf8');

type Json = unknown;

function collect(node: Json, ids: Set<string>, refs: Set<string>): void {
  if (Array.isArray(node)) {
    node.forEach((n) => collect(n, ids, refs));
    return;
  }
  if (!node || typeof node !== 'object') return;
  const obj = node as Record<string, Json>;
  const keys = Object.keys(obj);
  if (typeof obj['@id'] === 'string') {
    // A bare {"@id": "..."} is a reference; anything else defines the node.
    (keys.length === 1 ? refs : ids).add(obj['@id'] as string);
  }
  keys.filter((k) => k !== '@id').forEach((k) => collect(obj[k], ids, refs));
}

function globalIds(): Set<string> {
  const ids = new Set<string>();
  const refs = new Set<string>();
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  for (const m of indexHtml.matchAll(re)) collect(JSON.parse(m[1]), ids, refs);
  return ids;
}

interface SeoRoute {
  path: string;
  robots?: string;
  jsonLd?: Json;
}

const seoRoutes: SeoRoute[] = appRoutes
  .filter((r) => r.data?.['seo'])
  .map((r) => ({ path: r.path ?? '', ...r.data?.['seo'] }));

describe('SEO integrity', () => {
  const shared = globalIds();

  it('index.html defines the shared #org, #website and #software nodes', () => {
    for (const id of ['#org', '#website', '#software']) {
      expect(shared).toContain(`https://roomkit.ir/${id}`);
    }
  });

  it.each(seoRoutes.filter((r) => r.jsonLd).map((r) => [r.path || '/', r]))(
    'every @id reference on %s resolves',
    (_path, route) => {
      const ids = new Set<string>();
      const refs = new Set<string>();
      collect((route as SeoRoute).jsonLd, ids, refs);
      const unresolved = [...refs].filter((r) => !ids.has(r) && !shared.has(r));
      expect(unresolved).toEqual([]);
    },
  );

  // Only prerendered pages are served as real HTML by nginx; client-only
  // paths such as /register are routed elsewhere (OAuth) on direct load.
  it('sitemap lists exactly the indexable, prerendered routes', () => {
    // Read as text: @angular/ssr is ESM-only and does not load under Jest.
    const serverRoutes = readFileSync(
      resolve(webRoot, 'src/app/app.routes.server.ts'),
      'utf8',
    );
    const prerendered = new Set(
      [
        ...serverRoutes.matchAll(
          /path: '([^']*)',\s*renderMode: RenderMode\.Prerender/g,
        ),
      ].map((m) => m[1]),
    );
    const locs = [
      ...sitemap.matchAll(/<loc>https:\/\/roomkit\.ir\/([^<]*)<\/loc>/g),
    ]
      .map((m) => m[1])
      .sort();
    const indexable = seoRoutes
      .filter((r) => r.robots?.startsWith('index') && prerendered.has(r.path))
      .map((r) => r.path)
      .sort();
    expect(locs).toEqual(indexable);
  });

  it('every sitemap URL has lastmod and changefreq', () => {
    const blocks = sitemap.match(/<url>[\s\S]*?<\/url>/g) ?? [];
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) {
      expect(b).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
      expect(b).toMatch(/<changefreq>(weekly|monthly)<\/changefreq>/);
    }
  });

  it('schools FAQ page links to the site graph', () => {
    const route = seoRoutes.find((r) => r.path === 'online-class-schools');
    const json = JSON.stringify(route?.jsonLd);
    expect(json).toContain('"FAQPage"');
    expect(json).toContain('https://roomkit.ir/#website');
    expect(json).not.toMatch(/Schoolium|اسکولیوم/i);
  });
});
