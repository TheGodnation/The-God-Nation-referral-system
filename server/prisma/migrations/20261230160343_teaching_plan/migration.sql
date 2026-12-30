-- AlterTable
ALTER TABLE "ScriptureProgram" ADD COLUMN     "plan" JSONB;

-- AlterTable
ALTER TABLE "ScriptureTurn" ADD COLUMN     "guideId" TEXT;

-- CreateTable
CREATE TABLE "TeachingBook" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "titleFr" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeachingBook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeachingGuide" (
    "id" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "titleFr" TEXT,
    "scripture" TEXT NOT NULL,
    "scriptureFr" TEXT,
    "body" TEXT NOT NULL,
    "bodyFr" TEXT,

    CONSTRAINT "TeachingGuide_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeacherRoster" (
    "id" TEXT NOT NULL,
    "communityId" TEXT NOT NULL,
    "personId" TEXT,
    "name" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherRoster_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TeachingBook_slug_key" ON "TeachingBook"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "TeachingGuide_bookId_number_key" ON "TeachingGuide"("bookId", "number");

-- CreateIndex
CREATE INDEX "TeacherRoster_communityId_position_idx" ON "TeacherRoster"("communityId", "position");

-- AddForeignKey
ALTER TABLE "TeachingGuide" ADD CONSTRAINT "TeachingGuide_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "TeachingBook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherRoster" ADD CONSTRAINT "TeacherRoster_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScriptureTurn" ADD CONSTRAINT "ScriptureTurn_guideId_fkey" FOREIGN KEY ("guideId") REFERENCES "TeachingGuide"("id") ON DELETE SET NULL ON UPDATE CASCADE;
