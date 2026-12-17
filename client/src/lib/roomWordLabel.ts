import type { TFunction } from 'i18next';

/**
 * The name of one of the leader's ordered words in the Headquarters room (the founder, 17 December 2026): a direction is "Direction
 * for tonight" when it is the only one, then "First direction", "Second direction"…; a teaching is "My teaching for tonight" when
 * it is the only one, then "Teaching · Part 1", "Part 2"… so anyone who comes in late can follow from the first.
 */
export function roomWordLabel(t: TFunction, w: { kind: 'DIRECTION' | 'TEACHING' | 'PRAYER_CALL'; seq: number; of: number }): string {
  if (w.kind === 'DIRECTION') {
    if (w.of <= 1) return t('room.label_direction_one');
    const ord = w.seq <= 10 ? t(`room.ord_${w.seq}`) : t('room.ord_n', { n: w.seq });
    return t('room.label_direction_n', { ord });
  }
  if (w.kind === 'PRAYER_CALL') return w.of <= 1 ? t('room.label_call_one') : t('room.label_call_n', { n: w.seq });
  return w.of <= 1 ? t('room.label_teaching_one') : t('room.label_teaching_n', { n: w.seq });
}
