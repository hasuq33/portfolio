import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { CreateCrmInquiryDto } from './dto/crm.dto';
import { CrmService } from './crm.service';

@Controller('crm')
export class CrmInquiryController {
  private readonly buckets = new Map<string, number>();
  private windowEndsAt = 0;

  constructor(private readonly crm: CrmService) {}

  @Post('inquiries')
  create(@Body() body: CreateCrmInquiryDto, @Req() request: Request) {
    const now = Date.now();
    if (now >= this.windowEndsAt) {
      this.buckets.clear();
      this.windowEndsAt = now + 60_000;
    }
    // Use the connection address (or Express's trusted proxy configuration),
    // never a client-provided forwarding header.
    const ip = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    const count = this.buckets.get(ip) ?? 0;
    if (count >= 5 || (!count && this.buckets.size >= 4096)) {
      throw new HttpException(
        'Too many enquiries. Please try again in a minute.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.buckets.set(ip, count + 1);
    return this.crm.createWebsiteInquiry(body);
  }
}
