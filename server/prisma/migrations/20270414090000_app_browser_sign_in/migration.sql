-- Signing in to the phone app through the phone's browser (where Google allows "Continue with Google").
ALTER TABLE "MobileWebCode" ADD COLUMN "challenge" TEXT;
