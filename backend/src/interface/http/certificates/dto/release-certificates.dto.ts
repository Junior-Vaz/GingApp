import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, Min } from 'class-validator';

/** POST /certificates/release: `{ ids }` OU `{ eventId }` (exatamente um — o service responde 400 nos outros casos). */
export class ReleaseCertificatesDto {
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'ids não pode ser vazio.' })
  @ArrayMaxSize(2000, { message: 'ids tem itens demais.' })
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids?: number[];

  @IsOptional()
  @IsInt()
  @Min(1)
  eventId?: number;
}
