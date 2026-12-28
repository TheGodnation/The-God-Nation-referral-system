import { describe, it, expect, vi, afterEach } from 'vitest';
import { startRecorder } from '../lib/voiceCapture';

// An older phone may refuse the recorder the first way it is asked: the plain one is tried, and only then is the person told.
const made: (MediaRecorderOptions | undefined)[] = [];
function fake(refuse: number) {
  let tries = 0;
  return class {
    ondataavailable: unknown = null;
    constructor(_s: MediaStream, o?: MediaRecorderOptions) {
      made.push(o);
    }
    start() {
      tries += 1;
      if (tries <= refuse) throw new Error('There was an error starting the MediaRecorder.');
    }
  };
}
afterEach(() => {
  made.length = 0;
  vi.unstubAllGlobals();
});

describe('starting a recording', () => {
  const stream = {} as MediaStream;
  it('asks the chosen way first, then the plain way', () => {
    vi.stubGlobal('MediaRecorder', fake(1));
    expect(startRecorder(stream, { mimeType: 'audio/webm' }, () => {})).toBeTruthy();
    expect(made).toEqual([{ mimeType: 'audio/webm' }, undefined]);
  });
  it('says so when the phone cannot record at all', () => {
    vi.stubGlobal('MediaRecorder', fake(2));
    expect(() => startRecorder(stream, { mimeType: 'audio/webm' }, () => {})).toThrow();
  });
});
