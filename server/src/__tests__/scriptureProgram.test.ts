import { describe, it, expect } from 'vitest';
import { findMember, momentOf, readProgram, shareOut, timesFor, type Person } from '../lib/scriptureProgram';

// Reading a pasted program, finding the members, and sharing the days out equally.
const one = (line: string) => readProgram(line, '2026-12-27')[0];

describe('reading the pasted list', () => {
  it('one person per line, however it is written: numbers, dashes, stars, English or French', () => {
    expect(one('Marie Example, Psalm 23:1–3')).toMatchObject({ name: 'Marie Example', scriptures: ['Psalm 23:1-3'], weekday: null, date: null, minute: null, guidance: null });
    expect(one('12. *Joseph Example* - John 15:4-7')).toMatchObject({ name: 'Joseph Example', scriptures: ['John 15:4-7'] });
    expect(one('• Paul Exemple : 1 Corinthiens 13.4-7')).toMatchObject({ name: 'Paul Exemple', scriptures: ['1 Corinthiens 13.4-7'] });
    expect(one('Ésaïe Exemple\tÉsaïe 40:31')).toMatchObject({ name: 'Ésaïe Exemple', scriptures: ['Ésaïe 40:31'] });
    expect(one('Ruth Example')).toMatchObject({ name: 'Ruth Example', scriptures: [] });
    // Names that are also books of the Bible.
    expect(one('John Mark Example, Mark 11:22-24')).toMatchObject({ name: 'John Mark Example', scriptures: ['Mark 11:22-24'] });
  });
  it('several scriptures, a word of guidance, a day, a date, a time, a phone number', () => {
    expect(one('Marie Example, Psalm 23:1-3, Romans 8:14, rest in the Shepherd')).toMatchObject({ name: 'Marie Example', scriptures: ['Psalm 23:1-3', 'Romans 8:14'], guidance: 'rest in the Shepherd' });
    expect(one('Monday 6am Marie Example John 3:16')).toMatchObject({ name: 'Marie Example', weekday: 1, minute: 360, scriptures: ['John 3:16'] });
    expect(one('Marie Exemple, vendredi 19h30, Jean 3:16')).toMatchObject({ name: 'Marie Exemple', weekday: 5, minute: 1170, scriptures: ['Jean 3:16'] });
    expect(one('Marie Example, 4 January, 7:00 pm')).toMatchObject({ date: '2027-01-04', weekday: null, minute: 1140 });
    expect(one('Marie Exemple 05/01/2027 Psaume 1:1-3')).toMatchObject({ name: 'Marie Exemple', date: '2027-01-05', scriptures: ['Psaume 1:1-3'] });
    expect(one('Marie Example +237 677 11 22 33 Psalm 1:1')).toMatchObject({ name: 'Marie Example', phone: '+237677112233', scriptures: ['Psalm 1:1'] });
  });
  it('a day on a line of its own is the day of the people under it', () => {
    const lines = readProgram('Program\n\nMonday\nMarie Example, Psalm 1:1\nPaul Example\n\n*Tuesday 5 January*\nRuth Example', '2026-12-27');
    expect(lines.map((l) => [l.name, l.weekday, l.date])).toEqual([['Program', null, null], ['Marie Example', 1, null], ['Paul Example', 1, null], ['Ruth Example', null, '2027-01-05']]);
  });
});

describe('finding the members', () => {
  const members = [{ id: 'a', name: 'Marie Nkeng Example' }, { id: 'b', name: 'Paul Example', whatsappNumber: '+237677112233' }, { id: 'c', name: 'Ruth Example' }, { id: 'd', name: 'Example Ruth' }];
  it('by the name in any order, by part of it, by the phone number; two with one name are for the National Coordinator to choose', () => {
    expect(findMember({ name: 'example nkeng marie', phone: null }, members).personId).toBe('a');
    expect(findMember({ name: 'Sister Marie Nkeng', phone: null }, members).personId).toBe('a');
    expect(findMember({ name: 'P. E.', phone: '677112233' }, members).personId).toBe('b');
    const twins = findMember({ name: 'Ruth Example', phone: null }, members);
    expect(twins.personId).toBeNull();
    expect(twins.candidates.map((c) => c.id)).toEqual(['c', 'd']);
    expect(findMember({ name: 'Nobody Here', phone: null }, members)).toEqual({ personId: null, candidates: [] });
  });
});

describe('sharing out the days', () => {
  const now = momentOf('2027-01-01', 0);
  const people = (n: number, over: Partial<Person> = {}): Person[] => Array.from({ length: n }, (_, i) => ({ personId: `p${i}`, scriptures: [`Psalm ${i + 1}:1`, `John ${i + 1}:1`], guidance: null, weekday: null, date: null, minute: null, ...over }));
  const s = { startDate: '2027-01-04', days: 30, perDay: [3, 2, 3, 2, 3, 2, 2], times: [360, 780, 1140] };
  it('equally: nobody teaches two times more than another, never twice in a day, each time with their next scripture', () => {
    const { turns, without } = shareOut(people(34), s, now);
    expect(without).toEqual([]);
    const count = new Map<string, number>();
    for (const t of turns) count.set(t.personId, (count.get(t.personId) ?? 0) + 1);
    expect(Math.max(...count.values()) - Math.min(...count.values())).toBeLessThanOrEqual(1);
    expect(turns.filter((t) => t.date === '2027-01-04').map((t) => t.minute)).toEqual([360, 780, 1140]);
    expect(turns.filter((t) => t.date === '2027-01-05').map((t) => t.minute)).toEqual([360, 1140]);
    const mine = turns.filter((t) => t.personId === 'p0');
    expect(mine.map((t) => t.scripture).slice(0, 2)).toEqual(['Psalm 1:1', 'John 1:1']);
    expect(new Set(turns.map((t) => `${t.personId} ${t.date}`)).size).toBe(turns.length);
  });
  it('without a limit: "until everybody has taught once"; more people than the period can take are named', () => {
    const all = shareOut(people(200), { ...s, days: 0 }, now);
    expect(all.turns).toHaveLength(200);
    expect(shareOut(people(200), s, now).without.length).toBe(200 - shareOut(people(200), s, now).turns.length);
  });
  it('a day of the list is kept: a weekday, or one date; times already past are not used', () => {
    const list = [...people(4), { ...people(1)[0], personId: 'mon', weekday: 1 }, { ...people(1)[0], personId: 'date', date: '2027-01-06', minute: 1200 }];
    const { turns } = shareOut(list, s, now);
    expect(turns.filter((t) => t.personId === 'mon').every((t) => new Date(`${t.date}T00:00:00Z`).getUTCDay() === 1)).toBe(true);
    expect(turns.some((t) => t.personId === 'mon')).toBe(true);
    expect(turns.filter((t) => t.personId === 'date').map((t) => [t.date, t.minute])).toEqual([['2027-01-06', 1200]]);
    const late = shareOut(people(5), s, momentOf('2027-01-04', 800));
    expect(late.turns[0]).toMatchObject({ date: '2027-01-04', minute: 1140 });
  });
  it('two teachings with three times: morning and evening', () => {
    expect(timesFor(2, [1140, 360, 780])).toEqual([360, 1140]);
    expect(timesFor(1, [1140, 360])).toEqual([360]);
    expect(timesFor(5, [360, 1140])).toEqual([360, 1140]);
  });
});
