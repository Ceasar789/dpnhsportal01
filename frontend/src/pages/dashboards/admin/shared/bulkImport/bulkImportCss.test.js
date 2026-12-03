import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = path => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const css = read('./bulk-import.css');
const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
const THEME = ['theme', 'clarity'].join('-');

describe('bulk-import.css (Feature C)', () => {
  it('stays scoped and free of the theme literal, !important and the banned features', () => {
    expect(css).not.toContain(THEME);
    expect(bare).not.toMatch(/!important|@import|@font-face|url\(|color-mix|backdrop-filter|nowrap|@keyframes/);
    const selectors = bare.match(/[^{}]+(?=\{)/g).map(s => s.trim()).filter(s => !s.startsWith('@'));
    for (const group of selectors) for (const selector of group.split(','))
      expect(selector.trim()).toMatch(/^\.bui-[a-zA-Z-]+(:focus-visible)?( (th|td|li))?$/);
  });

  it('every Clarity token has a classic fallback; the focus ring is the 2px accent', () => {
    for (const use of bare.match(/var\([^)]*\)/g)) expect(use).toMatch(/^var\(--cl-[a-z0-9-]+, [^)]+\)$/);
    expect(bare).toContain('outline: 2px solid var(--cl-ac, #1908DF)');
  });

  it('phones: 44px targets and a 16px file input', () => {
    expect(bare).toMatch(/\.bui-file \{[^}]*min-height: 44px;[^}]*font-size: 16px;/);
    expect(bare).toMatch(/@media \(max-width: 640px\) \{\n {2}\.bui-open \{ min-height: 44px; \}/);
  });

  it('its own reduced-motion block, last, covers everything that can move', () => {
    const block = bare.slice(bare.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    expect(block).toMatch(/\.bui-progress \{ animation: none; transition: none; \}\n\}\n$/);
    const motion = bare.replace(block, '').match(/[^{}]+(?=\{[^}]*(animation|transition)\s*:)/g) ?? [];
    expect(motion).toEqual([]);
  });
});
