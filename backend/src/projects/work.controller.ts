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
import type { ModelSearchOptions } from '../common/model-query';
import { businessKind, configurationKind, id } from './work.validation';
import { WorkPolicy, type WorkRequest } from './work.policy';
import { WorkConfiguration } from './work-configuration.service';
import { WorkService } from './work.service';
import { WorkSearch } from './work-search.service';

@Controller('work')
@UseGuards(JwtAuthGuard)
export class WorkController {
  constructor(
    private readonly policy: WorkPolicy,
    private readonly config: WorkConfiguration,
    private readonly service: WorkService,
    private readonly searchService: WorkSearch,
  ) {}
  private scope(r: WorkRequest) {
    return this.policy.scope(r.user, r.headers['x-company-id']);
  }
  @Get('options') async options(@Req() r: WorkRequest) {
    return this.searchService.options(await this.scope(r));
  }
  @Post('lookups/:kind/search') async choices(
    @Req() r: WorkRequest,
    @Param('kind') kind: string,
    @Body() body: ModelSearchOptions,
  ) {
    return this.config.lookup(await this.scope(r), kind, body);
  }
  @Post('lookups/:kind/read') async choice(
    @Req() r: WorkRequest,
    @Param('kind') kind: string,
    @Body('id') ref: unknown,
  ) {
    return (
      (
        await this.config.lookup(await this.scope(r), kind, {
          domain: [['_id', '=', String(id(ref))]],
        })
      )[0] ?? null
    );
  }
  @Post('config/:model/access') async access(
    @Req() r: WorkRequest,
    @Param('model') model: string,
  ) {
    return this.config.access(await this.scope(r), configurationKind(model));
  }
  @Post('config/:model/search') async searchConfig(
    @Req() r: WorkRequest,
    @Param('model') model: string,
    @Body() body: ModelSearchOptions,
  ) {
    return this.config.search(
      await this.scope(r),
      configurationKind(model),
      body,
    );
  }
  @Post('config/:model/read') async readConfig(
    @Req() r: WorkRequest,
    @Param('model') model: string,
    @Body('id') ref: string,
  ) {
    return this.config.read(await this.scope(r), configurationKind(model), ref);
  }
  @Post('config/:model') async createConfig(
    @Req() r: WorkRequest,
    @Param('model') model: string,
    @Body() body: unknown,
  ) {
    return this.config.save(
      await this.scope(r),
      configurationKind(model),
      body,
    );
  }
  @Put('config/:model/:id') async editConfig(
    @Req() r: WorkRequest,
    @Param('model') model: string,
    @Param('id') ref: string,
    @Body() body: unknown,
  ) {
    return this.config.save(
      await this.scope(r),
      configurationKind(model),
      body,
      ref,
    );
  }
  @Get('opportunity/:id') async opportunity(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
  ) {
    return this.service.opportunity(await this.scope(r), ref, false);
  }
  @Post('opportunity/:id') async link(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
  ) {
    return this.service.opportunity(await this.scope(r), ref, true);
  }
  @Post('records/:model/search') async search(
    @Req() r: WorkRequest,
    @Param('model') model: string,
    @Body() body: unknown,
  ) {
    return this.searchService.search(
      await this.scope(r),
      businessKind(model),
      body,
    );
  }
  @Get('records/:model/:id') async read(
    @Req() r: WorkRequest,
    @Param('model') model: string,
    @Param('id') ref: string,
  ) {
    return this.service.read(await this.scope(r), businessKind(model), ref);
  }
  @Post('records/:model') async create(
    @Req() r: WorkRequest,
    @Param('model') model: string,
    @Body() body: unknown,
  ) {
    return this.service.create(await this.scope(r), businessKind(model), body);
  }
  @Put('records/:model/:id') async update(
    @Req() r: WorkRequest,
    @Param('model') model: string,
    @Param('id') ref: string,
    @Body() body: unknown,
  ) {
    return this.service.update(
      await this.scope(r),
      businessKind(model),
      ref,
      body,
    );
  }
  @Put('records/:model/:id/favorite') async star(
    @Req() r: WorkRequest,
    @Param('model') model: string,
    @Param('id') ref: string,
    @Body() body: unknown,
  ) {
    return this.service.favorite(
      await this.scope(r),
      businessKind(model),
      ref,
      body,
    );
  }
  @Post('tasks/:id/action') async action(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
    @Body() body: unknown,
  ) {
    return this.service.action(await this.scope(r), ref, body);
  }
}
