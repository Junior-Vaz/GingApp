import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { StudentStatus } from '@prisma/client';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { AuthenticatedUser } from '../../../shared/interfaces/jwt-payload.interface';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { UPLOAD_FILENAME_REGEX, uploadFilenameOf } from '../../../shared/uploads/image-ref';
import { detectImageType } from '../../../shared/uploads/image-signature';
import { resolveUploadsDir } from '../../../shared/uploads/uploads-dir';
import { LEVEL_SELECT, withRope } from '../graduations/rope';
import { loadSharp, MAX_IMAGE_BYTES } from '../certificates/certificate-pdf';
import { logoRefOf } from '../certificates/certificate-layout';
import { StudentRosterQueryDto } from './dto/student-roster-query.dto';
import { renderRosterPdf, RosterRow } from './student-roster-pdf';
import {
  canonicalFields,
  filtersSummary,
  ROSTER_MAX_STUDENTS,
  rosterFileName,
  rosterTitle,
  studentAge,
} from './student-roster';
import { StudentsService } from './students.service';

export const ROSTER_ERROR = { EMPTY: 'ROSTER_EMPTY', LIMIT: 'ROSTER_LIMIT' } as const;

/** Lado (px) das fotos no PDF: 160 px cobre o avatar de 64 pt do cartão a ~180 dpi e mantém o arquivo leve. */
const PHOTO_PX = 160;
/** Fotos processadas ao mesmo tempo (sharp usa threads próprias; o teto protege a memória). */
const PHOTO_CONCURRENCY = 8;
/** Idade (anos) abaixo da qual o aluno é menor: só ele mostra o responsável. */
const ADULT_AGE = 18;

const logger = new Logger('StudentRoster');

export interface RosterResult {
  pdf: Buffer;
  total: number;
  filename: string;
  layout: 'lista' | 'cartoes';
  fields: string[];
  foto: boolean;
}

/** Ponto de ajuste dos testes (teto de alunos menor, fonte inexistente para o texto ficar legível, diretório de uploads). A produção não mexe. */
export interface RosterSettings {
  maxStudents: number;
  fontsDir?: string;
  uploadsDir?: string;
}

const rosterError = (status: HttpStatus, code: string, message: string, extra: Record<string, unknown> = {}): HttpException =>
  new HttpException({ statusCode: status, error: status === HttpStatus.NOT_FOUND ? 'Not Found' : 'Conflict', code, message, ...extra }, status);

/** Processa os itens com no máximo `limit` em andamento (a ordem do resultado é a da entrada). */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Lê `/api/uploads/<uuid>.<ext>` SÓ do diretório de uploads (o nome passa pela regex do upload: nunca `..`, nunca URL externa), com teto
 * de tamanho e tipo conferido pelos magic bytes, e devolve uma imagem pequena que o pdfkit aceita. Qualquer problema = null.
 */
async function readUploadImage(filename: string, uploadsDir: string, resize: (data: Buffer) => Promise<Buffer>): Promise<Buffer | null> {
  try {
    if (!UPLOAD_FILENAME_REGEX.test(filename)) return null;
    const full = path.join(uploadsDir, filename);
    const stat = await fs.stat(full);
    if (!stat.isFile() || stat.size > MAX_IMAGE_BYTES) return null;
    const data = await fs.readFile(full);
    if (!detectImageType(data)) return null;
    return await resize(data);
  } catch {
    return null;
  }
}

/**
 * Relação de alunos em PDF (docs/CONTRATO_RELACAO_ALUNOS_PDF.md): monta os dados (filtros e escopo de unidade = StudentsService.listWhere,
 * anonimizados fora, ordem alfabética sem acento/caixa), reduz as fotos e entrega ao renderizador. Os dados extras (corda, turmas,
 * responsável) vêm em LOTE, só quando o campo foi pedido. Nunca lê/imprime documento (CPF).
 */
@Injectable()
export class StudentRosterService {
  readonly settings: RosterSettings = { maxStudents: ROSTER_MAX_STUDENTS };

  constructor(
    private readonly prisma: PrismaService,
    private readonly students: StudentsService,
  ) {}

  async generate(organizationId: number, user: AuthenticatedUser, query: StudentRosterQueryDto, now: Date = new Date()): Promise<RosterResult> {
    const layout = query.layout ?? 'lista';
    const fields = canonicalFields(query.fields);
    const foto = query.foto !== false;

    // O MESMO where da lista/CSV (organizationId sempre, escopo de unidade do professor, status/unidade/cargo/busca) + sem anonimizados.
    const where = { ...(await this.students.listWhere(organizationId, query, user)), anonymizedAt: null };
    const total = await this.prisma.student.count({ where });
    if (total === 0) throw rosterError(HttpStatus.NOT_FOUND, ROSTER_ERROR.EMPTY, 'Nenhum aluno encontrado para a relação.');
    if (total > this.settings.maxStudents) {
      throw rosterError(
        HttpStatus.CONFLICT,
        ROSTER_ERROR.LIMIT,
        `A relação aceita no máximo ${this.settings.maxStudents} alunos por PDF; use um filtro mais específico (${total} alunos encontrados).`,
        { total, max: this.settings.maxStudents },
      );
    }

    // `select` explícito: o documento (CPF) NUNCA é lido.
    const found = await this.prisma.student.findMany({
      where,
      select: {
        id: true,
        name: true,
        nickname: true,
        status: true,
        birthDate: true,
        phone: true,
        email: true,
        photo: true,
        unit: { select: { name: true } },
      },
      take: this.settings.maxStudents + 1,
    });
    // Corrida entre o count e o findMany (alguém cadastrou no meio): o teto vale para o que SAI no PDF, não só para a contagem.
    if (found.length > this.settings.maxStudents) {
      throw rosterError(
        HttpStatus.CONFLICT,
        ROSTER_ERROR.LIMIT,
        `A relação aceita no máximo ${this.settings.maxStudents} alunos por PDF; use um filtro mais específico (${found.length}+ alunos encontrados).`,
        { total: found.length, max: this.settings.maxStudents },
      );
    }
    // Ordem alfabética sem diferenciar acento/caixa (a collation do banco pode ser "C"); empate pelo id.
    const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
    found.sort((a, b) => collator.compare(a.name, b.name) || a.id - b.id);

    const ids = found.map((s) => s.id);
    const want = new Set(fields);
    const [ropes, classes, guardians, org, unitName, groupRoleName] = await Promise.all([
      want.has('corda') ? this.currentRopes(organizationId, ids) : Promise.resolve(new Map<number, RosterRow['rope']>()),
      want.has('turma') ? this.activeClasses(organizationId, ids) : Promise.resolve(new Map<number, string[]>()),
      want.has('responsavel')
        ? this.firstGuardians(
            organizationId,
            found.filter((s) => (studentAge(s.birthDate, now) ?? ADULT_AGE) < ADULT_AGE).map((s) => s.id),
          )
        : Promise.resolve(new Map<number, { name: string; phone: string | null }>()),
      this.prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true, slug: true, logo: true } }),
      query.unitId !== undefined
        ? this.prisma.unit.findFirst({ where: { id: query.unitId, organizationId }, select: { name: true } })
        : Promise.resolve(null),
      query.groupRoleId !== undefined
        ? this.prisma.groupRole.findFirst({ where: { id: query.groupRoleId, organizationId }, select: { name: true } })
        : Promise.resolve(null),
    ]);

    const uploadsDir = this.settings.uploadsDir ?? resolveUploadsDir();
    const photos = foto ? await this.loadPhotos(found.map((s) => s.photo), uploadsDir) : new Map<string, Buffer | null>();
    const logo = await this.loadLogo(org?.logo, uploadsDir);

    const rows: RosterRow[] = found.map((s) => {
      const ref = uploadFilenameOf(s.photo);
      const age = studentAge(s.birthDate, now);
      return {
        id: s.id,
        name: s.name,
        nickname: s.nickname,
        status: s.status,
        photo: foto && ref ? (photos.get(ref) ?? null) : null,
        rope: ropes.get(s.id) ?? null,
        classes: classes.get(s.id) ?? [],
        unit: s.unit?.name ?? null,
        birthDate: s.birthDate,
        age,
        phone: s.phone,
        email: s.email,
        // responsável: só de MENOR de 18 (nascimento desconhecido = não é tratado como menor)
        guardian: age !== null && age < ADULT_AGE ? (guardians.get(s.id) ?? null) : null,
      };
    });

    const groupName = org?.name ?? 'GingApp';
    const pdf = await renderRosterPdf(
      {
        groupName,
        logo,
        title: rosterTitle(query.titulo),
        subtitle: filtersSummary({
          status: query.status as StudentStatus | undefined,
          unitName: unitName?.name ?? (query.unitId !== undefined ? '(unidade não encontrada)' : null),
          role: query.role ?? null,
          groupRoleName: groupRoleName?.name ?? null,
          q: query.q ?? null,
        }),
        layout,
        fields: new Set(fields),
        showPhoto: foto,
        students: rows,
        generatedAt: now,
      },
      { fontsDir: this.settings.fontsDir },
    );
    return { pdf, total: rows.length, filename: rosterFileName(org?.slug || groupName, now), layout, fields, foto };
  }

  // ---- extras em lote ----

  /** Corda do nível atual: a graduação mais recente (graduatedAt desc, id desc) de cada aluno, em qualquer sistema. */
  private async currentRopes(organizationId: number, ids: number[]): Promise<Map<number, RosterRow['rope']>> {
    const out = new Map<number, RosterRow['rope']>();
    if (ids.length === 0) return out;
    const rows = await this.prisma.studentGraduation.findMany({
      where: { organizationId, studentId: { in: ids } },
      distinct: ['studentId'],
      orderBy: [{ graduatedAt: 'desc' }, { id: 'desc' }],
      select: { studentId: true, graduationLevel: { select: LEVEL_SELECT } },
    });
    for (const r of rows) {
      const rope = withRope(r.graduationLevel);
      out.set(r.studentId, { name: r.graduationLevel.name, style: rope.style, colors: rope.colors, tipStart: rope.tipStart, tipEnd: rope.tipEnd });
    }
    return out;
  }

  /** Turmas ATIVAS (matrícula ACTIVE em turma ACTIVE), por nome. */
  private async activeClasses(organizationId: number, ids: number[]): Promise<Map<number, string[]>> {
    const out = new Map<number, string[]>();
    if (ids.length === 0) return out;
    const rows = await this.prisma.classStudent.findMany({
      where: { organizationId, studentId: { in: ids }, status: 'ACTIVE', class: { status: 'ACTIVE' } },
      select: { studentId: true, class: { select: { name: true } } },
      orderBy: [{ class: { name: 'asc' } }, { id: 'asc' }],
    });
    for (const r of rows) out.set(r.studentId, [...(out.get(r.studentId) ?? []), r.class.name]);
    return out;
  }

  /** 1º responsável (o cadastrado primeiro) de cada aluno informado. */
  private async firstGuardians(organizationId: number, ids: number[]): Promise<Map<number, { name: string; phone: string | null }>> {
    const out = new Map<number, { name: string; phone: string | null }>();
    if (ids.length === 0) return out;
    const rows = await this.prisma.studentGuardian.findMany({
      where: { organizationId, studentId: { in: ids } },
      orderBy: { id: 'asc' },
      select: { studentId: true, name: true, phone: true },
    });
    for (const r of rows) if (!out.has(r.studentId)) out.set(r.studentId, { name: r.name, phone: r.phone });
    return out;
  }

  // ---- imagens ----

  /** Foto -> JPEG quadrado ~160 px, UMA vez por arquivo (cache por nome na requisição), no máximo 8 por vez. Foto externa/ausente/corrompida = null. */
  private async loadPhotos(refs: (string | null)[], uploadsDir: string): Promise<Map<string, Buffer | null>> {
    const names = [...new Set(refs.map((r) => uploadFilenameOf(r)).filter((n): n is string => n !== null))];
    const sharp = loadSharp();
    const cache = new Map<string, Buffer | null>();
    if (!sharp) return cache; // sem sharp nenhuma foto entra (o WebP não é lido pelo pdfkit): todos viram iniciais
    await mapLimit(names, PHOTO_CONCURRENCY, async (name) => {
      cache.set(
        name,
        await readUploadImage(name, uploadsDir, (data) =>
          sharp(data, { failOn: 'error', limitInputPixels: 40_000_000 })
            .rotate()
            .resize(PHOTO_PX, PHOTO_PX, { fit: 'cover', position: 'centre' })
            .flatten({ background: '#FFFFFF' })
            .jpeg({ quality: 80, mozjpeg: false })
            .toBuffer(),
        ),
      );
    });
    return cache;
  }

  /** Logo do grupo: só upload local (`logoRefOf`); PNG reduzido (mantém transparência). Outra URL/erro = null (o PDF usa o nome do grupo). */
  private async loadLogo(logo: string | null | undefined, uploadsDir: string): Promise<Buffer | null> {
    const ref = logoRefOf(logo);
    const sharp = loadSharp();
    if (!ref || !sharp) return null;
    const name = uploadFilenameOf(ref);
    if (!name) return null;
    return readUploadImage(name, uploadsDir, (data) =>
      sharp(data, { failOn: 'error', limitInputPixels: 40_000_000 })
        .rotate()
        .resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer(),
    ).catch((error: unknown) => {
      logger.warn(`Logo do grupo ignorado na relação: ${(error as Error).message}`);
      return null;
    });
  }
}
