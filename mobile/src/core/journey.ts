// "Your journey" in a student's chat with the National Coordinator: how many books are done, and which is in hand
// (client/src/components/learn/JourneyDots.tsx; keep them the same).

export interface Journey { done: number; total: number; current: number | null }

export function journeyOf(answer: unknown): Journey | null {
  const s = (answer as any)?.training;
  if (!s || s.enrollment !== 'ACTIVE' || !Array.isArray(s.books)) return null;
  const books = [...s.books].sort((a: any, b: any) => a.trainingOrder - b.trainingOrder);
  const total = Math.max(books.length, Number(s.totalBooks) || 0);
  if (!total) return null;
  const done = books.filter((b: any) => b.credited || b.exam?.passed).length;
  return { done: Math.min(done, total), total, current: books.find((b: any) => b.unlocked && !b.exam?.passed && !b.credited)?.trainingOrder ?? null };
}
