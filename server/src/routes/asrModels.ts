import { Router } from 'express';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { requireMember } from '../lib/memberAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { isCentralAdminPerson } from '../lib/centralAdmin';

// The files of TinyASR (github.com/dkaraush/tinyasr, Apache 2.0), which writes a voice message down on the phone itself: the sound
// never leaves it. Nothing third-party is kept in this repository: each file is fetched once from one fixed version, checked against
// its fingerprint, and then served from this server. On trial: the National Coordinator only.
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

async function fetchChecked(name: string): Promise<string> {
  const f = ASR_FILES[name];
  const at = path.join(folder(), f.sha256);
  try {
    if ((await fs.stat(at)).size === f.bytes) return at;
  } catch {
    /* not here yet */
  }
  const res = await fetch(SOURCE + f.path, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`the source answered ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== f.sha256) throw new Error('the file is not the expected one');
  await fs.mkdir(folder(), { recursive: true });
  await fs.writeFile(`${at}.part`, data);
  await fs.rename(`${at}.part`, at);
  return at;
}

export const asrModelRoutes = Router();
asrModelRoutes.use(requireMember);
asrModelRoutes.get('/:name', asyncHandler(async (req, res) => {
  if (!(await isCentralAdminPerson(req.member!.personId))) return res.status(403).json({ error: 'Forbidden.' });
  const name = req.params.name;
  if (!Object.prototype.hasOwnProperty.call(ASR_FILES, name)) return res.status(404).json({ error: 'No such file.' });
  let at: string;
  try {
    const wait = coming.get(name) ?? fetchChecked(name).finally(() => coming.delete(name));
    coming.set(name, wait);
    at = await wait;
  } catch (err) {
    console.error('[asr] could not fetch a file', { name, error: err instanceof Error ? err.message : String(err) });
    return res.status(502).json({ error: 'The file could not be fetched. Please try again.' });
  }
  res.type(name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
  // no-transform: pieces are asked for by their place in the file, so the file is sent as it is, never compressed on the way.
  res.set('Cache-Control', 'private, max-age=31536000, immutable, no-transform');
  res.sendFile(at);
}));
