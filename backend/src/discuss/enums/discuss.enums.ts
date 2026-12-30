export enum DiscussConversationType {
  Direct = 'direct',
  Group = 'group',
}

export enum DiscussMemberRole {
  Owner = 'owner',
  Admin = 'admin',
  Member = 'member',
}

export enum DiscussMessageType {
  Text = 'text',
  System = 'system',
}

export const DISCUSS_DEFAULT_PAGE_SIZE = 30;
export const DISCUSS_MAX_PAGE_SIZE = 100;
export const DISCUSS_MAX_MESSAGE_LENGTH = 8000;
