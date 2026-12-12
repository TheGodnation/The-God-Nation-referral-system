import { prisma } from './prisma';
import { startAdaptiveLoop } from './activity';
import { isCameroonDaytime } from './nudgeRules';
import { isFrench, sendPrivateNotice } from './privateNotice';
import { centralAdminPerson, websiteSchoolUrl } from './trainingWelcome';
import { progressFor, type StudentProgress } from './studentProgress';

// Every 3 days the founder's profile sends each student, in their private chat, how far they have gone and how ready they are for
// the exam. To every active student: those who agreed through "Begin your training" (counted from their "yes") and the older
// students too (counted from when their training started). Only by day in Cameroon, and never to someone who has finished
// every book.

export const REMINDER_EVERY_DAYS = 3;
const DAY = 24 * 60 * 60 * 1000;
const PER_TICK = 40;

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** The reminder text. Pure, so the same words show in a test and in the app. */
export function reminderText(p: StudentProgress, name: string, french: boolean, signature: string, url: string): string {
  const first = firstName(name);
  const title = p.currentBook ? (french ? p.currentBook.titleFr || p.currentBook.titleEn : p.currentBook.titleEn) : '';
  const n = p.currentBook?.order ?? 0;
  const lines: string[] = [french ? `Bonjour ${first} 🙏 Voici où en sont vos études.` : `Hello ${first} 🙏 Here is how your studies are going.`];
  if (p.currentBook) {
    const where = p.page && p.pageCount ? (french ? `vous êtes à la page ${p.page} sur ${p.pageCount}${p.percentRead !== null ? ` (${p.percentRead} %)` : ''}` : `you are at page ${p.page} of ${p.pageCount}${p.percentRead !== null ? ` (${p.percentRead}%)` : ''}`) : french ? 'vous n’avez pas encore commencé la lecture' : 'you have not started reading yet';
    lines.push(`📖 ${french ? 'Livre' : 'Book'} ${n}${french ? ' :' : ':'} ${title} — ${where}.`);
  }
  lines.push(french ? `✅ Livres réussis : ${p.booksPassed} sur ${p.totalBooks}.` : `✅ Books passed: ${p.booksPassed} of ${p.totalBooks}.`);
  switch (p.readiness) {
    case 'READY':
      lines.push(french ? 'Vous avez presque terminé le livre : vous pouvez passer son examen quand vous vous sentez prêt(e). La note de réussite est de 70 %.' : 'You have almost finished the book: you can take its exam when you feel ready. The pass mark is 70%.');
      break;
    case 'READING':
      lines.push(french ? 'Continuez à lire. Quand vous arrivez à la fin, vous pourrez passer l’examen (réussite à 70 %).' : 'Keep reading. When you reach the end, you can take the exam (pass mark 70%).');
      break;
    case 'NOT_STARTED':
      lines.push(french ? 'Ouvrez le livre et lisez quelques pages aujourd’hui.' : 'Open the book and read a few pages today.');
      break;
    case 'FAILED':
      lines.push(
        p.lastScore
          ? french ? `Votre dernière note à l’examen était de ${p.lastScore.percentage} %. Relisez le livre, puis demandez une reprise.` : `Your last exam score was ${p.lastScore.percentage}%. Read the book again, then ask for a retake.`
          : french ? 'Relisez le livre, puis demandez une reprise de l’examen.' : 'Read the book again, then ask for a retake of the exam.',
      );
      break;
    case 'WAITING_NEXT':
      lines.push(french ? 'Votre prochain livre vous attend : ouvrez l’Académie pour voir ce qu’il faut.' : 'Your next book is waiting: open the Academy to see what is needed.');
      break;
  }
  lines.push('', `${french ? 'Ouvrir l’Académie' : 'Open the Academy'}: ${url}`, french ? 'Vous pouvez m’écrire ici à tout moment.' : 'You can write to me here at any time.', signature);
  return lines.join('\n');
}

/** Sends the reminders that are due now. Returns how many went out. Never throws for one person's failure. */
export async function processTrainingReminders(now = new Date()): Promise<number> {
  if (!isCameroonDaytime(now)) return 0;
  const founder = await centralAdminPerson();
  if (!founder) return 0;
  const cutoff = new Date(now.getTime() - REMINDER_EVERY_DAYS * DAY);
  const due = await prisma.trainingEnrollment.findMany({
    where: {
      status: 'ACTIVE',
      AND: [
        // Studying for at least 3 days: since their "yes", or (older students, who never had to agree) since their training started.
        { OR: [{ agreedAt: { not: null, lte: cutoff } }, { agreedAt: null, activatedAt: { lte: cutoff } }, { agreedAt: null, activatedAt: null, requestedAt: { lte: cutoff } }] },
        { OR: [{ lastProgressReminderAt: null }, { lastProgressReminderAt: { lte: cutoff } }] },
      ],
      person: { erasedAt: null },
      personId: { not: founder.id },
    },
    orderBy: { lastProgressReminderAt: { sort: 'asc', nulls: 'first' } },
    take: PER_TICK,
    select: { personId: true, person: { select: { name: true, preferredLanguage: true } } },
  });
  if (due.length === 0) return 0;
  const progress = await progressFor(due.map((d) => d.personId));
  let sent = 0;
  for (const d of due) {
    const p = progress.get(d.personId);
    if (!p) continue;
    // Someone who has finished everything gets no more reminders; the time is marked so they are not looked at again at once.
    if (p.finished) {
      await prisma.trainingEnrollment.update({ where: { personId: d.personId }, data: { lastProgressReminderAt: now } });
      continue;
    }
    const french = isFrench(d.person.preferredLanguage);
    const ok = await sendPrivateNotice(founder.id, d.personId, reminderText(p, d.person.name, french, `— ${founder.name}`, websiteSchoolUrl(french)));
    if (ok) {
      await prisma.trainingEnrollment.update({ where: { personId: d.personId }, data: { lastProgressReminderAt: now } });
      sent += 1;
    }
  }
  return sent;
}

/**
 * Switched OFF by the founder on 12 December 2026: the message also reached students who finished their books on WhatsApp, which
 * confused them. Every one already sent was removed (migration 20270318090000_withdraw_study_reminders). It stays off for everyone
 * until he decides how it should work.
 */
export const TRAINING_REMINDERS_ENABLED = false;

export function startTrainingReminderLoop(): void {
  if (!TRAINING_REMINDERS_ENABLED) return;
  startAdaptiveLoop(() => processTrainingReminders(), (err) => console.error('[training] reminder tick failed', { error: err instanceof Error ? err.message : String(err) }));
}
