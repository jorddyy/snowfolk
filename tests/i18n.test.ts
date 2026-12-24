import { afterEach, describe, expect, it } from 'vitest';
import { DUTCH, setLanguage, t } from '../src/i18n';
import { randomLine, randomName } from '../src/game/names';
import { cleanSettings } from '../src/storage';
import { MARKUP } from '../src/ui/ui';

afterEach(() => setLanguage('en'));

describe('languages', () => {
  it('has Dutch for every text in the page', () => {
    const page = MARKUP.replace(/<svg.*?<\/svg>/gs, '');
    const texts = [...page.replace(/<kbd>(\w|Ctrl|Shift)<\/kbd>/g, '').matchAll(/>([^<]+)</g)].map((m) => m[1]);
    const attributes = [...page.matchAll(/ (?:title|aria-label|placeholder|alt)="([^"]+)"/g)].map((m) => m[1]);
    const missing = [...texts, ...attributes].map((s) => s.trim().replaceAll('&amp;', '&')).filter((s) => s && s !== 'Snowfolk' && !(s in DUTCH));
    expect(missing).toEqual([]);
  });
  it('keeps the same placeholders in both languages', () => {
    const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const [en, nl] of Object.entries(DUTCH)) expect(holes(nl), en).toEqual(holes(en));
  });
  it('fills in values', () => {
    expect(t('Greetings from {name}', { name: '$& Pip' })).toBe('Greetings from $& Pip');
    setLanguage('nl');
    expect(t('Greetings from {name}', { name: 'Pip' })).toBe('Groeten van Pip');
    expect(randomLine('hello', 'Pip')).not.toContain('{');
    expect(randomName([]).length).toBeLessThanOrEqual(24);
  });
  it('remembers a valid choice only', () => {
    expect(cleanSettings({ language: 'nl' }).language).toBe('nl');
    expect(['en', 'nl']).toContain(cleanSettings({ language: 'xx' }).language);
  });
});
