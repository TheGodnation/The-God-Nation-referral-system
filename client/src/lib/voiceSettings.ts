// Whether the voice clean-up is used when recording (warmth, noise gate, compressor on top of the phone's own voice cleaner). It is
// SWITCHED OFF: the phone's plain microphone is recorded (at 64 kbps, see voiceCapture), because that extra processing made voices
// sound noisy and harsh. Playback evens out the loudness of every note instead (see voiceLevel), with no processing of the voice.
let on = false;

export const voiceProcessingOn = (): boolean => on;

/** Switches the tuning on or off (used by tests, and later when the tuning is worked on again). */
export function setVoiceProcessing(value: boolean): void {
  on = value;
}

// Whether a voice note is played through the loudness-levelling step (a quiet note lifted, peaks held back; see voiceLevel). It is
// SWITCHED OFF (11 December 2026): the voices of the meditation and prayer card, played straight from the file, sounded clearer than
// the chat voice notes, so every voice is now played the same way, straight, with nothing added. Switch back on only to work on it.
let levelling = false;

export const voiceLevellingOn = (): boolean => levelling;

/** Switches the loudness levelling of played voice notes on or off (used by tests, and later when it is worked on again). */
export function setVoiceLevelling(value: boolean): void {
  levelling = value;
}
