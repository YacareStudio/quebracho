import { describe, expect, it } from 'vitest';
import { applySearchReplace, isSensitivePath } from '../ai/edits';

describe('applySearchReplace', () => {
  it('replaces a unique fragment', () => {
    const r = applySearchReplace('a\nb\nc\n', 'b', 'B');
    expect(r).toEqual({ ok: true, content: 'a\nB\nc\n' });
  });

  it('refuses missing, empty and ambiguous searches', () => {
    expect(applySearchReplace('abc', 'zzz', 'y').ok).toBe(false);
    expect(applySearchReplace('abc', '', 'y').ok).toBe(false);
    expect(applySearchReplace('x x', 'x', 'y').ok).toBe(false);
  });

  it('matches LF searches in CRLF files and keeps CRLF', () => {
    const r = applySearchReplace('uno\r\ndos\r\ntres\r\n', 'uno\ndos', 'UNO\nDOS');
    expect(r).toEqual({ ok: true, content: 'UNO\r\nDOS\r\ntres\r\n' });
  });

  it('does not interpret $ patterns in the replacement', () => {
    const r = applySearchReplace('price', 'price', "$& $' $1");
    expect(r).toEqual({ ok: true, content: "$& $' $1" });
  });
});

describe('isSensitivePath', () => {
  it.each([
    ['.env', true],
    ['config/.env.local', true],
    ['.github/workflows/ci.yml', true],
    ['.quebracho\\history.json', true],
    ['.vscode/settings.json', true],
    ['src/env.ts', false],
    ['src/.environment/x.ts', false],
    ['README.md', false],
  ])('%s → %s', (ruta, expected) => {
    expect(isSensitivePath(ruta)).toBe(expected);
  });
});
