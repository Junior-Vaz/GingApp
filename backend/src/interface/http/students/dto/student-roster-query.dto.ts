import { StaffRole, StudentStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { normalizeUserText } from '../../feed/feed-text';
import { parseRosterFields, ROSTER_FIELDS, ROSTER_LAYOUTS, ROSTER_TITLE_MAX, RosterField, RosterLayout } from '../student-roster';

/** 'true'/'false' (texto da query) -> boolean; qualquer outra coisa passa crua e o @IsBoolean rejeita (400). */
const toBool = ({ value }: { value: unknown }): unknown => (value === 'true' ? true : value === 'false' ? false : value);

/**
 * GET /students/roster.pdf (docs/CONTRATO_RELACAO_ALUNOS_PDF.md §1): os MESMOS filtros da lista (`q`, `status`, `unitId`, `role`,
 * `groupRoleId`; o `where` é o StudentsService.listWhere) + as opções do PDF. Sem paginação (`limit`/`offset`/`order` = 400, pelo
 * forbidNonWhitelisted global): a relação é sempre completa e em ordem alfabética.
 */
export class StudentRosterQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsEnum(StudentStatus)
  status?: StudentStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  unitId?: number;

  @IsOptional()
  @IsEnum(StaffRole)
  role?: StaffRole;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  groupRoleId?: number;

  @IsOptional()
  @IsIn(ROSTER_LAYOUTS, { message: `layout deve ser um de: ${ROSTER_LAYOUTS.join(', ')}.` })
  layout?: RosterLayout;

  /** Lista separada por vírgula (ou repetida). Campo desconhecido = 400; `fields=` vazio = nenhum campo opcional. */
  @IsOptional()
  @Transform(({ value }) => parseRosterFields(value))
  @IsArray({ message: 'fields deve ser uma lista separada por vírgula.' })
  @IsIn(ROSTER_FIELDS, { each: true, message: `fields só aceita: ${ROSTER_FIELDS.join(', ')}.` })
  fields?: RosterField[];

  @IsOptional()
  @Transform(toBool)
  @IsBoolean({ message: 'foto deve ser true ou false.' })
  foto?: boolean;

  /** 1..80 caracteres (depois de normalizado). O service ainda limpa o que as fontes não desenham. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? (normalizeUserText(value, false) ?? '') : value))
  @IsString()
  @MinLength(1, { message: `titulo deve ter de 1 a ${ROSTER_TITLE_MAX} caracteres.` })
  @MaxLength(ROSTER_TITLE_MAX, { message: `titulo deve ter de 1 a ${ROSTER_TITLE_MAX} caracteres.` })
  titulo?: string;
}
