import { Router } from 'express';
import { requireMember } from '../lib/memberAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { ASR_FILES, fetchChecked } from '../lib/asrFiles';

export { ASR_FILES };

// The files of TinyASR for the phone (see lib/asrFiles.ts). On trial: the National Coordinator only.
const coming = new Map<string, Promise<string>>();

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
