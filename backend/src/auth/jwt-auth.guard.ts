import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { ACCESS_TOKEN_COOKIE } from './auth.constants';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: unknown }>();
    const accessToken = (
      request.cookies as Record<string, string> | undefined
    )?.[ACCESS_TOKEN_COOKIE];
    if (!accessToken)
      throw new UnauthorizedException('Authentication is required.');

    const user = await this.authService.authenticateAccessToken(accessToken);
    if (
      user.accountType === 'portal' &&
      !Reflect.getMetadata('portalRoute', context.getHandler())
    )
      throw new ForbiddenException('An internal account is required.');
    request.user = user;
    return true;
  }
}
