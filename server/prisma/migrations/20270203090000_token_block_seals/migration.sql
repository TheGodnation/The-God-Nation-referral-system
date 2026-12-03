-- The digital seal of each closed King's Token block (one per day), chained to the block before it.
CREATE TABLE "TokenBlock" (
    "number" INTEGER NOT NULL,
    "day" DATE NOT NULL,
    "entries" INTEGER NOT NULL,
    "total" DECIMAL(24,6) NOT NULL,
    "entriesHash" TEXT NOT NULL,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "sealedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TokenBlock_pkey" PRIMARY KEY ("number")
);
CREATE UNIQUE INDEX "TokenBlock_hash_key" ON "TokenBlock"("hash");
