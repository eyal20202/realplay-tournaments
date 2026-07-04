import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { SNAPSHOT_QUEUE } from '../queue/queue.constants';

interface FinalizeTournamentPayload {
  tournamentId: string;
}

@Processor(SNAPSHOT_QUEUE)
export class SnapshotProcessor extends WorkerHost {
  private readonly logger = new Logger(SnapshotProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {
    super();
  }

  async process(job: Job<FinalizeTournamentPayload>): Promise<void> {
    const { tournamentId } = job.data;
    const placements = await this.redis.getFullLeaderboard(tournamentId);

    await this.prisma.$transaction(async (tx) => {
      for (let i = 0; i < placements.length; i++) {
        const { playerId, score } = placements[i];
        await tx.finalPlacement.upsert({
          where: { tournamentId_playerId: { tournamentId, playerId } },
          create: { tournamentId, playerId, score, rank: i + 1 },
          update: { score, rank: i + 1 },
        });
      }

      await tx.tournament.update({
        where: { id: tournamentId },
        data: { status: 'FINALIZED' },
      });
    });

    this.logger.log(`Finalized tournament ${tournamentId} with ${placements.length} placements`);
  }
}
