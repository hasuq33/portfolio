import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsDefined,
  IsEmail,
  IsEnum,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  ArrayMaxSize,
  ArrayUnique,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { CrmPriority, CrmStatus, CrmType } from '../schemas/crm-lead.schema';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
export class CrmLeadFieldsDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(trim)
  contactName?: string;
  @IsOptional() @IsString() @MaxLength(500) @Transform(trim) phone?: string;
  @IsOptional() @IsString() @MaxLength(500) @Transform(trim) mobile?: string;
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(trim)
  companyName?: string;
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(trim)
  jobPosition?: string;
  @IsOptional() @IsString() @MaxLength(500) @Transform(trim) street?: string;
  @IsOptional() @IsString() @MaxLength(500) @Transform(trim) street2?: string;
  @IsOptional() @IsString() @MaxLength(500) @Transform(trim) city?: string;
  @IsOptional() @IsString() @MaxLength(500) @Transform(trim) state?: string;
  @IsOptional() @IsString() @MaxLength(500) @Transform(trim) zip?: string;
  @IsOptional() @IsString() @MaxLength(500) @Transform(trim) country?: string;
  @IsOptional() @IsString() @MaxLength(500) @Transform(trim) source?: string;
  @IsOptional()
  @ValidateIf((_o, v) => v !== '')
  @IsEmail()
  @MaxLength(500)
  email?: string;
  @IsOptional()
  @ValidateIf((_o, v) => v !== '')
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true })
  @MaxLength(500)
  website?: string;
  @IsOptional() @IsMongoId() userId?: string | null;
  @IsOptional() @IsMongoId() salesTeamId?: string | null;
  @IsOptional() @IsMongoId() stageId?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsMongoId({ each: true })
  tagIds?: string[];
  @IsOptional() @IsEnum(CrmPriority) priority?: CrmPriority;
  @IsOptional() @IsNumber() @Min(0) expectedRevenue?: number;
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @ValidateIf((_o, value) => value !== '')
  @Matches(/^[A-Z]{3}$/)
  currencyCode?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(100) probability?: number;
  @IsOptional() @IsString() @MaxLength(20000) description?: string;
  @IsOptional() @IsString() @MaxLength(20000) internalNotes?: string;
  @IsOptional() @ValidateIf((_o, v) => v !== '') @IsDateString() dateDeadline?:
    string | null;
}
export class CreateCrmLeadDto extends CrmLeadFieldsDto {
  @IsString() @IsNotEmpty() @MaxLength(200) @Transform(trim) name!: string;
  @IsMongoId() companyId!: string;
  @IsOptional() @IsEnum(CrmType) type?: CrmType;
}
export class UpdateCrmLeadDto extends CrmLeadFieldsDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @Transform(trim)
  name?: string;
  @IsOptional() @IsMongoId() companyId?: string;
  @IsOptional() @IsInt() @Min(0) version?: number;
}
export class ConvertLeadDto {
  @IsOptional() @IsMongoId() salesTeamId?: string | null;
  @IsOptional() @IsMongoId() userId?: string | null;
  @IsOptional() @IsMongoId() stageId?: string | null;
  @IsOptional() @IsInt() @Min(0) version?: number;
}
export class UpdateOpportunityStatusDto {
  @IsEnum(CrmStatus) status!: CrmStatus;
  @IsOptional() @IsString() @MaxLength(2000) lostReason?: string;
  @IsOptional() @IsMongoId() lostReasonId?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsInt() @Min(0) version?: number;
}
export class CrmStageDto {
  @IsString() @IsNotEmpty() @MaxLength(100) @Transform(trim) name!: string;
  @IsMongoId() companyId!: string;
  @IsOptional() @IsInt() @Min(0) sequence?: number;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsBoolean() fold?: boolean;
  @IsOptional() @IsBoolean() isWon?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsMongoId({ each: true })
  salesTeamIds?: string[];
  @IsOptional() @IsNumber() @Min(0) @Max(100) probability?: number;
  @IsOptional()
  @ValidateIf((_o, v) => v !== '')
  @Matches(/^#[0-9a-f]{6}$/i)
  color?: string;
}
export class MoveOpportunityDto {
  @IsDefined() @IsMongoId() stageId!: string;
  @IsDateString({ strict: true }) updatedAt!: string;
  @IsOptional() @IsInt() @Min(0) version?: number;
}
export class CrmTagDto {
  @IsString() @IsNotEmpty() @MaxLength(100) @Transform(trim) name!: string;
  @IsMongoId() companyId!: string;
  @IsOptional()
  @ValidateIf((_o, v) => v !== '')
  @Matches(/^#[0-9a-fA-F]{6}$/)
  color?: string;
}

export class CrmSalesTeamDto {
  @IsString() @IsNotEmpty() @MaxLength(100) @Transform(trim) name!: string;
  @IsMongoId() companyId!: string;
  @IsMongoId() teamLeaderId!: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsMongoId({ each: true })
  memberIds?: string[];
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsBoolean() useLeads?: boolean;
  @IsOptional() @IsBoolean() useOpportunities?: boolean;
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  @Transform(trim)
  description?: string;
}

export class CrmLostReasonDto {
  @IsString() @IsNotEmpty() @MaxLength(100) @Transform(trim) name!: string;
  @IsMongoId() companyId!: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class CreateCrmInquiryDto {
  @IsString() @IsNotEmpty() @MaxLength(160) @Transform(trim) name!: string;
  @IsEmail() @MaxLength(254) @Transform(trim) email!: string;
  @IsOptional() @IsString() @MaxLength(50) @Transform(trim) phone?: string;
  @IsString() @IsNotEmpty() @MaxLength(5000) @Transform(trim) message!: string;
}
