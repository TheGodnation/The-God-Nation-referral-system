import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

// The reading page of the daily teaching, as agreed with the founder on 30 December 2026: large book letters on warm paper, a wine
// colour, Bible verses set apart, and the steps, "Today", "Remember" and prayers in their own boxes. The words are drawn exactly as
// written in the book (simple Markdown), as React elements, never as HTML. The styles are in index.css under ".reading".

// ---------------------------------------------------------------- letter size

export type LetterSize = 'big' | 'max' | 'small';
const SIZE_KEY = 'gn.reading.size';
/** The tap goes: big (as opened) → bigger → smaller → big. */
const NEXT: Record<LetterSize, LetterSize> = { big: 'max', max: 'small', small: 'big' };

function savedSize(): LetterSize {
  try {
    const v = window.localStorage.getItem(SIZE_KEY);
    return v === 'max' || v === 'small' ? v : 'big';
  } catch {
    return 'big';
  }
}

/** The paper page with its top bar: the way back, the letter-size button and a thin line showing how far the reader is. */
export function ReadingSheet({ back, children, lang }: { back?: ReactNode; children: ReactNode; /** The page is written in this language, whatever the app's. */ lang?: string }) {
  const { t: appT, i18n } = useTranslation();
  const t = lang ? i18n.getFixedT(lang) : appT;
  const [size, setSize] = useState<LetterSize>(savedSize);
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    const measure = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      setProgress(max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0);
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true });
    return () => window.removeEventListener('scroll', measure);
  }, []);
  function change() {
    const next = NEXT[size];
    setSize(next);
    try {
      window.localStorage.setItem(SIZE_KEY, next);
    } catch {
      // The choice is only kept for next time.
    }
  }
  return (
    <div className="reading" data-size={size}>
      <div className="reading-bar">
        <span>{back}</span>
        <button type="button" onClick={change} data-testid="reading-size">
          {size === 'max' ? `A− ${t('daily.smaller_letters')}` : `A+ ${t('daily.bigger_letters')}`}
        </button>
        <i style={{ width: `${Math.round(progress * 100)}%` }} aria-hidden="true" />
      </div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- the heading

/** Minutes to read the teaching, at a calm pace. */
export const readingMinutes = (body: string) => Math.max(1, Math.round(body.split(/\s+/).length / 180));

export function ReadingHeader({ bookTitle, dayNumber, dateLine, title, body, titleTestId, children }: {
  bookTitle: string;
  dayNumber: number;
  dateLine: string;
  title: string;
  body: string;
  titleTestId?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  // "Dominion Clinic, January 2027" → "Dominion Clinic · Day 1"; "Day 1 | Friday, 1 January 2027" → "Friday, 1 January 2027".
  const book = bookTitle.split(',')[0].trim();
  const date = dateLine.split('|').pop()!.trim();
  return (
    <header className="reading-head">
      <p className="reading-kicker">{book} · {t('daily.day_word', { n: dayNumber })}</p>
      <h1 data-testid={titleTestId}>{title}</h1>
      <p className="reading-meta">{date} · {t('daily.minute_read', { count: readingMinutes(body) })}</p>
      {children}
    </header>
  );
}

// ---------------------------------------------------------------- the teaching

export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|\*(.+?)\*/g;
  let last = 0;
  let k = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[1] !== undefined ? <strong key={k++}>{m[1]}</strong> : <em key={k++}>{m[2]}</em>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** A Bible reference ("John 10:10", "1 Corinthians 15:57", "Genèse 1.26-28") shortly followed by the quoted verse. */
const VERSE = /((?:[1-3] )?\p{Lu}\p{L}+ \d+[:.]\d+(?:-\d+)?)([^"«“]{0,40}?)(?:"([^"]{30,})"|“([^”]{30,})”|«\s*([^»]{30,}?)\s*»)/gu;

/** One ordinary paragraph. A quoted verse that ends its sentence is set in its own box, with the reference under it; a verse the
 *  sentence carries on from ("…," which means…) stays in the line, so no paragraph starts in the middle of a sentence. */
function paragraph(text: string, key: number, first: boolean): ReactNode {
  const parts: ReactNode[] = [];
  let from = 0;
  let n = 0;
  for (const m of text.matchAll(VERSE)) {
    const [whole, reference, between, plain, curly, french] = m;
    if (m.index < from) continue;
    const quoted = french ?? plain ?? curly;
    const after = text.slice(m.index + whole.length);
    const rest = after.replace(/^[\s.]+/, '');
    const ends = /[.!?…]['’]?$/.test(quoted) || /^\s*(\.|$)/.test(after);
    if (!ends || (rest && !/^[\p{Lu}\d«"“(]/u.test(rest))) continue;
    const lead = text.slice(from, m.index) + reference + between.trimEnd();
    parts.push(<p key={`p${n}`} className={first && n === 0 ? 'first' : undefined}>{inline(lead)}</p>);
    parts.push(
      <blockquote key={`q${n}`}>
        {french ? `« ${french} »` : `“${quoted}”`}
        <cite>{reference}</cite>
      </blockquote>,
    );
    from = text.length - rest.length;
    n++;
  }
  if (n === 0) return <p key={key} className={first ? 'first' : undefined}>{inline(text)}</p>;
  if (from < text.length) parts.push(<p key="rest">{inline(text.slice(from))}</p>);
  return <div key={key} className="reading-verse">{parts}</div>;
}

const TODAY = /^\*\*(Today|Aujourd'hui|Aujourd’hui)\s*\.\*\*\s*/i;
const REMEMBER = /^\*\*(Remember|Retenez|À retenir)\s*\.\*\*\s*$/i;
const SAY = /^\*\*(Say|Dites)\s*:\*\*\s*/i;
const SHARE = /^\*\*(Share|Partagez)\s*:\*\*\s*/i;
const SOURCE = /^\*\*Source\s*:\*\*/i;
/** A whole paragraph in italics: a prayer or a confession to say. */
const PRAYER = /^\*(?!\*)(.+[^*])\*$/;

function box(key: number, kind: string, icon: string, title: string, children: ReactNode) {
  return (
    <div key={key} className={`reading-box reading-${kind}`}>
      <p className="reading-label" aria-hidden="true">{icon} {title}</p>
      {children}
    </div>
  );
}

export function ReadingText({ body }: { body: string }) {
  const blocks: ReactNode[] = [];
  const lines = body.split('\n');
  let i = 0;
  let k = 0;
  let first = true;
  const list = (starts: (line: string) => boolean, strip: RegExp) => {
    const items: string[] = [];
    while (i < lines.length && starts(lines[i].trim())) items.push(lines[i++].trim().replace(strip, ''));
    return items;
  };
  const points = () => list((l) => l.startsWith('- '), /^- /);
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }
    if (line.startsWith('> ')) {
      // A verse set on its own line in a teaching guide: "> the words ~ Mark 11:23".
      const [quoted, reference] = line.slice(2).split(' ~ ');
      blocks.push(
        <blockquote key={k++}>
          {quoted}
          {reference && <cite>{reference}</cite>}
        </blockquote>,
      );
      i++;
    } else if (line.startsWith('## ')) {
      blocks.push(<h2 key={k++}>{inline(line.slice(3))}</h2>);
      i++;
    } else if (/^\d+\.\s/.test(line)) {
      const items = list((l) => /^\d+\.\s/.test(l), /^\d+\.\s+/);
      blocks.push(
        <ol key={k++}>
          {items.map((it, j) => (
            <li key={j}>
              <span aria-hidden="true">{j + 1}</span>
              <div>{inline(it)}</div>
            </li>
          ))}
        </ol>,
      );
    } else if (line.startsWith('- ')) {
      blocks.push(<ul key={k++}>{points().map((it, j) => <li key={j}>{inline(it)}</li>)}</ul>);
    } else if (REMEMBER.test(line)) {
      const word = REMEMBER.exec(line)![1];
      i++;
      const items = points();
      blocks.push(box(k++, 'remember', '📌', word, <ul>{items.map((it, j) => <li key={j}>{inline(it)}</li>)}</ul>));
    } else {
      const today = TODAY.exec(line);
      const say = SAY.exec(line);
      const share = SHARE.exec(line);
      const prayer = PRAYER.exec(line);
      if (today) blocks.push(box(k++, 'today', '☀️', today[1], <p>{inline(line.slice(today[0].length))}</p>));
      else if (say) blocks.push(box(k++, 'pray', '🙏', say[1], <p>{inline(line.slice(say[0].length))}</p>));
      else if (share) blocks.push(box(k++, 'share', '📤', share[1], <p>{inline(line.slice(share[0].length))}</p>));
      else if (SOURCE.test(line)) blocks.push(<p key={k++} className="reading-source">{inline(line)}</p>);
      else if (prayer) blocks.push(box(k++, 'pray', '🙏', '', <p>{prayer[1]}</p>));
      else {
        // A bold instruction line ("**Read this scripture aloud:**") takes no large first letter.
        const opens = first && !line.startsWith('**');
        blocks.push(paragraph(line, k++, opens));
        if (opens) first = false;
      }
      i++;
    }
  }
  return <div className="reading-body" data-testid="daily-body">{blocks}</div>;
}
