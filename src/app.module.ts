import { Module } from '@nestjs/common';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { QueueModule } from './queue/queue.module';
import { TournamentsModule } from './tournaments/tournaments.module';
import { BetsModule } from './bets/bets.module';

@Module({
  imports: [PrismaModule, RedisModule, QueueModule, TournamentsModule, BetsModule],
})
export class AppModule {}
