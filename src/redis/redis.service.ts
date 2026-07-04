import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

export interface LeaderboardEntry {
  playerId: string;
  score: number;
}

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis;

  constructor() {
    this.client = new Redis({
      host: process.env.REDIS_HOST ?? 'localhost',
      port: process.env.REDIS_PORT ? Number(process.env.REDIS_PORT) : 6379,
      maxRetriesPerRequest: null,
    });
  }

  private leaderboardKey(tournamentId: string): string {
    return `tournament:${tournamentId}:leaderboard`;
  }

  /** Adds `amount` to the player's running score, creating the entry if needed. */
  async incrementScore(tournamentId: string, playerId: string, amount: number): Promise<number> {
    const newScore = await this.client.zincrby(this.leaderboardKey(tournamentId), amount, playerId);
    return Number(newScore);
  }

  /** Returns entries sorted by score DESC, paginated, rank included. */
  async getLeaderboardPage(
    tournamentId: string,
    offset: number,
    limit: number,
  ): Promise<LeaderboardEntry[]> {
    const raw = await this.client.zrevrange(
      this.leaderboardKey(tournamentId),
      offset,
      offset + limit - 1,
      'WITHSCORES',
    );
    return this.toEntries(raw);
  }

  /** Full sorted snapshot, highest score first. Used by the final-results job. */
  async getFullLeaderboard(tournamentId: string): Promise<LeaderboardEntry[]> {
    const raw = await this.client.zrevrange(this.leaderboardKey(tournamentId), 0, -1, 'WITHSCORES');
    return this.toEntries(raw);
  }

  async getPlayerCount(tournamentId: string): Promise<number> {
    return this.client.zcard(this.leaderboardKey(tournamentId));
  }

  private toEntries(raw: string[]): LeaderboardEntry[] {
    const entries: LeaderboardEntry[] = [];
    for (let i = 0; i < raw.length; i += 2) {
      entries.push({ playerId: raw[i], score: Number(raw[i + 1]) });
    }
    return entries;
  }

  async onModuleDestroy() {
    this.client.disconnect();
  }
}
