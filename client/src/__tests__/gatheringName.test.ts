import { describe, expect, it } from 'vitest';
import { gatheringKicker } from '../lib/gatheringName';

describe('corporate meditation card name', () => {
  it('is "Corporate meditation", or "… and prayer" when prayer is switched on; older group prayers keep their name', () => {
    expect(gatheringKicker('MEDITATION', false)).toBe('gathering.kicker_meditation');
    expect(gatheringKicker('MEDITATION', true)).toBe('gathering.kicker_meditation_prayer');
    expect(gatheringKicker('PRAYER', true)).toBe('gathering.kicker_prayer');
  });
});
