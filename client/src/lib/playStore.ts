import { isStoreApp } from './storeApp';

// The way to the Play Store that keeps the invitation. When someone opens an invitation link (or an ad), where they came from is kept
// on the phone for 30 days; the store address then carries it, and the app reads it after the install (mobile/src/core/installInvite.ts).

const PACKAGE = 'org.thegodnationacademy.org';
const KEY = 'gn_invite';
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const SAFE = /^[A-Za-z0-9_.-]{1,64}$/;

export interface Invite {
  ref?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
}

/** Keeps who invited this visitor. A later visit without an invitation never replaces one with it (as on the server). */
export function rememberInvite(v: Invite): void {
  if (!v.ref && !v.utmSource) return;
  try {
    if (!v.ref && readInvite().ref) return;
    const { ref, utmSource, utmMedium, utmCampaign, utmContent } = v;
    localStorage.setItem(KEY, JSON.stringify({ ref, utmSource, utmMedium, utmCampaign, utmContent, at: Date.now() }));
  } catch {
    /* no storage: the store address simply carries no invitation */
  }
}

function readInvite(): Invite {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (v && typeof v.at === 'number' && Date.now() - v.at < KEEP_MS) return v as Invite;
  } catch {
    /* unreadable */
  }
  return {};
}

/** The app's page in the Play Store, with the invitation inside. */
export function playStoreUrl(): string {
  const v = readInvite();
  const words = ([['ref', v.ref], ['utm_source', v.utmSource ?? (v.ref ? 'invite' : 'website')], ['utm_medium', v.utmMedium], ['utm_campaign', v.utmCampaign], ['utm_content', v.utmContent]] as const)
    .filter(([, value]) => value && SAFE.test(value))
    .map(([k, value]) => `${k}=${value}`)
    .join('&');
  return `https://play.google.com/store/apps/details?id=${PACKAGE}&referrer=${encodeURIComponent(words)}`;
}

/** Only an Android phone's browser is offered the Play Store (never the app itself, an iPhone or a computer). */
export function canUsePlayStore(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent) && !isStoreApp();
}
