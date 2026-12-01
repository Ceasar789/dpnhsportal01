// PR-2: extra headers for /principal-login and /principal/*: enforced CSP, noindex,
// no referrer, no caching. The site-wide block stays as it was. No robots.txt / sitemap
// lists the path.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const vercel = JSON.parse(readFileSync(resolve(root, 'vercel.json'), 'utf8'));
const blocks = vercel.headers || [];
const block = blocks.find(h => h.source === '/principal(.*)');
const header = key => block?.headers.find(h => h.key === key)?.value;
const sourceRe = new RegExp(`^${block?.source}$`);

describe('restricted-area headers', () => {
  it('cover the login page and every /principal path, after the site-wide block', () => {
    expect(block).toBeTruthy();
    for (const p of ['/principal-login', '/principal-login/', '/principal', '/principal/', '/principal/approvals']) {
      expect(sourceRe.test(p)).toBe(true);
    }
    expect(blocks.indexOf(block)).toBeGreaterThan(blocks.findIndex(h => h.source === '/(.*)'));
  });
  it('noindex, no referrer, no store', () => {
    expect(header('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(header('Referrer-Policy')).toBe('no-referrer');
    expect(header('Cache-Control')).toBe('no-store');
  });
  it('the CSP is ENFORCED here, blocks framing, and allows only what the page loads', () => {
    const csp = header('Content-Security-Policy');
    for (const part of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'",
      "form-action 'self'", 'https://challenges.cloudflare.com', 'https://*.supabase.co', 'wss://*.supabase.co']) {
      expect(csp).toContain(part);
    }
    expect(csp).not.toMatch(/'unsafe-eval'|script-src[^;]*'unsafe-inline'/);
    expect(header('Content-Security-Policy-Report-Only')).toBeUndefined();
  });
  it('the path is not in robots.txt or a sitemap', () => {
    for (const f of ['frontend/public/robots.txt', 'frontend/public/sitemap.xml']) {
      if (existsSync(resolve(root, f))) expect(readFileSync(resolve(root, f), 'utf8')).not.toMatch(/principal/i);
    }
  });
});
