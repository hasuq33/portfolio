import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CrmModule } from '../crm/crm.module';
import { CommunicationModule } from '../communication/communication.module';
import { WorkDataModule } from './work-data.module';
import { WorkController } from './work.controller';
import { WorkService } from './work.service';
import { WorkConfiguration } from './work-configuration.service';
import { WorkSearch } from './work-search.service';

@Module({
  imports: [AuthModule, CrmModule, WorkDataModule, CommunicationModule],
  controllers: [WorkController],
  providers: [WorkService, WorkSearch, WorkConfiguration],
  exports: [WorkConfiguration],
})
export class ProjectsModule {}
