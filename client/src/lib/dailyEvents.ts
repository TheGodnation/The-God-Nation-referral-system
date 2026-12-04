import { api } from './api';
import { visitDetails } from './trackVisit';

export type DailyEventKind = 'OPENED' | 'READ_END' | 'JOIN_TAP' | 'SHARED' | 'QUESTION_TAP' | 'WHATSAPP_TAP';

/**
 * Tells the app what a visitor did on a shared day's page (opened it, reached the end of the teaching, tapped Join or a Share
 * button), with where they came from, so the central admin sees it in the daily records. Anonymous; never blocks the page.
 */
export function sendDailyEvent(dayId: string, kind: DailyEventKind): void {
  try {
    const d = visitDetails(window.location.search, document.referrer, window.location.pathname);
    void api
      .post(`/api/daily-share/${encodeURIComponent(dayId)}/event`, { kind, utmSource: d.utmSource, fbclid: d.fbclid, ttclid: d.ttclid, gclid: d.gclid, referrer: d.referrer })
      .catch(() => {});
  } catch {
    /* counting never gets in the way */
  }
}
