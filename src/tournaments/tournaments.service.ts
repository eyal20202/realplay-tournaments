import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Tournament } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CreateTournamentDto } from './dto/create-tournament.dto';
import { FINALIZE_TOURNAMENT_JOB, SNAPSHOT_QUEUE } from '../queue/queue.constants';

export interface LeaderboardEntryDto {
  rank: number;
  playerId: string;
  score: number;
}

export interface LeaderboardResponseDto {
  tournamentId: string;
  limit: number;
  offset: number;
  totalPlayers: number;
  entries: LeaderboardEntryDto[];
}

@Injectable()
export class TournamentsService {
  private readonly logger = new Logger(TournamentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @InjectQueue(SNAPSHOT_QUEUE) private readonly snapshotQueue: Queue,
  ) {}

  async createTournament(dto: CreateTournamentDto): Promise<Tournament> {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);

    if (endsAt <= startsAt) {
      throw new BadRequestException('endsAt must be after startsAt');
    }

    const tournament = await this.prisma.tournament.create({
      data: { name: dto.name, startsAt, endsAt },
    });

    // Schedule the final-results snapshot to run right after the tournament
    // closes. jobId = tournament.id makes this idempotent to schedule twice
    // (e.g. on a retried request) - BullMQ will just no-op the duplicate add.
    const delay = Math.max(0, endsAt.getTime() - Date.now());
    const job = await this.snapshotQueue.add(
      FINALIZE_TOURNAMENT_JOB,
      { tournamentId: tournament.id },
      { jobId: tournament.id, delay },
    );
    this.logger.log(
      `Scheduled finalize job ${job.id} for tournament ${tournament.id} at ${endsAt.toISOString()}`,
    );

    return tournament;
  }

  async getLeaderboard(
    tournamentId: string,
    limit: number,
    offset: number,
  ): Promise<LeaderboardResponseDto> {
    const tournament = await this.prisma.tournament.findUnique({ where: { id: tournamentId } });
    if (!tournament) {
      throw new NotFoundException(`Tournament ${tournamentId} not found`);
    }

    const [page, totalPlayers] = await Promise.all([
      this.redis.getLeaderboardPage(tournamentId, offset, limit),
      this.redis.getPlayerCount(tournamentId),
    ]);

    const entries = page.map((entry, index) => ({
      rank: offset + index + 1,
      playerId: entry.playerId,
      score: entry.score,
    }));

    return { tournamentId, limit, offset, totalPlayers, entries };
  }
}
