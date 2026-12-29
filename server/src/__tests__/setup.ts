import dotenv from 'dotenv';
import path from 'path';
// override: true is essential here — without it, dotenv refuses to
// overwrite a DATABASE_URL that may already be present in process.env
// (e.g. inherited from the shell or another loaded .env), which would
// silently point the test suite at the DEVELOPMENT database and TRUNCATE it.
dotenv.config({ path: path.resolve(__dirname, '../../.env.test'), override: true });

// Joining without the emailed code is the live behaviour; the suite keeps testing the code path unless a test turns it on.
process.env.SIGNUP_CODE_REQUIRED = '1';

// The tests count Gemini calls: use the one light model, as production does when the stronger one is unavailable.
process.env.GEMINI_QUALITY_MODEL = '';

import { execSync } from 'child_process';
import { beforeAll, beforeEach, afterAll } from 'vitest';
import { prisma } from '../lib/prisma';

// Tests write to the database directly and look at once; the room's one-second sharing has its own test (roomShare.test.ts).
process.env.ROOM_SHARE = 'off';

// Hard safety guard: never let this suite run (and TRUNCATE) against
// anything that isn't clearly a test database.
if (!/test/i.test(process.env.DATABASE_URL || '')) {
  throw new Error(
    `Refusing to run tests: DATABASE_URL does not look like a test database: ${process.env.DATABASE_URL}`,
  );
}

// Migrations run over DIRECT_URL (schema.prisma's directUrl). Always pin it
// to the test database checked above, so a DIRECT_URL inherited from the
// shell can never point this suite's migrations anywhere else.
process.env.DIRECT_URL = process.env.DATABASE_URL;

beforeAll(() => {
  execSync('node scripts/migrate-deploy.cjs --schema=prisma/schema.prisma', {
    cwd: path.resolve(__dirname, '../..'),
    env: process.env,
    stdio: 'inherit',
  });
});

async function emptied(sql: string, tries = 0): Promise<void> {
  try {
    await prisma.$executeRawUnsafe(sql);
  } catch (err) {
    if (tries >= 3 || !String((err as Error)?.message ?? err).includes('40P01')) throw err;
    await new Promise((r) => setTimeout(r, 200));
    await emptied(sql, tries + 1);
  }
}

beforeEach(async () => {
  // Truncate all app tables between tests for isolation, preserving schema.
  // A write the last test did not wait for can collide with the emptying (Postgres picks one of the two as the victim): tried again.
  await emptied(`
    TRUNCATE TABLE
      "AudioConversion",
      "AuditLog", "Event", "EventSeries", "ReferralRelationship", "Registration",
      "ReferralVisit", "ReferralCode", "LoginAttempt", "Session", "Settings", "User",
      "ContentPage", "ContactMessage",
      "CommunityMembership", "Community", "Person",
      "ParticipationEvent", "Answer", "Attempt", "Option", "Question", "Assessment", "MonthlyDevotional",
      "MemberSession", "MemberLoginToken", "MemberAccount",
      "FollowUpContact", "FollowUpAssignment", "RoleAssignment", "GeographicArea",
      "TranslationRetry", "Gift", "GiftCampaign", "TokenEntry", "TokenBlock", "Lead", "ContactConsent", "MemberReminder", "ContactBlock", "TrainingLevel", "CertificateRequest", "AdEventLog", "KnowledgeMedia", "KnowledgeArticleLink", "KnowledgeArticleTranslation", "KnowledgeArticle", "KnowledgeAuthor", "MomentPhoto", "DailyTeacher"
    RESTART IDENTITY CASCADE;
  `);
});

afterAll(async () => {
  await prisma.$disconnect();
});
