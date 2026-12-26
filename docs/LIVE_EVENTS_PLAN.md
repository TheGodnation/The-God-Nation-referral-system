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

## Two languages (question from the founder, 26 December 2026)

Agreed by the founder on 26 December 2026 (built): everyone hears the original voice; a **caption panel** shows what is said in the reader's own language, a few seconds behind, marked "automatic translation". Each viewer chooses English, Français or Off. Design: `docs/live-events/captions-design.html`.
- How: the speaker's device cuts the voice into short pieces at natural pauses (3 to 10 seconds) and sends each to the server; the server transcribes and translates it (the same Gemini pipeline already used for voice translation in the rooms), keeps the lines (so a transcript exists afterwards) and signals the listeners, whose screens fetch the new lines. A glossary (Evangelist, King's Tokens, God Nation, names) is added to the request.
- The line of raised hands shows each person's language (EN / FR) so the host can alternate.
- Later options: two language rooms with human interpreters (LiveKit supports several rooms); spoken translation (heavier and slower; not now).
- Honest limits: a delay of about 3 to 8 seconds; accents, a bad line or Bible names can cause mistakes.

**As built:** the speaker's page (the host, or the person whose turn it is) cuts the microphone into clips at natural pauses (3.5 to 9 seconds; silence is not sent) and posts them to `/api/live-events/:id/captions`; the server writes down and translates each clip in ONE call of the light Gemini model (`transcribeAndTranslateClip`), keeps it in `LiveCaption` (so a two-language transcript exists afterwards) and signals the group; every page reads the captions after the last one it has and shows them in English, Français or Off (the choice is kept on the phone). Only the host and the speaking person can post; the server accepts one clip per 1.2 seconds per event. If the translation service is busy a clip is skipped. Note: the Gemini key is on the free tier at present (see lib/translation.ts); about 7 clips a minute are sent while someone speaks.
