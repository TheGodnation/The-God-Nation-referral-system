import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';

// The files of TinyASR (github.com/dkaraush/tinyasr, Apache 2.0), which writes a voice message down on the phone itself: the sound
// never leaves it. Nothing third-party is kept in this repository: each file is fetched once from one fixed version, checked against
// its fingerprint. Used by the phone (routes/asrModels.ts) and by the server itself (lib/asrServer.ts).
const SOURCE = 'https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/';

export const ASR_FILES: Record<string, { path: string; sha256: string; bytes: number }> = {
  'tinyasr.wasm': { path: 'web/tinyasr.wasm', sha256: 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7', bytes: 885977 },
  'tinyasr-relaxed.wasm': { path: 'web/tinyasr-relaxed.wasm', sha256: '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d', bytes: 881201 },
  'vad.onnx.gz': { path: 'models/silero_vad.onnx.gz', sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13', bytes: 1936861 },
  'lid.bin.gz': { path: 'models/tinylid.bin.gz', sha256: '3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79', bytes: 3878012 },
  'para.tpar.gz': { path: 'models/tinypar.tpar.gz', sha256: 'e8b35212b43fd673de7fd86ced813fe44a2b126132a52b1c394d227e04917f4c', bytes: 714848 },
  'en.tzf.gz': { path: 'models/en-es-it-pt.tzf.gz', sha256: '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20', bytes: 32201841 },
  'fr.tzf.gz': { path: 'models/fr-de.tzf.gz', sha256: 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226', bytes: 32274593 },
};

const folder = () => path.join(os.tmpdir(), 'asr-models');
const coming = new Map<string, Promise<string>>();

export async function fetchChecked(name: string): Promise<string> {
  const f = ASR_FILES[name];
  const at = path.join(folder(), f.sha256);
  try {
    if ((await fs.stat(at)).size === f.bytes) return at;
  } catch {
    /* not here yet */
  }
  const res = await fetch(SOURCE + f.path, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok || !res.body) throw new Error(`the source answered ${res.status}`);
  await fs.mkdir(folder(), { recursive: true });
  // Straight to the disk, a piece at a time: the server is small, and these files are big.
  const part = `${at}.part`;
  const hash = createHash('sha256');
  const out = await fs.open(part, 'w');
  try {
    for await (const piece of res.body as unknown as AsyncIterable<Uint8Array>) {
      hash.update(piece);
      await out.write(piece);
    }
  } finally {
    await out.close();
  }
  if (hash.digest('hex') !== f.sha256) {
    await fs.rm(part, { force: true });
    throw new Error('the file is not the expected one');
  }
  await fs.rename(part, at);
  return at;
}

