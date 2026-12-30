import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { DISCUSS_REACTIONS } from '../reaction.schema';
import {
  DISCUSS_MAX_MESSAGE_LENGTH,
  DISCUSS_MAX_PAGE_SIZE,
} from '../../enums/discuss.enums';

export class MessageContentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(DISCUSS_MAX_MESSAGE_LENGTH)
  @Matches(/\S/, { message: 'Message content cannot be empty.' })
  content!: string;
}

export class SendMessageDto extends MessageContentDto {
  @IsString()
  @Length(8, 100)
  @Matches(/^[A-Za-z0-9_-]+$/, {
    message: 'clientMessageId contains unsupported characters.',
  })
  clientMessageId!: string;

  @IsOptional()
  @IsMongoId()
  replyToMessageId?: string;
}

export class EditMessageDto extends MessageContentDto {
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  revision!: number;
}

export class MessageSnapshotDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsMongoId({ each: true })
  ids!: string[];
}

export class SetReactionDto {
  @IsIn(DISCUSS_REACTIONS)
  emoji!: string;

  @IsBoolean()
  active!: boolean;
}

export class SetMessageStarDto {
  @IsBoolean()
  active!: boolean;
}

export class ListStarredQueryDto {
  @IsOptional()
  @IsMongoId()
  before?: string;
}

export class SocketSendMessageDto extends SendMessageDto {
  @IsMongoId()
  conversationId!: string;
}

export class ListMessagesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(DISCUSS_MAX_PAGE_SIZE)
  limit?: number;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  before?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  after?: string;
}

export class SocketConversationDto {
  @IsMongoId()
  conversationId!: string;
}

export class SocketReadDto extends SocketConversationDto {
  @IsMongoId()
  messageId!: string;
}
