import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, Min } from 'class-validator';

/** Lista "1,2,3" (ou repetida) vira number[]; valor inválido vira NaN (o @IsInt reprova com 400). */
export const csvIds = ({ value }: { value: unknown }): unknown => {
  if (value === undefined || value === null || value === '') return undefined;
  const parts = (Array.isArray(value) ? value : [value]).flatMap((v) => String(v).split(','));
  return parts.map((p) => p.trim()).filter((p) => p !== '').map((p) => (/^\d{1,10}$/.test(p) ? Number(p) : Number.NaN));
};

/** GET /certificates/prepare/candidates?eventId= OU ?studentIds=1,2,3 (até 100). */
export class PrepareCandidatesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  eventId?: number;

  @IsOptional()
  @Transform(csvIds)
  @IsArray()
  @ArrayMaxSize(100, { message: 'studentIds aceita no máximo 100 alunos.' })
  @IsInt({ each: true })
  @Min(1, { each: true })
  studentIds?: number[];
}
