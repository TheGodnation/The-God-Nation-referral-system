-- CreateTable
CREATE TABLE "MobileSession" (
    "id" TEXT NOT NULL,
    "memberAccountId" TEXT NOT NULL,
    "deviceName" TEXT,
    "platform" TEXT,
    "accessHash" TEXT NOT NULL,
    "accessExpiresAt" TIMESTAMP(3) NOT NULL,
    "refreshHash" TEXT NOT NULL,
    "prevRefreshHash" TEXT,
    "rotatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "MobileSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MobileWebCode" (
    "id" TEXT NOT NULL,
    "memberAccountId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MobileWebCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MobileDevice" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "mobileSessionId" TEXT,
    "platform" TEXT NOT NULL,
    "pushToken" TEXT NOT NULL,
    "appVersion" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MobileDevice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MobileSession_accessHash_key" ON "MobileSession"("accessHash");

-- CreateIndex
CREATE UNIQUE INDEX "MobileSession_refreshHash_key" ON "MobileSession"("refreshHash");

-- CreateIndex
CREATE INDEX "MobileSession_memberAccountId_idx" ON "MobileSession"("memberAccountId");

-- CreateIndex
CREATE INDEX "MobileSession_prevRefreshHash_idx" ON "MobileSession"("prevRefreshHash");

-- CreateIndex
CREATE INDEX "MobileSession_expiresAt_idx" ON "MobileSession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "MobileWebCode_codeHash_key" ON "MobileWebCode"("codeHash");

-- CreateIndex
CREATE INDEX "MobileWebCode_expiresAt_idx" ON "MobileWebCode"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "MobileDevice_pushToken_key" ON "MobileDevice"("pushToken");

-- CreateIndex
CREATE INDEX "MobileDevice_personId_idx" ON "MobileDevice"("personId");

-- CreateIndex
CREATE INDEX "MobileDevice_mobileSessionId_idx" ON "MobileDevice"("mobileSessionId");

-- AddForeignKey
ALTER TABLE "MobileSession" ADD CONSTRAINT "MobileSession_memberAccountId_fkey" FOREIGN KEY ("memberAccountId") REFERENCES "MemberAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobileWebCode" ADD CONSTRAINT "MobileWebCode_memberAccountId_fkey" FOREIGN KEY ("memberAccountId") REFERENCES "MemberAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobileDevice" ADD CONSTRAINT "MobileDevice_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobileDevice" ADD CONSTRAINT "MobileDevice_mobileSessionId_fkey" FOREIGN KEY ("mobileSessionId") REFERENCES "MobileSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

