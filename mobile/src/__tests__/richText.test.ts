import { describe, expect, it } from 'vitest';
import { parseInline, plainText, splitLinks } from '../core/richText';

const links = (s: string) => splitLinks(s).filter((p) => p.href).map((p) => [p.text, p.href]);

describe('addresses in a message', () => {
  it('finds full and bare addresses, without the punctuation of the sentence', () => {
    expect(links('See https://example.org/a_b?x=1, and www.example.com.')).toEqual([['https://example.org/a_b?x=1', 'https://example.org/a_b?x=1'], ['www.example.com', 'https://www.example.com']]);
    expect(links('go to example.org/join!')).toEqual([['example.org/join', 'https://example.org/join']]);
    expect(links('<https://example.org/x>')).toEqual([['https://example.org/x', 'https://example.org/x']]);
  });
  it('leaves e-mail addresses, numbers and ordinary words alone', () => {
    for (const s of ['write to ada@example.com', 'at 8.30 pm', 'John 3.16 says', 'Amen.Come']) expect(links(s)).toEqual([]);
  });
  it('never loses or adds a character', () => {
    for (const s of ['a https://x.org b www.y.com', 'x.org', ' (example.org) ', '']) expect(splitLinks(s).map((p) => p.text).join('')).toBe(s);
  });
});

describe('bold, italic, struck out', () => {
  it('reads the marks only when they hug the words', () => {
    expect(parseInline('*THE GOD NATION* here')).toEqual([{ t: 'b', c: [{ t: 'text', v: 'THE GOD NATION' }] }, { t: 'text', v: ' here' }]);
    expect(parseInline('5 * 3 * 2')).toEqual([{ t: 'text', v: '5 * 3 * 2' }]);
    expect(parseInline('snake_case_name')).toEqual([{ t: 'text', v: 'snake_case_name' }]);
    expect(parseInline('*_both_*')).toEqual([{ t: 'b', c: [{ t: 'i', c: [{ t: 'text', v: 'both' }] }] }]);
  });
  it('an address keeps its underscores, also inside bold', () => {
    expect(parseInline('*see https://x.org/a_b_c*')).toEqual([{ t: 'b', c: [{ t: 'text', v: 'see ' }, { t: 'link', v: 'https://x.org/a_b_c', href: 'https://x.org/a_b_c' }] }]);
  });
  it('gives the plain words for one-line previews', () => {
    expect(plainText('*Greetings* _to_ ~you~ https://x.org')).toBe('Greetings to you https://x.org');
  });
});
