import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { companyIdFromRequest } from '../authorization/discuss-authorization.service';
import { DiscussNoStoreInterceptor } from '../common/discuss-no-store.interceptor';
import type { DiscussRequest } from '../interfaces/discuss.types';
import {
  EditMessageDto,
  ListMessagesQueryDto,
  MessageSnapshotDto,
  SendMessageDto,
  SetMessageStarDto,
  SetReactionDto,
} from './dto/message.dto';
import { MessageService } from './message.service';

@Controller('discuss/conversations/:conversationId/messages')
@UseGuards(JwtAuthGuard)
@UseInterceptors(DiscussNoStoreInterceptor)
export class MessageController {
  constructor(private readonly messages: MessageService) {}

  @Post('snapshot')
  snapshot(
    @Req() request: DiscussRequest,
    @Param('conversationId') conversationId: string,
    @Body() dto: MessageSnapshotDto,
  ) {
    return this.messages.snapshot(
      request.user,
      conversationId,
      companyIdFromRequest(request),
      dto.ids,
    );
  }

  @Patch(':messageId')
  edit(
    @Req() request: DiscussRequest,
    @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string,
    @Body() dto: EditMessageDto,
  ) {
    return this.messages.edit(
      request.user,
      conversationId,
      companyIdFromRequest(request),
      messageId,
      dto,
    );
  }

  @Delete(':messageId')
  remove(
    @Req() request: DiscussRequest,
    @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string,
  ) {
    return this.messages.remove(
      request.user,
      conversationId,
      companyIdFromRequest(request),
      messageId,
    );
  }

  @Post(':messageId/reaction')
  react(
    @Req() request: DiscussRequest,
    @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string,
    @Body() dto: SetReactionDto,
  ) {
    return this.messages.setReaction(
      request.user,
      conversationId,
      companyIdFromRequest(request),
      messageId,
      dto,
    );
  }

  @Post(':messageId/star')
  star(
    @Req() request: DiscussRequest,
    @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string,
    @Body() dto: SetMessageStarDto,
  ) {
    return this.messages.setStar(
      request.user,
      conversationId,
      companyIdFromRequest(request),
      messageId,
      dto.active,
    );
  }

  @Get(':messageId/context')
  context(
    @Req() request: DiscussRequest,
    @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string,
  ) {
    return this.messages.listMessageContext(
      request.user,
      conversationId,
      companyIdFromRequest(request),
      messageId,
    );
  }

  @Get()
  list(
    @Req() request: DiscussRequest,
    @Param('conversationId') conversationId: string,
    @Query() query: ListMessagesQueryDto,
  ) {
    return this.messages.listMessages(
      request.user,
      conversationId,
      companyIdFromRequest(request),
      query,
    );
  }

  @Post()
  send(
    @Req() request: DiscussRequest,
    @Param('conversationId') conversationId: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.messages.sendMessage(
      request.user,
      conversationId,
      companyIdFromRequest(request),
      dto,
    );
  }
}
