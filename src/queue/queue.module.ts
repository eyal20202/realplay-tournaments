import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { SNAPSHOT_QUEUE } from './queue.constants';

@Global()
@Module({
  imports: [
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST ?? 'localhost',
        port: process.env.REDIS_PORT ? Number(process.env.REDIS_PORT) : 6379,
      },
    }),
    BullModule.registerQueue({
      name: SNAPSHOT_QUEUE,
      defaultJobOptions: {
        // job is a snapshot read of Redis + upsert into Postgres; safe to retry
        attempts: 5,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: true,
        removeOnFail: false,
      },
    }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
