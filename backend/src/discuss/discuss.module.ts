import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { Company, CompanySchema } from '../schemas/company.schema';
import { Group, GroupSchema } from '../schemas/groups.schema';
import { User, UserSchema } from '../schemas/user.schema';
import { DiscussAuthorizationService } from './authorization/discuss-authorization.service';
import { DiscussNoStoreInterceptor } from './common/discuss-no-store.interceptor';
import { DiscussRateLimitService } from './common/discuss-rate-limit.service';
import {
  ConversationController,
  DiscussDirectoryController,
} from './conversations/conversation.controller';
import {
  DiscussConversation,
  DiscussConversationSchema,
} from './conversations/conversation.schema';
import {
  DiscussConversationMember,
  DiscussConversationMemberSchema,
} from './conversations/conversation-member.schema';
import { ConversationService } from './conversations/conversation.service';
import { MessageEncryptionService } from './encryption/message-encryption.service';
import { DiscussGateway } from './gateway/discuss.gateway';
import { MessageController } from './messages/message.controller';
import {
  DiscussMessage,
  DiscussMessageSchema,
} from './messages/message.schema';
import { MessageService } from './messages/message.service';
import {
  DiscussMessageReaction,
  DiscussMessageReactionSchema,
} from './messages/reaction.schema';
import {
  DiscussMessageStar,
  DiscussMessageStarSchema,
} from './messages/star.schema';
import {
  DISCUSS_PRESENCE_STORE,
  InMemoryDiscussPresenceStore,
  PresenceService,
} from './presence/presence.service';

@Module({
  imports: [
    AuthModule,
    AccessModule,
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Group.name, schema: GroupSchema },
      { name: Company.name, schema: CompanySchema },
      { name: DiscussConversation.name, schema: DiscussConversationSchema },
      {
        name: DiscussConversationMember.name,
        schema: DiscussConversationMemberSchema,
      },
      { name: DiscussMessage.name, schema: DiscussMessageSchema },
      {
        name: DiscussMessageReaction.name,
        schema: DiscussMessageReactionSchema,
      },
      { name: DiscussMessageStar.name, schema: DiscussMessageStarSchema },
    ]),
  ],
  controllers: [
    ConversationController,
    DiscussDirectoryController,
    MessageController,
  ],
  providers: [
    MessageEncryptionService,
    DiscussAuthorizationService,
    DiscussRateLimitService,
    DiscussNoStoreInterceptor,
    {
      provide: DISCUSS_PRESENCE_STORE,
      useClass: InMemoryDiscussPresenceStore,
    },
    PresenceService,
    ConversationService,
    MessageService,
    DiscussGateway,
  ],
  exports: [
    ConversationService,
    MessageService,
    DiscussGateway,
    PresenceService,
    MessageEncryptionService,
  ],
})
export class DiscussModule {}
