import { BadRequestException, ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import { isDateString, isEmail } from 'class-validator';
import { sanitizeBlogHtml } from '../blogs/blog-html';
import {
  configKinds,
  workKinds,
  type WorkKind,
  type ConfigKind,
} from './work.schemas';

export type Input = Record<string, unknown>;
export function invalid(field: string, message: string): never {
  throw new BadRequestException({ message, errors: [{ field, message }] });
}
export function input(value: unknown, keys: readonly string[]): Input {
  if (!value || Array.isArray(value) || typeof value !== 'object')
    throw new BadRequestException('Expected an object.');
  for (const key of Object.keys(value))
    if (!keys.includes(key)) invalid(key, 'Unsupported field: ' + key);
  return value as Input;
}
export function str(
  value: unknown,
  field: string,
  max = 180,
  required = true,
): string {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    (required && !value.trim())
  )
    invalid(
      field,
      'Enter a valid ' + field + ' (up to ' + max + ' characters).',
    );
  return value.trim();
}
export function textBody(
  value: unknown,
  field: string,
  max = 20000,
  required = true,
) {
  const body = str(value, field, max, required).replaceAll('\u0000', '').trim();
  if (required && !body) invalid(field, 'Enter a message.');
  return body;
}
export const description = (value: unknown) =>
  sanitizeBlogHtml(str(value, 'description', 100000, false)).replace(
    /<img\b[^>]*>/gi,
    '',
  );
export function emailList(value: unknown) {
  const items = list(value, 'recipients', 20).map((v) =>
    str(v, 'recipients', 254).toLowerCase(),
  );
  if (!items.length || items.some((v) => !isEmail(v)))
    invalid('recipients', 'Enter valid email addresses.');
  return [...new Set(items)];
}
export function choice<T extends string>(
  v: unknown,
  field: string,
  values: readonly T[],
): T {
  if (typeof v !== 'string' || !values.includes(v as T))
    invalid(field, 'Choose a valid ' + field + '.');
  return v as T;
}
export const businessKind = (value: unknown): WorkKind =>
  choice(value, 'model', workKinds);
export const configurationKind = (value: unknown): ConfigKind =>
  choice(value, 'model', configKinds);
export function id(v: unknown, field = 'id'): Types.ObjectId {
  if (v instanceof Types.ObjectId) return v;
  if (typeof v !== 'string' || !/^[a-f\d]{24}$/i.test(v))
    invalid(field, 'Choose a valid record.');
  return new Types.ObjectId(v);
}
export function list(v: unknown, field: string, max = 150): unknown[] {
  if (!Array.isArray(v) || v.length > max)
    invalid(field, 'Choose at most ' + max + ' entries.');
  return v;
}
export function ids(v: unknown, field: string, max = 150) {
  return [
    ...new Set(list(v, field, max).map((i) => id(i, field).toHexString())),
  ].map((i) => id(i));
}
export const eq = (x: unknown, y: unknown) =>
  x instanceof Types.ObjectId
    ? x.equals(y as Types.ObjectId)
    : y instanceof Types.ObjectId
      ? y.equals(x as Types.ObjectId)
      : x === y;
export const includesId = (values: readonly Types.ObjectId[], v: unknown) =>
  values.some((item) => eq(item, v));
export function bool(v: unknown, field: string) {
  if (typeof v !== 'boolean') invalid(field, 'Expected true or false.');
  return v;
}
export function numberField(
  v: unknown,
  field: string,
  max = 1e7,
  integer = true,
) {
  if (
    typeof v !== 'number' ||
    !Number.isFinite(v) ||
    v < 0 ||
    v > max ||
    (integer && !Number.isInteger(v))
  )
    invalid(
      field,
      'Enter a valid non-negative ' + (integer ? 'integer.' : 'number.'),
    );
  return v;
}
export function date(v: unknown, field: string) {
  if (
    typeof v !== 'string' ||
    !/^\d{4}-\d\d-\d\d$/.test(v) ||
    !isDateString(v, { strict: true })
  )
    invalid(field, 'Choose a valid date.');
  return v;
}
export function today(zone?: string): string {
  try {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}
export function dueDay(start: string, count: number, unit: string) {
  const d = new Date(start + 'T00:00:00Z');
  if (unit === 'months') {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + count);
    const last = new Date(d);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    d.setUTCDate(Math.min(day, last.getUTCDate()));
  } else d.setUTCDate(d.getUTCDate() + count * (unit === 'weeks' ? 7 : 1));
  return d.toISOString().slice(0, 10);
}
export function version(data: Input, old: { version: number }) {
  if (
    numberField(data.version, 'version', Number.MAX_SAFE_INTEGER) !==
    old.version
  )
    throw new ConflictException(
      'This record has changed. Reload before saving.',
    );
}
export function regex(value: unknown) {
  return new RegExp(
    str(value, 'search', 200, false).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    'i',
  );
}
export function color(v: unknown) {
  if (v === '') return undefined;
  if (typeof v !== 'string' || !/^#[a-f\d]{6}$/i.test(v))
    invalid('color', 'Use a six-digit hex color.');
  return v;
}
export function paging(data: Input) {
  const offset = numberField(data.offset ?? 0, 'offset', 10000000);
  const limit = numberField(data.limit ?? 24, 'limit', 200);
  if (!limit) invalid('limit', 'The page size must be positive.');
  return { offset, limit };
}
export const stale = () =>
  new ConflictException('This record changed. Refresh and try again.');
