import { useMemo, useState } from 'react';
import { StyleSheet, Text, type TextStyle } from 'react-native';
import { parseInline, type Inline } from '../core/richText';
import { t } from '../core/texts';

// The words of a message: *bold*, _italic_, ~struck~ and links that can be tapped. Very long messages show their beginning first.

const LONG_CHARS = 900;
const LONG_LINES = 16;

export function RichText({ text, style, onLink, onHold, lines = LONG_LINES, longFrom = LONG_CHARS }: {
  text: string; style?: TextStyle; onLink: (href: string) => void; onHold: () => void; lines?: number; longFrom?: number;
}) {
  const parts = useMemo(() => parseInline(text), [text]);
  const [open, setOpen] = useState(false);
  const long = text.length > longFrom || text.split('\n').length > lines + 4;
  return (
    <>
      <Text style={[styles.body, style]} numberOfLines={long && !open ? lines : undefined}>{draw(parts, onLink, onHold)}</Text>
      {long && <Text style={styles.more} onPress={() => setOpen(!open)} suppressHighlighting>{t(open ? 'read_less' : 'read_more')}</Text>}
    </>
  );
}

function draw(parts: Inline[], onLink: (href: string) => void, onHold: () => void) {
  return parts.map((p, i) =>
    p.t === 'text' ? p.v
    : p.t === 'link' ? <Text key={i} style={styles.link} onPress={() => onLink(p.href)} onLongPress={onHold} accessibilityRole="link">{p.v}</Text>
    : <Text key={i} style={p.t === 'b' ? styles.bold : p.t === 'i' ? styles.italic : styles.struck}>{draw(p.c, onLink, onHold)}</Text>,
  );
}

const styles = StyleSheet.create({
  body: { fontSize: 16, color: '#0f172a' },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  struck: { textDecorationLine: 'line-through' },
  link: { color: '#0369a1', textDecorationLine: 'underline' },
  more: { fontSize: 14, fontWeight: '700', color: '#16349a', paddingTop: 4, paddingBottom: 2 },
});
