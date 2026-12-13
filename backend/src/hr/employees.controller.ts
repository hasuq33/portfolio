import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { UploadedImage } from '../attachments/types/uploaded-image.type';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { WorkRequest } from '../projects/work.policy';
import type { ModelSearchOptions } from '../common/model-query';
import { id } from '../projects/work.validation';
import { HrPolicy } from './hr.policy';
import { EmployeesService } from './employees.service';
import { EmployeeAccounts } from './employee-accounts.service';
import { UserEmployeesService } from './user-employees.service';

@Controller('hr')
@UseGuards(JwtAuthGuard)
export class EmployeesController {
  constructor(
    private readonly hr: HrPolicy,
    private readonly staff: EmployeesService,
    private readonly accounts: EmployeeAccounts,
    private readonly linked: UserEmployeesService,
  ) {}
  private scope(r: WorkRequest) {
    return this.hr.scope(r.user);
  }
  @Get('options') async options(@Req() r: WorkRequest) {
    return this.staff.options(await this.scope(r));
  }
  @Get('users/:id/employees')
  async linkedEmployees(@Req() r: WorkRequest, @Param('id') ref: string) {
    return this.linked.summary(await this.scope(r), ref);
  }
  @Post('users/:id/employees')
  async fromUser(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
    @Body() d: unknown,
  ) {
    return this.staff.createForUser(await this.scope(r), ref, d);
  }
  @Post('managers/search') async managers(
    @Req() r: WorkRequest,
    @Body() d: ModelSearchOptions,
  ) {
    return this.staff.managers(
      await this.hr.work.scope(r.user, r.headers['x-company-id'], true),
      d,
    );
  }
  @Post('managers/read') async manager(
    @Req() r: WorkRequest,
    @Body('id') v: string,
  ) {
    return (
      (
        await this.staff.managers(
          await this.hr.work.scope(r.user, r.headers['x-company-id'], true),
          { domain: [['_id', '=', String(id(v))]] },
        )
      )[0] ?? null
    );
  }
  @Post('employees/search') async search(
    @Req() r: WorkRequest,
    @Body() d: unknown,
  ) {
    return this.staff.search(await this.scope(r), d);
  }
  @Post('employees') async create(@Req() r: WorkRequest, @Body() d: unknown) {
    return this.staff.save(await this.scope(r), d);
  }
  @Get('employees/:id') async read(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
  ) {
    return this.staff.read(await this.scope(r), ref);
  }
  @Put('employees/:id') async edit(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
    @Body() d: unknown,
  ) {
    return this.staff.save(await this.scope(r), d, ref);
  }
  @Get('employees/:id/image') async image(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
    @Res() res: Response,
  ) {
    const image = await this.staff.image(await this.scope(r), ref);
    res
      .set({
        'Content-Type': 'image/webp',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      .send(image);
  }
  @Post('employees/:id/image')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 2097152, files: 1 } }),
  )
  async upload(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
    @Body('version') v: string,
    @UploadedFile() file?: UploadedImage,
  ) {
    return this.staff.changeImage(await this.scope(r), ref, v, file);
  }
  @Post('employees/:id/remove-image') async remove(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
    @Body('version') v: string,
  ) {
    return this.staff.changeImage(await this.scope(r), ref, v, undefined, true);
  }
  @Get('employees/:id/account') async candidate(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
  ) {
    return this.accounts.preview(await this.scope(r), ref);
  }
  @Post('employees/:id/account') async account(
    @Req() r: WorkRequest,
    @Param('id') ref: string,
    @Body() d: unknown,
  ) {
    return this.accounts.apply(await this.scope(r), ref, d);
  }
}
