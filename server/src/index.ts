import dotenv from 'dotenv';
dotenv.config();

import { createApp } from './app';
import { PORT } from './lib/env';
import { startTranslationRetryLoop } from './lib/translationRetry';
import { startLeaderAlertLoop } from './lib/leaderAlertLoop';
import { startPaymentReminderLoop } from './lib/paymentReminders';
import { startEventReminderLoop } from './lib/eventReminders';
import { startHealthWatch, recordServerError } from './lib/healthWatch';
import { stopDoubleSaturdayProgramme } from './lib/doubleProgramme';
import { startEscalationLoop } from './lib/escalations';
import { startSchoolProgressLoop } from './lib/schoolProgressPost';
import { startGivingPostLoop } from './lib/givingPost';
import { startClinicAutoSendLoop } from './lib/clinic';
import { startClinicExamLoop } from './lib/clinicExams';
import { startMemberReminderLoop } from './lib/memberReminders';
import { startSanctionLoop } from './lib/sanctions';
import { startWeeklyReportLoop } from './lib/weeklyReports';
import { startTrainingReminderLoop } from './lib/trainingReminders';
import { startStudentNudgeLoop } from './lib/studentWalk';
import { startTeachingReminderLoop } from './lib/teachingReminders';
import { backfillTeacherRewards, startDailyReadingLoop } from './lib/dailyReadings';
import { logEarlyBookSenders, moveBookChatsToAdminProfile } from './lib/clinic';
import { startTokenSealLoop } from './lib/tokenSeal';
import { backfillShares } from './lib/tokenShares';
import { raisePastRewards, startTokenRewardLoop } from './lib/tokenRewards';
import { startTokenAnchorLoop } from './lib/tokenAnchor';
import { ensureCentralAdminRepresentative } from './lib/giftOrders';
import { logRecentCards, repairCardOrder } from './lib/teachingCards';
import { startScheduledTeachingLoop } from './lib/scheduledTeachings';
import { startAudioConvertLoop } from './lib/audioConvert';
import { attachLiveLine } from './lib/liveLine';
import { startScriptureLoop } from './lib/scriptureTurns';
import { loadShippedTeachingBooks, seedRoster } from './lib/teachingPlan';
import { enforceLiveEvents } from './lib/liveEvents';

// Last-resort safety net. Every route handler is wrapped in asyncHandler
// (see lib/asyncHandler.ts) specifically so a failed database call — the
// free-tier Postgres this app uses auto-suspends and drops idle
// connections — becomes one clean error response to the one affected
// request, not a crash. This handler is only for anything that somehow
// still slips through (a stray unwrapped handler, a timer, a third-party
// library). Node's default behavior for an unhandled rejection is to kill
// the entire process, which would take the whole site down for every
// visitor at once over what's usually a single recoverable error — so we
// log it loudly instead and keep serving everyone else.
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection] — process kept alive; this indicates a bug to fix', reason);
  recordServerError('process unhandledRejection', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException] — process kept alive; this indicates a bug to fix', err);
  recordServerError('process uncaughtException', err);
});

const app = createApp();

const server = app.listen(PORT, () => {
  console.log(`The God Nation Referral System API listening on port ${PORT}`);
});
// The live line (WebSocket): a new message is known at once. See lib/liveLine.ts.
attachLiveLine(server);

// Live events: a finished turn must switch its microphone off, and a call nobody took must lapse, even if nobody is looking at a screen.
let enforcing = false;
setInterval(() => {
  if (enforcing) return;
  enforcing = true;
  enforceLiveEvents()
    .catch(() => {})
    .finally(() => {
      enforcing = false;
    });
}, 2000).unref();

startTranslationRetryLoop();
startLeaderAlertLoop();
startPaymentReminderLoop();
// Before the reminders start: the Saturday programme that was doubled by mistake is stopped (once).
void stopDoubleSaturdayProgramme().finally(() => startEventReminderLoop());
// The server watching itself: alerts and the morning health note for the National Coordinator only.
startHealthWatch();
startEscalationLoop();
startSchoolProgressLoop();
startGivingPostLoop();
startClinicAutoSendLoop();
startClinicExamLoop();
startMemberReminderLoop();
startSanctionLoop();
startWeeklyReportLoop();
startTrainingReminderLoop();
startStudentNudgeLoop();
startTeachingReminderLoop();
startDailyReadingLoop();
// Voice recordings some phones cannot play are converted, newest first.
startAudioConvertLoop();
// The inviter's and the Leadership Academy book rewards (lib/tokenRewards.ts).
startTokenRewardLoop();
// Earlier rewards get their shares first (before any block is sealed), then the seals run.
// The rewards of 6 December 2026: earlier answers are raised first (the teacher's reward counts the teacher's own answers).
void raisePastRewards()
  .catch((err) => console.error('[tokens] could not raise earlier rewards', err))
  .then(() => backfillShares())
  .catch((err) => console.error('[token-shares] could not bring earlier rewards in line', err))
  .then(() => backfillTeacherRewards())
  .catch((err) => console.error('[daily] could not give earlier teacher\'s rewards', err))
  .finally(() => startTokenSealLoop());
// The seals are also put in Bitcoin (OpenTimestamps), so the past can be checked by anyone.
startTokenAnchorLoop();
void logEarlyBookSenders().catch((err) => console.error('[clinic-report] failed', err));
void moveBookChatsToAdminProfile().catch((err) => console.error('[clinic] could not move the book chats', err));
// The central admin is always the first support representative (people giving are directed to them).
// A teaching's rating card that landed before some of its voice notes is put back after them.
void repairCardOrder().then(() => logRecentCards()).catch((err) => console.error('[teaching-rota] could not check the rating cards order', err));
void ensureCentralAdminRepresentative().catch((err) => console.error('[support] could not set up the central admin as representative', err));
startScheduledTeachingLoop();
startScriptureLoop();
void loadShippedTeachingBooks()
  .then(() => seedRoster())
  .catch((err) => console.error('[teaching-plan] could not be prepared', { error: err instanceof Error ? err.message : String(err) }));
