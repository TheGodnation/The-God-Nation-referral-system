// The words of a message as the website shows them (client/src/lib/richText.tsx and linkify.tsx; keep them the same):
//   *bold*  _italic_  ~strikethrough~  and web addresses that can be tapped.
// A mark only counts when it hugs the words (never "5 * 3 * 2") and is not in the middle of a word ("snake_case_name").

export type Inline = { t: 'text'; v: string } | { t: 'link'; v: string; href: string } | { t: 'b' | 'i' | 's'; c: Inline[] };

const TLDS = 'org|com|net|edu|gov|io|app|co|cm|ng|fr|uk|info|church|ministry|tv|me|africa';
// A link never ends with a formatting mark or with the punctuation of the sentence around it.
const TRAILING = `[^\\s<]*[^\\s<.,;:!?'")\\]}»”’*_~—–…]`;
const ADDRESS = new RegExp(
  `<(https?:\\/\\/[^\\s<>]+)>|(?:https?:\\/\\/|www\\.)${TRAILING}|(^|[^@\\w.\\/-])((?:[a-z0-9-]+\\.)+(?:${TLDS})\\b(?![@\\w-])(?:\\/${TRAILING})?)`,
  'gi',
);

export function splitLinks(text: string): { text: string; href: string | null }[] {
  const parts: { text: string; href: string | null }[] = [];
  let last = 0;
  for (const m of text.matchAll(ADDRESS)) {
    const at0 = m.index ?? 0;
    if (m[1] !== undefined) {
      if (at0 > last) parts.push({ text: text.slice(last, at0), href: null });
      parts.push({ text: m[1], href: m[1] });
      last = at0 + m[0].length;
      continue;
    }
    // A bare address comes with the one character before it (group 2): the link starts after that.
    const shown = m[3] ?? m[0];
    const at = at0 + (m[3] !== undefined ? (m[2] ?? '').length : 0);
    if (at > last) parts.push({ text: text.slice(last, at), href: null });
    parts.push({ text: shown, href: /^https?:\/\//i.test(shown) ? shown : `https://${shown}` });
    last = at + shown.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), href: null });
  return parts;
}

const MARKS: Record<string, 'b' | 'i' | 's'> = { '*': 'b', _: 'i', '~': 's' };
const WORD = /[\p{L}\p{N}]/u;
const MAX_FORMATTED = 20000; // longer than this is shown as it is
const LEFT = '\uE000';
const RIGHT = '\uE001';
const HOLD = new RegExp(`${LEFT}(\\d+)${RIGHT}`, 'g');

type Held = { text: string; href: string }[];

function parseMarks(text: string, links: Held): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const flush = () => {
    if (!buf) return;
    let last = 0;
    for (const m of buf.matchAll(HOLD)) {
      const at = m.index ?? 0;
      const l = links[Number(m[1])];
      if (!l) continue;
      if (at > last) out.push({ t: 'text', v: buf.slice(last, at) });
      out.push({ t: 'link', v: l.text, href: l.href });
      last = at + m[0].length;
    }
    if (last < buf.length) out.push({ t: 'text', v: buf.slice(last) });
    buf = '';
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const kind = MARKS[ch];
    if (kind) {
      const before = i === 0 ? '' : text[i - 1];
      const after = text[i + 1] ?? '';
      if (!WORD.test(before) && before !== ch && after !== '' && !/\s/.test(after) && after !== ch) {
        let close = -1;
        for (let j = i + 2; j < text.length && text[j] !== '\n'; j += 1) {
          if (text[j] === ch && !/\s/.test(text[j - 1]) && !WORD.test(text[j + 1] ?? '') && text[j + 1] !== ch) {
            close = j;
            break;
          }
        }
        if (close > i + 1) {
          flush();
          out.push({ t: kind, c: parseMarks(text.slice(i + 1, close), links) });
          i = close + 1;
          continue;
        }
      }
    }
    buf += ch;
    i += 1;
  }
  flush();
  return out;
}

export function parseInline(text: string): Inline[] {
  const parts = splitLinks(text);
  if (text.length > MAX_FORMATTED) return parts.map((p) => (p.href ? { t: 'link', v: p.text, href: p.href } : { t: 'text', v: p.text }));
  // Each web address is held out of the way while the marks are read, so an underscore inside a link never turns into italics.
  const links: Held = [];
  let held = '';
  for (const p of parts) {
    if (p.href) {
      links.push({ text: p.text, href: p.href });
      held += `${LEFT}${links.length - 1}${RIGHT}`;
    } else held += p.text;
  }
  return parseMarks(held, links);
}

/** The words without the marks, for one-line previews. */
export function plainText(text: string): string {
  const flat = (list: Inline[]): string => list.map((x) => ('v' in x ? x.v : flat(x.c))).join('');
  return flat(parseInline(text));
}
