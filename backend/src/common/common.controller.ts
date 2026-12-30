import {
  Controller,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Logger,
  Req,
} from '@nestjs/common';
import { CommonService } from './common.service';
import { CrmService, crmContext, isCrmModel } from '../crm/crm.service';
import type { CrmRequest } from '../crm/crm.service';
import { UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModelAccessGuard } from '../access/model-access.guard';
import { AccessService } from '../access/access.service';
import { RequireModelParamAccess } from '../access/require-model-access.decorator';

// Common API Model Sharable which Can be Scallable by Model and Need to find the Data by accessrigght
/**
 * I am gonna implement the Controller API as Like SmartMiddleare which use Groups
 * with authentication
 *
 * Web Request ---> Authentication middleware --> Check Group --> Fetch Data
 */
@UseGuards(JwtAuthGuard, ModelAccessGuard)
@Controller('api/:model')
export class CommonController {
  constructor(
    private readonly commonService: CommonService,
    private readonly crm: CrmService,
    private readonly access: AccessService,
  ) {}
  private readonly logger = new Logger(CommonController.name);

  @Post('access')
  @RequireModelParamAccess('model', 'read')
  async modelAccess(@Param('model') model: string, @Req() request: CrmRequest) {
    if (['CrmStage', 'CrmSalesTeam', 'CrmLostReason'].includes(model))
      return this.crm.configurationAccess(crmContext(request));
    return this.access.getModelAccess(
      request.user,
      this.access.modelKeyFor(model),
      crmContext(request).companyId,
    );
  }

  @Post()
  @RequireModelParamAccess('model', 'create')
  async create(
    @Param('model') model: string,
    @Body() data: any,
    @Req() request: CrmRequest,
  ) {
    if (isCrmModel(model))
      return this.crm.create(model, data, crmContext(request));
    this.logger.log(`api/${model}`);
    return this.commonService.create(model, data, String(request.user._id));
  }

  @Post('search')
  @RequireModelParamAccess('model', 'read')
  async searchRead(
    @Param('model') model: string,
    @Body()
    body: {
      domain?: [string, string, any][];
      order?: string;
      limit?: number;
      offset?: number;
      fields?: string[];
      search?: {
        query?: string;
        fields?: string[];
      };
      withCount?: boolean;
    },
    @Req() request: CrmRequest,
  ) {
    if (isCrmModel(model))
      return this.crm.search(model, body, crmContext(request));
    this.logger.log(`SEARCH api/${model}`);
    return this.commonService.searchRead(model, body);
  }

  @Post('read')
  @RequireModelParamAccess('model', 'read')
  async read(
    @Param('model') model: string,
    @Body('id') id: string,
    @Req() request: CrmRequest,
  ) {
    if (isCrmModel(model)) return this.crm.read(model, id, crmContext(request));
    this.logger.log(`READ api/${model}/${id}`);
    return this.commonService.findById(model, id);
  }

  @Put(':id')
  @RequireModelParamAccess('model', 'write')
  async update(
    @Param('model') model: string,
    @Param('id') id: string,
    @Body() data: any,
    @Req() request: CrmRequest,
  ) {
    if (isCrmModel(model))
      return this.crm.update(model, id, data, crmContext(request));
    return this.commonService.update(model, id, data);
  }

  @Delete(':id')
  @RequireModelParamAccess('model', 'delete')
  async delete(
    @Param('model') model: string,
    @Param('id') id: string,
    @Req() request: CrmRequest,
  ) {
    if (isCrmModel(model))
      return this.crm.remove(model, id, crmContext(request));
    return this.commonService.delete(model, id);
  }
}
