import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';
import { CrmModule } from '../crm/crm.module';
import { WorkDataModule } from '../projects/work-data.module';
import { ThreadService } from './thread.service';
import { CommunicationGateway } from './communication.gateway';
import { ActivityTypesService } from './activity-types.service';
import {
  ActivityTypesController,
  ActivitySummaryController,
  ThreadController,
} from './communication.controller';
import { RecordRegistry } from './record-registry';
import { HrDataModule } from '../hr/hr-data.module';

@Module({
  imports: [WorkDataModule, MailModule, AuthModule, CrmModule, HrDataModule],
  controllers: [
    ActivityTypesController,
    ActivitySummaryController,
    ThreadController,
  ],
  providers: [
    ActivityTypesService,
    RecordRegistry,
    ThreadService,
    CommunicationGateway,
  ],
  exports: [ThreadService, CommunicationGateway],
})
export class CommunicationModule {}
