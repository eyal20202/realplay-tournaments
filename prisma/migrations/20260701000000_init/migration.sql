-- CreateEnum
CREATE TYPE "TournamentStatus" AS ENUM ('SCHEDULED', 'FINALIZED');

-- CreateTable
CREATE TABLE "Tournament" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "status" "TournamentStatus" NOT NULL DEFAULT 'SCHEDULED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tournament_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcessedBet" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "externalBetId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "betCreatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcessedBet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinalPlacement" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "rank" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinalPlacement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Tournament_startsAt_endsAt_idx" ON "Tournament"("startsAt", "endsAt");

-- CreateIndex
CREATE INDEX "ProcessedBet_tournamentId_playerId_idx" ON "ProcessedBet"("tournamentId", "playerId");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessedBet_tournamentId_externalBetId_key" ON "ProcessedBet"("tournamentId", "externalBetId");

-- CreateIndex
CREATE INDEX "FinalPlacement_tournamentId_rank_idx" ON "FinalPlacement"("tournamentId", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "FinalPlacement_tournamentId_playerId_key" ON "FinalPlacement"("tournamentId", "playerId");

-- AddForeignKey
ALTER TABLE "ProcessedBet" ADD CONSTRAINT "ProcessedBet_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinalPlacement" ADD CONSTRAINT "FinalPlacement_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;
