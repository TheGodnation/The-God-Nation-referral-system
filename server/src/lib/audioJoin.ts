import fs from 'fs/promises';
import { createWriteStream } from 'fs';
import os from 'os';
import path from 'path';
import { pipeline } from 'stream/promises';
import { ffmpegAvailable, runFfmpeg } from './prayerMixServer';
import { getObjectStream, putObject } from './storage';

// Puts one recording after another ("Add more at the end" of a teaching part). The result is a compact AAC file (mono, 48 kbit/s)
// with its index at the front so a phone starts playing at once.

export async function joinAudio(firstKey: string, secondKey: string, destKey: string): Promise<{ mimeType: string; byteSize: number }> {
  if (!(await ffmpegAvailable())) throw new Error('The audio tool is not available');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'join-'));
  try {
    const paths: string[] = [];
    for (const [i, key] of [firstKey, secondKey].entries()) {
      const got = await getObjectStream({ storageKey: key });
      if (!got) throw new Error('A recording could not be read');
      const file = path.join(dir, `in${i}`);
      await pipeline(got.body as NodeJS.ReadableStream, createWriteStream(file));
      paths.push(file);
    }
    const out = path.join(dir, 'joined.m4a');
    const graph = '[0:a]aresample=24000,aformat=channel_layouts=mono[a0];[1:a]aresample=24000,aformat=channel_layouts=mono[a1];[a0][a1]concat=n=2:v=0:a=1[out]';
    await runFfmpeg(['-hide_banner', '-nostdin', '-y', '-i', paths[0], '-i', paths[1], '-filter_complex', graph, '-map', '[out]', '-ac', '1', '-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart', out]);
    const body = await fs.readFile(out);
    if (body.length === 0) throw new Error('Nothing was made');
    await putObject({ storageKey: destKey, body, mimeType: 'audio/mp4' });
    return { mimeType: 'audio/mp4', byteSize: body.length };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
