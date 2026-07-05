import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TournamentsService } from './tournaments.service';

describe('TournamentsService', () => {
  let prisma: any;
  let redis: any;
  let queue: any;
  let service: TournamentsService;

  beforeEach(() => {
    prisma = {
      tournament: { create: jest.fn(), findUnique: jest.fn() },
    };
    redis = { getLeaderboardPage: jest.fn(), getPlayerCount: jest.fn() };
    queue = { add: jest.fn().mockResolvedValue({ id: 'tourney-1' }) };
    service = new TournamentsService(prisma, redis, queue);
  });

  describe('createTournament', () => {
    it('rejects an endsAt that is not after startsAt', async () => {
      await expect(
        service.createTournament({
          name: 'Weekend Cup',
          startsAt: '2026-06-10T00:00:00.000Z',
          endsAt: '2026-06-09T00:00:00.000Z',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.tournament.create).not.toHaveBeenCalled();
    });

    it('creates the tournament and schedules the finalize job for endsAt', async () => {
      const startsAt = '2026-06-09T00:00:00.000Z';
      const endsAt = '2026-06-10T00:00:00.000Z';
      prisma.tournament.create.mockResolvedValue({ id: 'tourney-1', name: 'Weekend Cup' });

      const result = await service.createTournament({ name: 'Weekend Cup', startsAt, endsAt });

      expect(result).toEqual({ id: 'tourney-1', name: 'Weekend Cup' });
      expect(queue.add).toHaveBeenCalledWith(
        'finalize-tournament',
        { tournamentId: 'tourney-1' },
        expect.objectContaining({ jobId: 'tourney-1' }),
      );
    });
  });

  describe('getLeaderboard', () => {
    it('throws when the tournament does not exist', async () => {
      prisma.tournament.findUnique.mockResolvedValue(null);

      await expect(service.getLeaderboard('missing', 20, 0)).rejects.toThrow(NotFoundException);
    });

    it('returns entries ranked by score DESC, honoring the Redis sort order', async () => {
      prisma.tournament.findUnique.mockResolvedValue({ id: 'tourney-1' });
      redis.getLeaderboardPage.mockResolvedValue([
        { playerId: 'player_1', score: 900 },
        { playerId: 'player_2', score: 500 },
        { playerId: 'player_3', score: 100 },
      ]);
      redis.getPlayerCount.mockResolvedValue(3);

      const result = await service.getLeaderboard('tourney-1', 20, 0);

      expect(result.entries).toEqual([
        { rank: 1, playerId: 'player_1', score: 900 },
        { rank: 2, playerId: 'player_2', score: 500 },
        { rank: 3, playerId: 'player_3', score: 100 },
      ]);
      expect(result.totalPlayers).toBe(3);
    });

    it('offsets ranks correctly for a paginated page', async () => {
      prisma.tournament.findUnique.mockResolvedValue({ id: 'tourney-1' });
      redis.getLeaderboardPage.mockResolvedValue([
        { playerId: 'player_11', score: 50 },
        { playerId: 'player_12', score: 40 },
      ]);
      redis.getPlayerCount.mockResolvedValue(12);

      const result = await service.getLeaderboard('tourney-1', 5, 10);

      expect(redis.getLeaderboardPage).toHaveBeenCalledWith('tourney-1', 10, 5);
      expect(result.entries).toEqual([
        { rank: 11, playerId: 'player_11', score: 50 },
        { rank: 12, playerId: 'player_12', score: 40 },
      ]);
    });
  });
});
