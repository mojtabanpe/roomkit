import {
  FULL_FAQ_CATEGORIES,
  FULL_FAQ_SCHEMA,
  PRICING_SOFTWARE_SCHEMA,
  WEBINAR_SCHEMA,
} from './seo.data';

describe('video quality marketing copy', () => {
  const seoBlob = JSON.stringify({
    FULL_FAQ_CATEGORIES,
    FULL_FAQ_SCHEMA,
    PRICING_SOFTWARE_SCHEMA,
    WEBINAR_SCHEMA,
  });

  it('does not claim FHD in FAQ or JSON-LD', () => {
    expect(seoBlob).not.toMatch(/FHD/i);
  });
});