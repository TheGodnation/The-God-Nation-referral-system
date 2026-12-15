import { useEffect, useState } from 'react';
import { cachedGet } from '../../lib/cachedGet';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { programmeTotal, type SchoolSummary } from './schoolBits';

// "Walking with you": the student's journey through the books as a row of dots (green = done, gold = the book in hand), and the
// numbers behind it. Only for someone who is studying (their training is running).

export interface Journey {
  done: number;
  total: number;
  /** The order number of the book in hand (null when every book is done or none is open). */
  current: number | null;
}

export function journeyOf(summary: SchoolSummary | null | undefined): Journey | null {
  if (!summary || summary.enrollment !== 'ACTIVE') return null;
  const books = [...summary.books].sort((a, b) => a.trainingOrder - b.trainingOrder);
  const total = programmeTotal(summary) || books.length;
  if (total === 0) return null;
  const done = books.filter((b) => b.credited || b.exam?.passed).length;
  const current = books.find((b) => b.unlocked && !b.exam?.passed && !b.credited)?.trainingOrder ?? null;
  return { done: Math.min(done, total), total, current };
}

/** The journey of the signed-in member, or null while unknown / not studying. Kept on the phone like the Learn page. */
export function useMyJourney(enabled = true): Journey | null {
  const { member } = useMemberAuth();
  const [journey, setJourney] = useState<Journey | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    cachedGet<{ training?: SchoolSummary }>('/api/member/exam-world', `exam-world:${member?.personId ?? ''}`)
      .then((r) => alive && setJourney(journeyOf(r.data?.training ?? null)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [enabled, member?.personId]);
  return enabled ? journey : null;
}

export function JourneyDots({ journey, className = '' }: { journey: Journey; className?: string }) {
  return (
    <div className={`flex gap-[3px] ${className}`} role="img" aria-label={`${journey.done} / ${journey.total}`} data-testid="journey-dots">
      {Array.from({ length: journey.total }, (_, i) => {
        const done = i < journey.done;
        const now = !done && journey.current === i + 1;
        return <span key={i} className={`h-2 flex-1 rounded ${done ? 'bg-emerald-600' : now ? 'bg-amber-400' : 'bg-slate-200'}`} data-state={done ? 'done' : now ? 'now' : 'todo'} />;
      })}
    </div>
  );
}
