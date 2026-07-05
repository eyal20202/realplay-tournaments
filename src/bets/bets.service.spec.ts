import { Prisma } from '@prisma/client';
import { BetsService } from './bets.service';
import { CreateBetDto } from './dto/create-bet.dto';

function uniqueConstraintError() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '5.22.0',
  });
}

describe('BetsService', () => {
  let prisma: any;
  let redis: any;
  let service: BetsService;

  const bet: CreateBetDto = {
    externalBetId: 'bet_123456',
    playerId: 'player_42',
    amount: 250,
    currency: 'USD',
    createdAt: '2026-06-04T12:30:00.000Z',
  };

  beforeEach(() => {
    prisma = {
      tournament: { findMany: jest.fn() },
      processedBet: { create: jest.fn() },
    };
    redis = { incrementScore: jest.fn() };
    service = new BetsService(prisma, redis);
  });

  it('credits the player score for a bet inside an active tournament window', async () => {
    prisma.tournament.findMany.mockResolvedValue([{ id: 'tourney-1' }]);
    prisma.processedBet.create.mockResolvedValue({});

    const result = await service.processBet(bet);

    expect(prisma.tournament.findMany).toHaveBeenCalledWith({
      where: {
        status: 'SCHEDULED',
        startsAt: { lte: new Date(bet.createdAt) },
        endsAt: { gte: new Date(bet.createdAt) },
      },
      select: { id: true },
    });
    expect(prisma.processedBet.create).toHaveBeenCalledWith({
      data: {
        tournamentId: 'tourney-1',
        externalBetId: bet.externalBetId,
        playerId: bet.playerId,
        amount: bet.amount,
        currency: bet.currency,
        betCreatedAt: new Date(bet.createdAt),
      },
    });
    expect(redis.incrementScore).toHaveBeenCalledWith('tourney-1', 'player_42', 250);
    expect(result.matchedTournaments).toBe(1);
    expect(result.creditedTournaments).toEqual(['tourney-1']);
  });

  it('does not increase the score twice for a duplicate externalBetId', async () => {
    prisma.tournament.findMany.mockResolvedValue([{ id: 'tourney-1' }]);
    prisma.processedBet.create.mockRejectedValue(uniqueConstraintError());

    const result = await service.processBet(bet);

    expect(redis.incrementScore).not.toHaveBeenCalled();
    expect(result.creditedTournaments).toEqual([]);
    expect(result.matchedTournaments).toBe(1);
  });

  it('credits every tournament whose window contains the bet', async () => {
    prisma.tournament.findMany.mockResolvedValue([{ id: 'tourney-1' }, { id: 'tourney-2' }]);
    prisma.processedBet.create.mockResolvedValue({});

    const result = await service.processBet(bet);

    expect(prisma.processedBet.create).toHaveBeenCalledTimes(2);
    expect(redis.incrementScore).toHaveBeenCalledTimes(2);
    expect(result.creditedTournaments).toEqual(['tourney-1', 'tourney-2']);
  });

  it('is a no-op when no tournament window contains the bet', async () => {
    prisma.tournament.findMany.mockResolvedValue([]);

    const result = await service.processBet(bet);

    expect(prisma.processedBet.create).not.toHaveBeenCalled();
    expect(redis.incrementScore).not.toHaveBeenCalled();
    expect(result.matchedTournaments).toBe(0);
    expect(result.creditedTournaments).toEqual([]);
  });

  it('re-throws unexpected database errors instead of swallowing them', async () => {
    prisma.tournament.findMany.mockResolvedValue([{ id: 'tourney-1' }]);
    prisma.processedBet.create.mockRejectedValue(new Error('connection lost'));

    await expect(service.processBet(bet)).rejects.toThrow('connection lost');
    expect(redis.incrementScore).not.toHaveBeenCalled();
  });
});
