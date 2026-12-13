import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { UploadedImage } from '../attachments/types/uploaded-image.type';
import { WorkPolicy, type WorkRequest } from '../projects/work.policy';
import { ActivityTypesService } from './activity-types.service';
import { RecordRegistry, recordKey } from './record-registry';
import { ThreadService } from './thread.service';
import type { ModelSearchOptions } from '../common/model-query';

@Controller('communication/types')
@UseGuards(JwtAuthGuard)
export class ActivityTypesController {
  constructor(
    private readonly service: ActivityTypesService,
    private readonly policy: WorkPolicy,
  ) {}
  @Post('access') async access(@Req() r: WorkRequest) {
    return this.service.access(await this.policy.scope(r.user));
  }
  @Post('users/search') async users(
    @Req() r: WorkRequest,
    @Body() body: ModelSearchOptions,
  ) {
    return this.service.users(await this.policy.scope(r.user), body);
  }
  @Post('users/read') async user(
    @Req() r: WorkRequest,
    @Body('id') ref: string,
  ) {
    return (
      (
        await this.service.users(await this.policy.scope(r.user), {
          domain: [['_id', '=', ref]],
        })
      )[0] ?? null
    );
  }
  @Post('search') async search(@Req() r: WorkRequest, @Body() data: unknown) {
    return this.service.search(await this.policy.scope(r.user), data);
  }
  @Post('read') async read(@Req() r: WorkRequest, @Body('id') ref: string) {
    return this.service.read(await this.policy.scope(r.user), ref);
  }
  @Post() async create(@Req() r: WorkRequest, @Body() data: unknown) {
    return this.service.save(await this.policy.scope(r.user), data);
  }
  @Put(':id') async edit(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
    @Body() data: unknown,
  ) {
    return this.service.save(await this.policy.scope(r.user), data, ref);
  }
}
type Params = { model: string; id: string; item: string };
@Controller('communication/activities')
@UseGuards(JwtAuthGuard)
export class ActivitySummaryController {
  constructor(
    private readonly registry: RecordRegistry,
    private readonly service: ThreadService,
  ) {}
  @Post(':model/summary')
  async summary(
    @Req() r: WorkRequest,
    @Param('model') model: string,
    @Body() body: unknown,
  ) {
    return this.service.activitySummary(
      await this.registry.activityTargets(
        r.user,
        model,
        r.headers['x-company-id'],
        body,
      ),
    );
  }
}
@Controller('communication/thread/:model/:id')
@UseGuards(JwtAuthGuard)
export class ThreadController {
  constructor(
    private readonly registry: RecordRegistry,
    private readonly service: ThreadService,
  ) {}
  private resolve(r: WorkRequest, p: Params) {
    return this.registry.resolve(r.user, recordKey(p.model, p.id));
  }
  @Get() async overview(@Req() r: WorkRequest, @Param() p: Params) {
    return this.service.overview(await this.resolve(r, p));
  }
  @Get('activities') async activities(
    @Req() r: WorkRequest,
    @Param() p: Params,
  ) {
    return this.service.activityContext(await this.resolve(r, p));
  }
  @Get('history') async history(
    @Req() r: WorkRequest,
    @Param() p: Params,
    @Query('before') before: string,
  ) {
    return this.service.history(await this.resolve(r, p), before);
  }
  @Post('messages') async message(
    @Req() r: WorkRequest,
    @Param() p: Params,
    @Body() body: unknown,
  ) {
    return this.service.post(await this.resolve(r, p), body);
  }
  @Post('seen') async seen(@Req() r: WorkRequest, @Param() p: Params) {
    return this.service.seen(await this.resolve(r, p));
  }
  @Post('messages/:item/retry') async retry(
    @Req() r: WorkRequest,
    @Param() p: Params,
  ) {
    return this.service.retry(await this.resolve(r, p), p.item);
  }
  @Post('followers') async follow(
    @Req() r: WorkRequest,
    @Param() p: Params,
    @Body() body: unknown,
  ) {
    return this.service.follow(await this.resolve(r, p), body);
  }
  @Post('activities') async schedule(
    @Req() r: WorkRequest,
    @Param() p: Params,
    @Body() body: unknown,
  ) {
    return this.service.schedule(await this.resolve(r, p), body);
  }
  @Put('activities/:item') async update(
    @Req() r: WorkRequest,
    @Param() p: Params,
    @Body() body: unknown,
  ) {
    return this.service.schedule(await this.resolve(r, p), body, p.item);
  }
  @Post('files')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 2097152, files: 1 } }),
  )
  async upload(
    @Req() r: WorkRequest,
    @Param() p: Params,
    @UploadedFile() file?: UploadedImage,
  ) {
    return this.service.upload(await this.resolve(r, p), file);
  }
  @Get('files/:item') async image(
    @Req() r: WorkRequest,
    @Param() p: Params,
    @Res() response: Response,
  ) {
    const file = await this.service.file(await this.resolve(r, p), p.item);
    response
      .set({
        'Content-Type': 'image/webp',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      .send(file.data);
  }
}
