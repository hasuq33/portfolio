import { Module } from '@nestjs/common';
import { CommonModule } from '../common/common.module';
import { UsersModule } from '../users/users.module';
import { AuthModule } from '../auth/auth.module';
import { ProjectsModule } from '../projects/projects.module';
import { CommunicationModule } from '../communication/communication.module';
import { HrDataModule } from './hr-data.module';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';
import { EmployeeAccounts } from './employee-accounts.service';
import { UserEmployeesService } from './user-employees.service';
import { TimesheetsService } from './timesheets.service';
import { TimesheetsController } from './timesheets.controller';
@Module({
  imports: [
    HrDataModule,
    CommonModule,
    UsersModule,
    AuthModule,
    ProjectsModule,
    CommunicationModule,
  ],
  controllers: [EmployeesController, TimesheetsController],
  providers: [
    EmployeesService,
    EmployeeAccounts,
    UserEmployeesService,
    TimesheetsService,
  ],
})
export class HrModule {}
