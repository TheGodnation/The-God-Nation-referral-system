import { prisma } from './prisma';
import { getHeadquartersCommunityId } from './tree';
import { centralAdminPerson } from './trainingWelcome';
import { extendSeries } from './eventSeries';
import { notifyEventNew } from './notifications';
import { recordAudit } from './audit';

// The founder's HQ programme of December 2026, added once at start-up (as if he had added it himself in Events):
//   - Group Bible meditation (in French and English: each person sees their own language), every Monday 20:00–21:00 (Cameroon), from Monday 7 December;
//   - Group prayer and intercession, every Saturday 20:00–21:00, from Saturday 12 December.
// Both are held in the HQ chat. HQ members are told "new event" once for each; the reminders then run by themselves.
// Never added twice: a programme whose title already exists in HQ (even stopped later by a leader) is left alone.

const HOUR = 60 * 60 * 1000;
const WEEK = 7 * 24 * HOUR;

const INTRO_FR = [
  'Bonjour, salutations de The God Nation 🙏',
  '',
  '*SHALOM, CITOYEN DU ROYAUME !*',
  '',
  'Nous lançons deux activités spirituelles importantes dans notre assemblée du siège pour aider chaque membre à grandir dans la Parole de Dieu, à développer une vie de prière plus forte et à être fortifié par une communion fraternelle régulière.',
];
const CLOSE_FR = [
  'À travers ces activités, nous voulons que chaque membre soit solidement affermi dans la Parole de Dieu, fortifié dans la prière et soutenu par une communion fraternelle régulière.',
  '',
  '*La présence et la participation de chacun comptent. Grandissons ensemble !*',
];
const INTRO_EN = [
  'Hello, greetings from The God Nation 🙏',
  '',
  '*SHALOM, CITIZEN OF THE KINGDOM!*',
  '',
  'We are launching two important spiritual activities in our headquarters assembly to help every member grow in the Word of God, build a stronger prayer life and be strengthened by regular fellowship.',
];
const CLOSE_EN = [
  'Through these activities, we want every member to be firmly established in the Word of God, strengthened in prayer and supported by regular fellowship.',
  '',
  '*Everyone’s presence and participation matter. Let us grow together!*',
];

export const HQ_PROGRAMME = [
  {
    title: 'Group Bible meditation',
    gatheringKind: 'MEDITATION',
    titleFr: 'Méditation biblique collective',
    // The title it had in its first version (both languages in one line): that event is brought up to date, not added again.
    oldTitle: 'Méditation biblique collective / Group Bible meditation',
    // Monday 7 December 2026, 20:00 in Cameroon (19:00 UTC).
    firstStartsAt: Date.UTC(2026, 11, 7, 19, 0),
    descriptionFr: [
      ...INTRO_FR,
      '',
      '## Chaque lundi, à partir du lundi 7 décembre – 20 h',
      '',
      'Nous nous retrouverons en ligne pour méditer ensemble sur un passage choisi des Écritures pendant 30 minutes. Ensuite, chaque membre disposera d’environ 3 à 5 minutes pour partager l’impact que ce passage a eu sur lui et ce que le Saint-Esprit a imprimé dans son cœur.',
      '',
      'Cela nous aidera à cultiver une habitude constante de méditer la Parole de Dieu, à approfondir notre compréhension et à grandir spirituellement.',
      '',
      ...CLOSE_FR,
    ].join('\n'),
    description: [
      ...INTRO_EN,
      '',
      '## Every Monday, from Monday 7 December – 8 pm',
      '',
      'We will meet online to meditate together on a chosen passage of Scripture for 30 minutes. Then each member will have about 3 to 5 minutes to share the impact the passage had on them and what the Holy Spirit has impressed on their heart.',
      '',
      'This will help us build a steady habit of meditating on the Word of God, deepen our understanding and grow spiritually.',
      '',
      ...CLOSE_EN,
    ].join('\n'),
  },
  {
    title: 'Group prayer and intercession',
    gatheringKind: 'PRAYER',
    titleFr: 'Prière et intercession collectives',
    oldTitle: 'Prière et intercession collectives / Group prayer and intercession',
    // Saturday 12 December 2026, 20:00 in Cameroon (19:00 UTC).
    firstStartsAt: Date.UTC(2026, 11, 12, 19, 0),
    descriptionFr: [
      ...INTRO_FR,
      '',
      '## Chaque samedi, à partir du samedi 12 décembre – 20 h',
      '',
      'Nous nous retrouverons pour la méditation des Écritures et la prière collective. Les membres auront l’occasion de partager leurs requêtes de prière, et ensemble nous prierons pour les personnes, les familles, les besoins personnels, le Cameroun et les nations.',
      '',
      ...CLOSE_FR,
    ].join('\n'),
    description: [
      ...INTRO_EN,
      '',
      '## Every Saturday, from Saturday 12 December – 8 pm',
      '',
      'We will meet for Scripture meditation and group prayer. Members will be able to share their prayer requests, and together we will pray for people, families, personal needs, Cameroon and the nations.',
      '',
      ...CLOSE_EN,
    ].join('\n'),
  },
] as const;

export const HQ_PROGRAMME_LOCATION = 'HQ chat / Discussion HQ';

/**
 * The gathering card (scripture, presence, voice sharings) came after the programme was added: it is turned on once for the
 * programme's dates that have not ended. A leader who later turns it off in Events is never overruled (the audit row remembers).
 */
async function turnOnCardOnce(seriesId: string, kind: 'MEDITATION' | 'PRAYER', now: number): Promise<void> {
  const done = await prisma.auditLog.findFirst({ where: { action: 'GATHERING_CARD_ON', targetId: seriesId }, select: { id: true } });
  if (done) return;
  await prisma.eventSeries.update({ where: { id: seriesId }, data: { gatheringKind: kind } });
  await prisma.assemblyEvent.updateMany({ where: { seriesId, endsAt: { gt: new Date(now) } }, data: { gatheringKind: kind } });
  await recordAudit({ action: 'GATHERING_CARD_ON', targetType: 'EventSeries', targetId: seriesId, metadata: { kind, by: 'hq-programme' } });
}

/** Adds the HQ programme once. Returns how many programmes were added. Never throws. */
export async function seedHqProgramme(now = Date.now()): Promise<number> {
  try {
    const communityId = await getHeadquartersCommunityId();
    const founder = await centralAdminPerson();
    if (!communityId || !founder) return 0;
    const community = await prisma.community.findUnique({ where: { id: communityId }, select: { name: true, nameFr: true } });
    if (!community) return 0;
    let added = 0;
    for (const p of HQ_PROGRAMME) {
      // The first version had both languages in one title: bring it (and all its dates) up to date, quietly.
      const old = await prisma.eventSeries.findFirst({ where: { communityId, title: p.oldTitle }, select: { id: true } });
      if (old) {
        const text = { title: p.title, titleFr: p.titleFr, description: p.description, descriptionFr: p.descriptionFr, location: HQ_PROGRAMME_LOCATION };
        await prisma.eventSeries.update({ where: { id: old.id }, data: text });
        await prisma.assemblyEvent.updateMany({ where: { seriesId: old.id }, data: text });
        console.log(`[events] HQ programme made bilingual: ${p.title}`);
        continue;
      }
      const exists = await prisma.eventSeries.findFirst({ where: { communityId, title: p.title }, select: { id: true } });
      if (exists) {
        await turnOnCardOnce(exists.id, p.gatheringKind, now);
        continue;
      }
      // If the first date has already passed, the programme starts on the next one.
      let first = p.firstStartsAt;
      while (first + HOUR < now) first += WEEK;
      const series = await prisma.eventSeries.create({
        data: {
          communityId,
          repeat: 'WEEKLY',
          title: p.title,
          titleFr: p.titleFr,
          description: p.description,
          descriptionFr: p.descriptionFr,
          location: HQ_PROGRAMME_LOCATION,
          durationMs: HOUR,
          lastStartsAt: new Date(first),
          createdByPersonId: founder.id,
          gatheringKind: p.gatheringKind,
          topicsOn: p.gatheringKind === 'PRAYER',
        },
      });
      const event = await prisma.assemblyEvent.create({
        data: {
          communityId,
          seriesId: series.id,
          title: p.title,
          titleFr: p.titleFr,
          description: p.description,
          descriptionFr: p.descriptionFr,
          location: HQ_PROGRAMME_LOCATION,
          startsAt: new Date(first),
          endsAt: new Date(first + HOUR),
          createdByPersonId: founder.id,
          gatheringKind: p.gatheringKind,
          topicsOn: p.gatheringKind === 'PRAYER',
        },
      });
      await extendSeries(series.id, now);
      await recordAudit({ action: 'EVENT_CREATED', targetType: 'AssemblyEvent', targetId: event.id, metadata: { communityId, repeat: 'WEEKLY', by: 'hq-programme' } });
      const members = await prisma.communityMembership.findMany({ where: { communityId, status: 'ACTIVE', personId: { not: founder.id } }, select: { personId: true } });
      await notifyEventNew(
        { id: event.id, title: event.title, titleFr: event.titleFr, startsAt: event.startsAt, communityName: community.name, communityNameFr: community.nameFr, repeat: 'WEEKLY' },
        members.map((m) => m.personId),
      ).catch(() => {});
      added += 1;
    }
    if (added) console.log(`[events] HQ programme added (${added})`);
    return added;
  } catch (err) {
    console.error('[events] could not add the HQ programme', { error: err instanceof Error ? err.message : String(err) });
    return 0;
  }
}
