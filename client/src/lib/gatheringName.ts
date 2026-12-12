/** The card's name: "Corporate meditation", or "Corporate meditation and prayer" when the leader switched on prayer.
 *  Older "Group prayer" events keep their name. Returns an i18n key. */
export function gatheringKicker(kind: string | null | undefined, topicsOn: boolean | null | undefined): string {
  if (kind === 'PRAYER') return 'gathering.kicker_prayer';
  return topicsOn ? 'gathering.kicker_meditation_prayer' : 'gathering.kicker_meditation';
}
