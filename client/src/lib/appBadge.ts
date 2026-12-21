// The red number on the app's icon (Badging API): iPhone from the Home Screen, Android where the phone supports it. It shows how many
// chats have something new (like WhatsApp), set whenever the app learns the real number and cleared when nothing is new or the
// member signs out. Where the phone does not support it nothing happens. Never throws.

type BadgeNavigator = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

export function setAppBadgeCount(count: number): void {
  try {
    const nav = navigator as BadgeNavigator;
    const n = Math.max(0, Math.floor(Number(count) || 0));
    if (n > 0 && typeof nav.setAppBadge === 'function') void nav.setAppBadge(n).catch(() => {});
    else if (typeof nav.clearAppBadge === 'function') void nav.clearAppBadge().catch(() => {});
    else if (n === 0 && typeof nav.setAppBadge === 'function') void nav.setAppBadge(0).catch(() => {});
  } catch {
    /* not supported */
  }
}
