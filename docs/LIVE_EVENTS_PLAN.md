# Live events (LiveKit): plan agreed with the founder, 25 December 2026

**What:** the founder hosts a live event in an assembly (for example the evening meditation and prayer). He speaks, the members listen. He then "opens the door": members raise a hand, wait in a visible line, and speak one at a time. Everyone else listens. This may replace the current Meditation & Prayer Room later (to be decided after the first live event works).

**Decided**
- One speaker at a time; only the host gives or takes a turn; nobody can unmute themselves; only members of that assembly can join.
- Time per turn: default 3 minutes, the host can change it (and add a minute or stop a turn). A warning at 30 seconds left, then the microphone switches off.
- The line of raised hands is visible to everyone ("You are 3rd"); "Up next" is shown; the next person gets a personal alert; the person called has about 15 seconds to tap "Start speaking", else the line moves on.
- The host sees who is listening (faces and names), the raised hands in order, and can call the first in line or any person, including someone who did not raise a hand.
- A red "LIVE" card appears in the assembly chat with a phone alert.

**Proposed (founder to confirm):** audio only to begin with (video for the host later); recording of events: not yet decided.

**Design:** `docs/live-events/design.html` (six phone screens: listening, door open with the line, "it's your turn", speaking with the 30-second warning, the host's control panel, the LIVE card in the chat).

**Technical outline:** a separate LiveKit project "God Nation" (own keys, not GoSolv's). Render settings: `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` (entered by the founder in Render's secure settings, never in chat). The server issues a listen-only token to members and a speaker token to the host, promotes the called person to speaker and back to listener with LiveKit's server API, and keeps the line, the timer and the order. Website first (livekit-client), then the phone app (`@livekit/react-native`, needs a new build).
