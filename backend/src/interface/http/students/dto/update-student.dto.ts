import { StudentStatus } from '@prisma/client';
import { IsDateString, IsEmail, IsEnum, IsInt, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { IsImageRef } from '../../../../shared/uploads/image-ref';
import { studentTextOrNull } from './create-student.dto';

/**
 * Update parcial. Semantica de PATCH: campo ausente = nao mexe; `null` = LIMPA a coluna (so nos
 * campos nulláveis no schema: unitId, nickname, fullName, birthDate, document, phone, email, photo, joinedAt).
 * Colunas obrigatorias (name, status) usam `@ValidateIf(v !== undefined)` em vez de
 * `@IsOptional()`, que deixaria `null` passar e o Prisma devolveria 500: aqui `null` falha a
 * validacao (400).
 */
export class UpdateStudentDto {
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @MinLength(2)
  name?: string;

  /** Apelido NESTE grupo (<= 40); null ou "" limpa. */
  @IsOptional()
  @Transform(studentTextOrNull)
  @IsString()
  @MaxLength(40, { message: 'nickname deve ter no máximo 40 caracteres.' })
  nickname?: string | null;

  /** Nome completo NESTE grupo (<= 120); null ou "" limpa. */
  @IsOptional()
  @Transform(studentTextOrNull)
  @IsString()
  @MaxLength(120, { message: 'fullName deve ter no máximo 120 caracteres.' })
  fullName?: string | null;

  @IsOptional()
  @IsInt()
  unitId?: number | null;

  @IsOptional()
  @IsDateString()
  birthDate?: string | null;

  @IsOptional()
  @IsString()
  document?: string | null;

  @IsOptional()
  @IsString()
  phone?: string | null;

  @IsOptional()
  @IsEmail()
  email?: string | null;

  @IsOptional()
  @IsImageRef()
  photo?: string | null;

  @ValidateIf((_, v) => v !== undefined)
  @IsEnum(StudentStatus)
  status?: StudentStatus;

  @IsOptional()
  @IsDateString()
  joinedAt?: string | null;
}