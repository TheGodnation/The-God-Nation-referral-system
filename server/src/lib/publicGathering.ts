import { prisma } from './prisma';
import { centralAdminPerson } from './trainingWelcome';
import { stageOf, timelineOf } from './gatherings';
import { roundActive, roundEnd } from './prayerRounds';
import { suspendedIds } from './gatheringSuspension';
import { REACTION_KINDS, stepNow } from './gatheringRoom';

// A meditation or prayer card shared on WhatsApp or Facebook (decided by the founder on 6 December 2026): anyone with the link
// follows it live, read-only, without an account (https://thegodnationacademy.org/g/<eventId>?ref=CODE).
//   - Shown: the scripture, the directions and questions, the time line, how many are present and praying, the founder's word,
//     the prayer topics their authors left public, and the "Prayed together" recordings.
//   - Members are shown by their photo only, never by name, and nothing that would identify them (no person ids: a photo is
//     asked for by a reference that only works inside this gathering). Private prayer topics and members' own voice sharings are
//     never shown.
//   - Taking part (present, joining a prayer, giving a topic, sharing) needs registering.

type Face = { photo: string | null };
const FACES = 8;

/** A photo reference that works only through this gathering's public photo route. */
const photoRef = (eventId: string, kind: 'p' | 't' | 'v' | 'f' | 'm' | 'w' | 'h', id: string, has: boolean): string | null => (has ? `/api/public/gatherings/${eventId}/photo?of=${kind}:${id}` : null);

export async function publicGatheringInfo(eventId: string, lang: 'en' | 'fr', now = new Date()) {
  const event = await prisma.assemblyEvent.findUnique({ where: { id: eventId } });
  if (!event || !event.gatheringKind) return null;
  const french = lang === 'fr';
  const founder = await centralAdminPerson();
  const [presentCount, presences, founderSharing, sharingsCount, topics, rounds] = await Promise.all([
    prisma.gatheringPresence.count({ where: { eventId, startAt: { not: null } } }),
    prisma.gatheringPresence.findMany({ where: { eventId, startAt: { not: null } }, orderBy: { startAt: 'asc' }, take: FACES, select: { id: true, person: { select: { photoStorageKey: true } } } }),
    founder ? prisma.gatheringSharing.findFirst({ where: { eventId, personId: founder.id, mutedAt: null }, orderBy: { createdAt: 'desc' } }) : Promise.resolve(null),
    prisma.gatheringSharing.count({ where: { eventId, ...(founder ? { personId: { not: founder.id } } : {}) } }),
    prisma.prayerTopic.findMany({ where: { eventId, private: false }, orderBy: { createdAt: 'asc' }, select: { id: true, text: true, audioKey: true, audioDurationMs: true, createdAt: true, person: { select: { photoStorageKey: true } } } }),
    prisma.prayerRound.findMany({
      where: { eventId },
      orderBy: { startedAt: 'asc' },
      select: { id: true, topicId: true, title: true, startedAt: true, plannedMs: true, endedAt: true, instructionKey: true, instructionMs: true, mixKey: true, mixMs: true, mixVoices: true, topic: { select: { private: true } }, voices: { orderBy: { joinedAt: 'asc' }, select: { id: true, person: { select: { photoStorageKey: true } } } } },
    }),
  ]);
  // The room, read-only: the reactions counted, the comments by photo and words (no names), the closing word.
  const hidden = await suspendedIds(eventId, now);
  const [reactionCounts, listening, commentRows, closing] = await Promise.all([
    prisma.gatheringReaction.groupBy({ by: ['kind'], where: { eventId }, _count: { _all: true } }),
    prisma.gatheringPresence.count({ where: { eventId, lastPingAt: { gt: new Date(now.getTime() - 150_000) } } }),
    prisma.gatheringComment.findMany({ where: { eventId, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, personId: true, body: true, createdAt: true, person: { select: { photoStorageKey: true } } } }),
    prisma.gatheringWord.findFirst({ where: { eventId, kind: 'CLOSING', mutedAt: null }, orderBy: { createdAt: 'desc' } }),
  ]);
  // What each language list is playing now: the founder's voice can be followed by a visitor (named); a member's only as a
  // photo (never a name, never the recording).
  const headRows = await prisma.gatheringPlayhead.findMany({ where: { eventId } });
  const headOf = async (lang: 'en' | 'fr') => {
    const h = headRows.find((x) => x.lang === lang);
    if (!h || h.endsAt.getTime() <= now.getTime()) return null;
    const item = h.itemType === 'SHARING' ? await prisma.gatheringSharing.findUnique({ where: { id: h.itemId }, select: { personId: true, mutedAt: true, person: { select: { photoStorageKey: true } } } }) : await prisma.gatheringWord.findUnique({ where: { id: h.itemId }, select: { personId: true, mutedAt: true, person: { select: { photoStorageKey: true } } } });
    if (!item || item.mutedAt) return null;
    const isFounder = Boolean(founder && item.personId === founder.id);
    return { id: h.itemId, isFounder, name: isFounder ? founder!.name : null, photo: photoRef(eventId, 'h', h.itemId, Boolean(item.person.photoStorageKey)), startedAt: h.startedAt.toISOString(), endsAt: h.endsAt.toISOString(), durationMs: h.endsAt.getTime() - h.startedAt.getTime() };
  };
  const playing = { en: await headOf('en'), fr: await headOf('fr') };
  const founderPhoto = founder ? (await prisma.person.findUnique({ where: { id: founder.id }, select: { photoStorageKey: true } }))?.photoStorageKey : null;
  const t = now.getTime();
  const line = timelineOf(event);
  const roundItems = rounds.map((r) => ({
    id: r.id,
    // A round for a private topic is shown without it.
    topicId: r.topicId && r.topic && !r.topic.private ? r.topicId : null,
    title: r.title,
    active: roundActive(r, t),
    endsAt: new Date(roundEnd(r)).toISOString(),
    plannedMs: r.plannedMs,
    instruction: r.instructionKey ? { durationMs: r.instructionMs ?? 0 } : null,
    joined: r.voices.length,
    faces: r.voices.slice(0, 6).map((v): Face => ({ photo: photoRef(eventId, 'v', v.id, Boolean(v.person.photoStorageKey)) })),
    mix: r.mixKey ? { durationMs: r.mixMs ?? 0, voices: r.mixVoices ?? r.voices.length } : null,
  }));
  return {
    eventId: event.id,
    communityId: event.communityId,
    kind: event.gatheringKind,
    // A corporate meditation "with prayer" (prayer requests and corporate prayer) is called "Corporate meditation and prayer".
    topicsOn: event.topicsOn,
    title: french && event.titleFr ? event.titleFr : event.title,
    startsAt: event.startsAt.toISOString(),
    endsAt: event.endsAt.toISOString(),
    cancelled: Boolean(event.cancelledAt),
    stage: stageOf(event, t),
    openingEndsAt: new Date(line.openingEnd).toISOString(),
    closingAt: new Date(line.closingFrom).toISOString(),
    scriptureRef: event.scriptureRef,
    scripture: (french ? event.scriptureFr || event.scriptureEn : event.scriptureEn || event.scriptureFr) ?? null,
    direction: (french ? event.directionFr || event.directionEn : event.directionEn || event.directionFr) ?? null,
    questions: ((french ? event.questionsFr || event.questionsEn : event.questionsEn || event.questionsFr) ?? '')
      .split('\n')
      .map((q) => q.trim())
      .filter(Boolean),
    present: { count: presentCount, faces: presences.map((p): Face => ({ photo: photoRef(eventId, 'p', p.id, Boolean(p.person.photoStorageKey)) })) },
    // The founder is a public figure: his word is shown with his name and photo.
    founderWord: founder && founderSharing
      ? {
          name: founder.name,
          photo: photoRef(eventId, 'f', founderSharing.id, Boolean(founderPhoto)),
          en: founderSharing.enKey ? { durationMs: founderSharing.enDurationMs ?? 0 } : null,
          fr: founderSharing.frKey ? { durationMs: founderSharing.frDurationMs ?? 0 } : null,
          note: founderSharing.note,
        }
      : null,
    sharingsCount,
    room: {
      step: stepNow(event as Parameters<typeof stepNow>[0], t),
      serverNow: now.toISOString(),
      playing,
      listening,
      reactions: Object.fromEntries(REACTION_KINDS.map((k) => [k, reactionCounts.find((c) => c.kind === k)?._count._all ?? 0])),
      comments: commentRows
        .filter((c) => !hidden.has(c.personId))
        .slice(0, 20)
        .reverse()
        .map((c) => ({ id: c.id, photo: photoRef(eventId, 'm', c.id, Boolean(c.person.photoStorageKey)), body: c.body, createdAt: c.createdAt.toISOString() })),
      // The closing word is out for everyone: a visitor can listen too (named only when it is the founder's).
      closingWord: closing
        ? { id: closing.id, name: founder && closing.personId === founder.id ? founder.name : null, photo: photoRef(eventId, 'w', closing.id, true), en: closing.enKey ? { durationMs: closing.enDurationMs ?? 0 } : null, fr: closing.frKey ? { durationMs: closing.frDurationMs ?? 0 } : null, note: closing.note }
        : null,
    },
    topics: topics.map((x) => ({ id: x.id, photo: photoRef(eventId, 't', x.id, Boolean(x.person.photoStorageKey)), text: x.text, audio: x.audioKey ? { durationMs: x.audioDurationMs ?? 0 } : null, createdAt: x.createdAt.toISOString() })),
    rounds: roundItems,
    activeRoundId: roundItems.find((r) => r.active)?.id ?? null,
  };
}

/** The storage key behind a public photo reference, when it belongs to this gathering (else null). */
export async function publicPhotoKey(eventId: string, of: string): Promise<string | null> {
  const [kind, id] = of.split(':');
  if (!id) return null;
  if (kind === 'p') return (await prisma.gatheringPresence.findFirst({ where: { id, eventId }, select: { person: { select: { photoStorageKey: true } } } }))?.person.photoStorageKey ?? null;
  if (kind === 't') return (await prisma.prayerTopic.findFirst({ where: { id, eventId, private: false }, select: { person: { select: { photoStorageKey: true } } } }))?.person.photoStorageKey ?? null;
  if (kind === 'v') return (await prisma.prayerVoice.findFirst({ where: { id, round: { eventId } }, select: { person: { select: { photoStorageKey: true } } } }))?.person.photoStorageKey ?? null;
  if (kind === 'm') return (await prisma.gatheringComment.findFirst({ where: { id, eventId, deletedAt: null }, select: { person: { select: { photoStorageKey: true } } } }))?.person.photoStorageKey ?? null;
  if (kind === 'w') return (await prisma.gatheringWord.findFirst({ where: { id, eventId, kind: 'CLOSING' }, select: { person: { select: { photoStorageKey: true } } } }))?.person.photoStorageKey ?? null;
  if (kind === 'h') {
    const s = await prisma.gatheringSharing.findFirst({ where: { id, eventId }, select: { person: { select: { photoStorageKey: true } } } });
    if (s) return s.person.photoStorageKey;
    return (await prisma.gatheringWord.findFirst({ where: { id, eventId }, select: { person: { select: { photoStorageKey: true } } } }))?.person.photoStorageKey ?? null;
  }
  if (kind === 'f') {
    const founder = await centralAdminPerson();
    if (!founder) return null;
    const s = await prisma.gatheringSharing.findFirst({ where: { id, eventId, personId: founder.id }, select: { person: { select: { photoStorageKey: true } } } });
    return s?.person.photoStorageKey ?? null;
  }
  return null;
}

/** The storage key of a recording a visitor may hear: the founder's word, a public topic's voice note, an instruction, a joined prayer. */
export async function publicAudioKey(eventId: string, what: string, id: string): Promise<string | null> {
  if (what === 'founder-en' || what === 'founder-fr') {
    const founder = await centralAdminPerson();
    if (!founder) return null;
    const s = await prisma.gatheringSharing.findFirst({ where: { eventId, personId: founder.id, mutedAt: null }, orderBy: { createdAt: 'desc' }, select: { enKey: true, frKey: true } });
    return (what === 'founder-en' ? s?.enKey : s?.frKey) ?? null;
  }
  // The voice playing live: only the founder's can be followed by a visitor.
  if (what === 'live-en' || what === 'live-fr') {
    const founder = await centralAdminPerson();
    if (!founder) return null;
    const key = what === 'live-en' ? 'enKey' : 'frKey';
    const sharing = await prisma.gatheringSharing.findFirst({ where: { id, eventId, personId: founder.id, mutedAt: null }, select: { enKey: true, frKey: true } });
    const row = sharing ?? (await prisma.gatheringWord.findFirst({ where: { id, eventId, personId: founder.id, mutedAt: null, kind: { not: 'CLOSING' } }, select: { enKey: true, frKey: true } }));
    return row?.[key] ?? null;
  }
  if (what === 'closing-en' || what === 'closing-fr') {
    const w = await prisma.gatheringWord.findFirst({ where: { id, eventId, kind: 'CLOSING', mutedAt: null }, select: { enKey: true, frKey: true } });
    return (what === 'closing-en' ? w?.enKey : w?.frKey) ?? null;
  }
  if (what === 'topic') return (await prisma.prayerTopic.findFirst({ where: { id, eventId, private: false }, select: { audioKey: true } }))?.audioKey ?? null;
  if (what === 'mix' || what === 'instruction') {
    const r = await prisma.prayerRound.findFirst({ where: { id, eventId }, select: { mixKey: true, instructionKey: true } });
    return (what === 'mix' ? r?.mixKey : r?.instructionKey) ?? null;
  }
  return null;
}

/** The link preview (WhatsApp, Facebook) of a shared card. */
export async function gatheringPreview(eventId: string, lang: 'en' | 'fr') {
  const info = await publicGatheringInfo(eventId, lang);
  if (!info) return null;
  const french = lang === 'fr';
  const when = new Date(info.startsAt).toLocaleString(french ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Douala' });
  const kind = info.kind === 'PRAYER' ? (french ? 'Prière collective' : 'Group prayer') : info.topicsOn ? (french ? 'Méditation et prière collectives' : 'Corporate meditation and prayer') : french ? 'Méditation collective' : 'Corporate meditation';
  const lead = french ? 'Suivez en direct sur The God Nation.' : 'Follow it live on The God Nation.';
  return {
    title: `🙏 ${kind}${info.scriptureRef ? ` · ${info.scriptureRef}` : ''}`,
    text: `${when}. ${info.direction ? `${info.direction.slice(0, 140)} ` : ''}${lead}`,
    image: null,
    imageBytes: null,
  };
}
