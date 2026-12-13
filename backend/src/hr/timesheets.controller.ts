import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { WorkRequest } from '../projects/work.policy';
import { HrPolicy } from './hr.policy';
import { TimesheetsService } from './timesheets.service';

@Controller('hr/time')
@UseGuards(JwtAuthGuard)
export class TimesheetsController {
  constructor(
    private readonly hr: HrPolicy,
    private readonly time: TimesheetsService,
  ) {}
  @Post('search') async search(@Req() r: WorkRequest, @Body() data: unknown) {
    return this.time.search(await this.hr.scope(r.user), data);
  }
  @Get('options/:id') async options(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
  ) {
    return this.time.options(await this.hr.scope(r.user), ref);
  }
  @Get('budget/:model/:id') async budget(
    @Req() r: WorkRequest,
    @Param('model') model: string,
    @Param('id') ref: string,
  ) {
    return this.time.budget(await this.hr.scope(r.user), model, ref);
  }
  @Post() async create(@Req() r: WorkRequest, @Body() data: unknown) {
    return this.time.save(await this.hr.scope(r.user), data);
  }
  @Put(':id') async update(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
    @Body() data: unknown,
  ) {
    return this.time.save(await this.hr.scope(r.user), data, ref);
  }
}
