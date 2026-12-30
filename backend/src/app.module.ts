import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from './config/databse.module';
import { CommonModule } from './common/common.module';
import { AuthModule } from './auth/auth.module';
import { MongooseExceptionFilter } from './common/filters/mongoose-exception.filter';
import { APP_FILTER } from '@nestjs/core';
import { UsersModule } from './users/users.module';
import { validateEnvironment } from './config/environment.validation';
import { AccessModule } from './access/access.module';
import { AttachmentsModule } from './attachments/attachments.module';
import { ProjectsModule } from './projects/projects.module';
import { HrModule } from './hr/hr.module';
import { DiscussModule } from './discuss/discuss.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnvironment,
    }),
    AttachmentsModule,
    AccessModule,
    AuthModule,
    CommonModule,
    DatabaseModule,
    UsersModule,
    ProjectsModule,
    HrModule,
    DiscussModule,
  ],
  providers: [
    {
      provide: APP_FILTER,
      useClass: MongooseExceptionFilter,
    },
  ],
})
export class AppModule {}
