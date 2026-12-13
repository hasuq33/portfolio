import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter?: Transporter;

  constructor(private readonly configService: ConfigService) {
    const host = this.configService.get<string>('SMTP_HOST');
    const user = this.configService.get<string>('SMTP_USER');
    const password = this.configService.get<string>('SMTP_PASSWORD');
    const port = Number(this.configService.get<string>('SMTP_PORT') ?? 587);

    if (host && user && password) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass: password },
      });
    } else if (this.configService.get<string>('NODE_ENV') === 'production') {
      throw new Error(
        'SMTP_HOST, SMTP_USER, and SMTP_PASSWORD are required in production.',
      );
    } else {
      this.logger.warn(
        'SMTP is not configured. Password-reset emails will not be delivered.',
      );
    }
  }

  async sendPasswordResetEmail(input: {
    invite?: boolean;
    email: string;
    name?: string;
    token: string;
    expiresMinutes: number;
  }) {
    if (!this.transporter) throw new Error('SMTP is not configured.');

    const frontendUrl =
      this.configService.get<string>('FRONTEND_URL') ??
      this.configService.get<string>('ALLOWED_URL') ??
      'http://localhost:3000';
    const resetUrl = new URL('/web/reset-password', frontendUrl);
    resetUrl.searchParams.set('token', input.token);
    const safeName = this.escapeHtml(input.name?.trim() || 'there');
    const safeResetUrl = this.escapeHtml(resetUrl.toString());

    const label = input.invite
      ? 'Set up your employee account'
      : 'Password reset requested';
    const action = input.invite ? 'Set Password' : 'Reset Password';
    await this.transporter.sendMail({
      from:
        this.configService.get<string>('MAIL_FROM') ??
        this.configService.getOrThrow<string>('SMTP_USER'),
      to: input.email,
      subject: label,
      text: `Hello ${input.name?.trim() || 'there'},\n\n${action}: ${resetUrl.toString()}\n\nThis link expires in ${input.expiresMinutes} minutes. If you did not request this, ignore this email.`,
      html: `
        <div style="font-family:Arial,sans-serif;line-height:1.6;color:#171717">
          <h2>${label}</h2>
          <p>Hello ${safeName},</p>
          <p>Use the secure link below to choose a new password.</p>
          <p><a href="${safeResetUrl}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#171717;color:#fff;text-decoration:none">${action}</a></p>
          <p>This link expires in ${input.expiresMinutes} minutes and can only be used once.</p>
          <p>If you did not request this, you can safely ignore this email.</p>
        </div>
      `,
    });
  }

  async sendRecordEmail(input: {
    recipients: string[];
    subject: string;
    body: string;
    messageId: string;
    attachments: { filename: string; content: Buffer }[];
  }) {
    if (!this.transporter)
      throw Object.assign(new Error('SMTP not configured'), {
        code: 'ENOCONFIG',
      });
    const result = (await this.transporter.sendMail({
      from:
        this.configService.get<string>('MAIL_FROM') ||
        this.configService.getOrThrow<string>('SMTP_USER'),
      to: input.recipients,
      subject: input.subject,
      text: input.body,
      messageId: input.messageId,
      attachments: input.attachments,
      disableFileAccess: true,
      disableUrlAccess: true,
    })) as { accepted?: unknown[]; rejected?: unknown[]; messageId?: string };
    return {
      accepted: result.accepted?.length ?? 0,
      rejected: result.rejected?.length ?? 0,
      providerId: result.messageId ?? input.messageId,
    };
  }

  private escapeHtml(value: string) {
    return value.replace(
      /[&<>'"]/g,
      (character) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          "'": '&#39;',
          '"': '&quot;',
        })[character] ?? character,
    );
  }
}
