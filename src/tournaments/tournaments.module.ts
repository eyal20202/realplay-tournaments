import { Module } from '@nestjs/common';
import { TournamentsController } from './tournaments.controller';
import { TournamentsService } from './tournaments.service';
import { SnapshotProcessor } from './snapshot.processor';

@Module({
  controllers: [TournamentsController],
  providers: [TournamentsService, SnapshotProcessor],
  exports: [TournamentsService],
})
export class TournamentsModule {}
