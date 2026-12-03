import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = path => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const css = read('./topic-lesson-plan.css');
const THEME = ['theme', 'clarity'].join('-');

describe('topic-lesson-plan.css (Feature D)', () => {
  it('stays scoped, theme-literal free, and without !important or motion', () => {
    expect(css).not.toContain(THEME);
    expect(css).not.toMatch(/!important|animation|transition|@import|url\(|color-mix|backdrop-filter/);
    const selectors = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}@]+(?=\{)/g).map(s => s.trim())
      .filter(s => !s.startsWith('media') && !s.startsWith('('));
    for (const group of selectors) for (const selector of group.split(','))
      expect(selector.trim()).toMatch(/^\.tlp-topic-[a-z-]+(:[a-z-]+)?$/);
  });

  it('every Clarity token has a classic fallback; the focus ring is the 2px accent', () => {
    for (const use of css.match(/var\(--cl-[^)]*\)/g)) expect(use).toMatch(/^var\(--cl-[a-z-]+, [^)]+\)$/);
    expect(css).toContain('outline: 2px solid var(--cl-ac, #1908DF)');
  });

  it('the Clarity grid gives the saved list three rows only when the card is there', () => {
    const clarity = read('../../../../styles/clarity-components.css');
    const list = `html.${THEME} .x-tlp div:has(> section[aria-labelledby="saved-plans-heading"])`;
    const rule = `${list}:has(> .tlp-topic) > section[aria-labelledby="saved-plans-heading"]`;
    expect(clarity).toContain(`${rule} { grid-row: 1 / span 3; }`);
    const media = clarity.slice(clarity.indexOf('@media (max-width: 1099.98px) {\n  ' + list)).split('\n}')[0];
    expect(media).toContain(`  ${rule} { grid-row: auto; }`);
  });
});
