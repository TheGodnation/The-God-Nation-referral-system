import { useRef, type ReactNode } from 'react';
import { Animated, PanResponder } from 'react-native';

// Sliding a message to the right answers it, as on the website. Only a clearly sideways move counts, so scrolling is never disturbed.

const REPLY_AT = 56;

export function SwipeRow({ enabled, onReply, children }: { enabled: boolean; onReply: () => void; children: ReactNode }) {
  const x = useRef(new Animated.Value(0)).current;
  const latest = useRef({ enabled, onReply });
  latest.current = { enabled, onReply };
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => latest.current.enabled && g.dx > 14 && g.dx > Math.abs(g.dy) * 2.5,
      onPanResponderMove: (_e, g) => x.setValue(Math.max(0, Math.min(g.dx, REPLY_AT + 16))),
      onPanResponderRelease: (_e, g) => {
        if (g.dx >= REPLY_AT) latest.current.onReply();
        back();
      },
      onPanResponderTerminate: () => back(),
    }),
  ).current;
  const back = () => Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
  return <Animated.View {...pan.panHandlers} style={{ transform: [{ translateX: x }] }}>{children}</Animated.View>;
}
