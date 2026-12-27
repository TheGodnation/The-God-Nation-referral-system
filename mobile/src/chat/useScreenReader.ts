import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Is the phone reading the screen aloud (TalkBack, VoiceOver)? Holding a finger or sliding is hard then: a plain button is shown instead. */
export function useScreenReader(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((v) => alive && setOn(v)).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return on;
}
