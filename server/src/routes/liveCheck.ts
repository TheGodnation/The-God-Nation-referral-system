import { Router } from 'express';
import { requireMember } from '../lib/memberAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { agoraProblems, agoraSettings } from '../lib/liveAgora';
import { liveKitProblems, liveKitSettings, readLiveKitEnv, roomService } from '../lib/liveKit';

// GET /api/member/central-live-check — for the central admin only: are the LiveKit settings on the server right, and can the server
// really reach the project? It never shows a value, only plain words.
const router = Router();
router.use(requireMember);

router.get('/', asyncHandler(async (req, res) => {
  if (!(await isCentralAdminPerson(req.member!.personId))) return res.status(403).json({ error: 'Forbidden.' });
  const raw = readLiveKitEnv();
  const problems = liveKitProblems(raw);
  const present = { LIVEKIT_URL: Boolean(raw.url), LIVEKIT_API_KEY: Boolean(raw.apiKey), LIVEKIT_API_SECRET: Boolean(raw.apiSecret) };
  const agora = { configured: agoraSettings() !== null, problems: agoraProblems(), present: { AGORA_APP_ID: Boolean(process.env.AGORA_APP_ID?.trim()), AGORA_APP_CERTIFICATE: Boolean(process.env.AGORA_APP_CERTIFICATE?.trim()) } };
  const settings = liveKitSettings();
  if (!settings) return res.json({ ok: false, present, problems, reachable: null, agora });
  try {
    const rooms = await roomService(settings).listRooms();
    return res.json({ ok: true, present, problems: [], reachable: true, openRooms: rooms.length, agora });
  } catch (err) {
    const text = String((err as Error)?.message ?? err).slice(0, 200).replace(/API[A-Za-z0-9]{6,}/g, 'API…');
    return res.json({ ok: false, present, problems: ['The settings look right, but LiveKit did not accept them (the key and the secret may not belong together): ' + text], reachable: false, agora });
  }
}));

export const memberLiveCheckRoutes = router;
