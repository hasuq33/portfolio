import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import {
  companyIdFromRequest,
  DiscussAuthorizationService,
} from '../authorization/discuss-authorization.service';
import { DiscussNoStoreInterceptor } from '../common/discuss-no-store.interceptor';
import type { DiscussRequest } from '../interfaces/discuss.types';
import { ConversationService } from './conversation.service';
import {
  AddGroupMembersDto,
  ConversationPreferencesDto,
  CreateDirectConversationDto,
  CreateGroupConversationDto,
  ListConversationsQueryDto,
  MarkConversationReadDto,
} from './dto/conversation.dto';
import { MessageService } from '../messages/message.service';
import { ListStarredQueryDto } from '../messages/dto/message.dto';

class SearchUsersQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  q?: string;
}

@Controller('discuss/conversations')
@UseGuards(JwtAuthGuard)
@UseInterceptors(DiscussNoStoreInterceptor)
export class ConversationController {
  constructor(
    private readonly conversations: ConversationService,
    private readonly messages: MessageService,
  ) {}

  @Get()
  list(
    @Req() request: DiscussRequest,
    @Query() query: ListConversationsQueryDto,
  ) {
    return this.conversations.listConversations(
      request.user,
      companyIdFromRequest(request),
      query.q,
    );
  }

  @Post('direct')
  createDirect(
    @Req() request: DiscussRequest,
    @Body() dto: CreateDirectConversationDto,
  ) {
    return this.conversations.createDirect(
      request.user,
      companyIdFromRequest(request),
      dto,
    );
  }

  @Post('group')
  createGroup(
    @Req() request: DiscussRequest,
    @Body() dto: CreateGroupConversationDto,
  ) {
    return this.conversations.createGroup(
      request.user,
      companyIdFromRequest(request),
      dto,
    );
  }

  @Get(':id')
  get(@Req() request: DiscussRequest, @Param('id') id: string) {
    return this.conversations.getConversation(
      request.user,
      id,
      companyIdFromRequest(request),
    );
  }

  @Patch(':id/preferences')
  preferences(
    @Req() request: DiscussRequest,
    @Param('id') id: string,
    @Body() dto: ConversationPreferencesDto,
  ) {
    return this.conversations.setPreferences(
      request.user,
      id,
      companyIdFromRequest(request),
      dto,
    );
  }

  @Get(':id/members')
  members(@Req() request: DiscussRequest, @Param('id') id: string) {
    return this.conversations.getMembers(
      request.user,
      id,
      companyIdFromRequest(request),
    );
  }

  @Post(':id/members')
  addMembers(
    @Req() request: DiscussRequest,
    @Param('id') id: string,
    @Body() dto: AddGroupMembersDto,
  ) {
    return this.conversations.addMembers(
      request.user,
      id,
      companyIdFromRequest(request),
      dto,
    );
  }

  @Delete(':id/members/:userId')
  removeMember(
    @Req() request: DiscussRequest,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    return this.conversations.removeMember(
      request.user,
      id,
      companyIdFromRequest(request),
      userId,
    );
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  markRead(
    @Req() request: DiscussRequest,
    @Param('id') id: string,
    @Body() dto: MarkConversationReadDto,
  ) {
    return this.messages.markRead(
      request.user,
      id,
      companyIdFromRequest(request),
      dto.messageId,
    );
  }
}

@Controller('discuss')
@UseGuards(JwtAuthGuard)
@UseInterceptors(DiscussNoStoreInterceptor)
export class DiscussDirectoryController {
  constructor(
    private readonly authz: DiscussAuthorizationService,
    private readonly conversations: ConversationService,
    private readonly messages: MessageService,
  ) {}

  @Get('context')
  context(@Req() request: DiscussRequest) {
    return this.authz.availableCompanies(request.user);
  }

  @Get('starred')
  starred(@Req() request: DiscussRequest, @Query() query: ListStarredQueryDto) {
    return this.messages.listStarred(
      request.user,
      companyIdFromRequest(request),
      query.before,
    );
  }

  @Get('users')
  users(@Req() request: DiscussRequest, @Query() query: SearchUsersQueryDto) {
    return this.authz.findEligibleUsers(
      request.user,
      companyIdFromRequest(request),
      query.q,
    );
  }

  @Get('unread')
  unread(@Req() request: DiscussRequest) {
    return this.conversations.unread(
      request.user,
      companyIdFromRequest(request),
    );
  }
}
