import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { WorkDataModule } from '../projects/work-data.module';
import { hrModels } from './hr.schemas';
import { HrPolicy } from './hr.policy';

@Module({
  imports: [WorkDataModule, MongooseModule.forFeature(hrModels)],
  providers: [HrPolicy],
  exports: [HrPolicy],
})
export class HrDataModule {}
