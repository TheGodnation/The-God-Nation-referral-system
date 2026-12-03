-- The central admin's emergency tools: stop one person writing (no reason, no notice), and a group switch for voice notes
-- only or only the central admin posting; a Monday reminder of the people still stopped.
ALTER TYPE "CommunityPostingPolicy" ADD VALUE 'VOICE_ONLY';
ALTER TYPE "CommunityPostingPolicy" ADD VALUE 'ADMIN_ONLY';
ALTER TYPE "NotificationType" ADD VALUE 'WRITING_STOPS_REMINDER';
ALTER TABLE "MemberSanction" ADD COLUMN "silent" BOOLEAN NOT NULL DEFAULT false;
