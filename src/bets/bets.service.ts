import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CreateBetDto } from './dto/create-bet.dto';

const UNIQUE_CONSTRAINT_VIOLATION = 'P2002';

export interface ProcessBetResult {
  externalBetId: string;
  playerId: string;
  matchedTournaments: number;
  creditedTournaments: string[];
}

@Injectable()
export class BetsService {
  private readonly logger = new Logger(BetsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async processBet(dto: CreateBetDto): Promise<ProcessBetResult> {
    const betCreatedAt = new Date(dto.createdAt);

    // A bet can land in more than one tournament if their windows overlap.
    // Finalized tournaments are excluded: once the snapshot job has written
    // FinalPlacement, a late-arriving event must not fork the live board
    // away from the recorded final results.
    const activeTournaments = await this.prisma.tournament.findMany({
      where: {
        status: 'SCHEDULED',
        startsAt: { lte: betCreatedAt },
        endsAt: { gte: betCreatedAt },
      },
      select: { id: true },
    });

    const creditedTournaments: string[] = [];

    for (const tournament of activeTournaments) {
      const wasNewlyRecorded = await this.recordBetOnce(tournament.id, dto, betCreatedAt);
      if (wasNewlyRecorded) {
        await this.redis.incrementScore(tournament.id, dto.playerId, dto.amount);
        creditedTournaments.push(tournament.id);
      }
    }

    return {
      externalBetId: dto.externalBetId,
      playerId: dto.playerId,
      matchedTournaments: activeTournaments.length,
      creditedTournaments,
    };
  }

  /**
   * Postgres's unique constraint on (tournamentId, externalBetId) is the
   * source of truth for idempotency. We insert first and only touch Redis
   * if the insert actually happened, so a retried/duplicate event is a
   * no-op instead of double-counting the score.
   */
  private async recordBetOnce(
    tournamentId: string,
    dto: CreateBetDto,
    betCreatedAt: Date,
  ): Promise<boolean> {
    try {
      await this.prisma.processedBet.create({
        data: {
          tournamentId,
          externalBetId: dto.externalBetId,
          playerId: dto.playerId,
          amount: dto.amount,
          currency: dto.currency,
          betCreatedAt,
        },
      });
      return true;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === UNIQUE_CONSTRAINT_VIOLATION
      ) {
        this.logger.debug(
          `Duplicate bet ${dto.externalBetId} for tournament ${tournamentId}, skipping`,
        );
        return false;
      }
      throw error;
    }
  }
}
