import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { workModels } from './work.schemas';
import { WorkPolicy } from './work.policy';
import { WorkSeeder } from './work.seeder';
import { mailModels } from '../communication/communication.schemas';

@Module({
  imports: [MongooseModule.forFeature([...workModels, ...mailModels])],
  providers: [WorkPolicy, WorkSeeder],
  exports: [WorkPolicy, WorkSeeder, MongooseModule],
})
export class WorkDataModule {}
