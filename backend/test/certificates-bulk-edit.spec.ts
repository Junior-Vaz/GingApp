import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { CAN_ACCESS_KEY } from '../src/shared/decorators/can-access.decorator';
import { UserThrottlerGuard } from '../src/shared/guards/user-throttler.guard';
import { AUDIT_ACTION_CODES, AuditAction } from '../src/shared/audit/audit-actions';
import { CertificatesController } from '../src/interface/http/certificates/certificates.controller';
import { EditSkipReason } from '../src/interface/http/certificates/certificate-preparation.service';
import {
  BulkDeleteCertificatesDto,
  BulkUpdateCertificatesDto,
  RegenerateCertificatesDto,
} from '../src/interface/http/certificates/dto/bulk-certificate-edit.dto';
import { UpdateCertificateDto } from '../src/interface/http/certificates/dto/update-certificate.dto';
import { CreateCertificateDto } from '../src/interface/http/certificates/dto/create-certificate.dto';
import { BulkCreateCertificatesDto } from '../src/interface/http/certificates/dto/bulk-create-certificates.dto';
import { ListCertificatesQueryDto } from '../src/interface/http/certificates/dto/list-certificates-query.dto';
import { ReleaseCertificatesDto } from '../src/interface/http/certificates/dto/release-certificates.dto';
import { CertificateErrorCode, batchConflictOf } from '../src/interface/http/certificates/certificate-errors';
import { Prisma } from '@prisma/client';

/**
 * Editar / regenerar / excluir RASCUNHOS em lote — regras PURAS (sem banco): DTOs estritos, vocabulário de `skipped`, auditoria,
 * ordem das rotas (antes de `:id`), permissões e limite de uso. docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md. O comportamento HTTP com
 * banco real está em certificates-bulk-edit.e2e-spec.ts.
 */

/** Mensagens de erro de validação do corpo, com o ValidationPipe global do app (whitelist + forbidNonWhitelisted). */
async function errorsOf<T extends object>(cls: new () => T, body: unknown): Promise<string[]> {
  const instance = plainToInstance(cls, body);
  const errors = await validate(instance, { whitelist: true, forbidNonWhitelisted: true });
  const flat = (list: typeof errors, prefix = ''): string[] =>
    list.flatMap((e) => [
      ...Object.keys(e.constraints ?? {}).map((c) => `${prefix}${e.property}:${c}`),
      ...flat(e.children ?? [], `${prefix}${e.property}.`),
    ]);
  return flat(errors);
}

describe('DTOs do lote de edição (estritos)', () => {
  it('bulk-delete: ids 1..N inteiros >= 1; vazio, zero, negativo, decimal, texto e chave extra = erro', async () => {
    assert.deepEqual(await errorsOf(BulkDeleteCertificatesDto, { ids: [1, 2, 3] }), []);
    for (const ids of [[], [0], [-1], [1.5], ['1'], 'x', undefined, null]) {
      assert.ok((await errorsOf(BulkDeleteCertificatesDto, { ids })).length > 0, JSON.stringify(ids));
    }
    assert.ok((await errorsOf(BulkDeleteCertificatesDto, { ids: [1], status: 'DRAFT' })).some((e) => e.startsWith('status:')), 'chave extra');
    assert.ok((await errorsOf(BulkDeleteCertificatesDto, { ids: Array.from({ length: 2001 }, (_, i) => i + 1) })).length > 0, 'teto absoluto');
    // 301..2000 passam no DTO: quem responde 409 BULK_LIMIT é o service (código estável para o painel).
    assert.deepEqual(await errorsOf(BulkDeleteCertificatesDto, { ids: Array.from({ length: 301 }, (_, i) => i + 1) }), []);
  });

  it('bulk-update: aceita cada chave de `changes` (inclusive null em evento e corda) e recusa as demais', async () => {
    const ok = [
      { title: 'Novo título' },
      { issuedAt: '2026-12-05' },
      { issuedAt: '2026-12-05T10:00:00.000Z' },
      { eventId: 3 },
      { eventId: null },
      { toLevelId: 7 },
      { toLevelId: null },
      { templateId: 9 },
      { title: 'Todos', issuedAt: '2026-12-05', eventId: null, toLevelId: null, templateId: 1 },
    ];
    for (const changes of ok) assert.deepEqual(await errorsOf(BulkUpdateCertificatesDto, { ids: [1], changes }), [], JSON.stringify(changes));

    const bad: Array<[string, unknown]> = [
      ['título curto', { title: 'a' }],
      ['título só com espaços', { title: '   ' }],
      ['título longo (121)', { title: 'x'.repeat(121) }],
      ['título não texto', { title: 5 }],
      ['título null', { title: null }],
      ['data inválida', { issuedAt: 'ontem' }],
      ['data null', { issuedAt: null }],
      ['evento 0', { eventId: 0 }],
      ['evento texto', { eventId: 'x' }],
      ['corda 0', { toLevelId: 0 }],
      ['corda decimal', { toLevelId: 1.5 }],
      ['modelo null (modelo não se limpa)', { templateId: null }],
      ['modelo 0', { templateId: 0 }],
      ['chave desconhecida', { title: 'Certo', studentId: 5 }],
      ['status não é editável aqui', { status: 'RELEASED' }],
      ['fileUrl não é editável aqui', { fileUrl: 'https://x.test' }],
    ];
    for (const [label, changes] of bad) assert.ok((await errorsOf(BulkUpdateCertificatesDto, { ids: [1], changes })).length > 0, label);
  });

  it('bulk-update: `changes` é obrigatório e precisa ser objeto (o service recusa `{}` com 400)', async () => {
    for (const changes of [undefined, null, 'x', 5, []]) {
      assert.ok((await errorsOf(BulkUpdateCertificatesDto, { ids: [1], changes })).length > 0, JSON.stringify(changes));
    }
    // `{}` passa no DTO; o service responde 400 "Informe ao menos uma alteração" (provado no e2e).
    assert.deepEqual(await errorsOf(BulkUpdateCertificatesDto, { ids: [1], changes: {} }), []);
    assert.ok((await errorsOf(BulkUpdateCertificatesDto, { changes: { title: 'Ok' } })).length > 0, 'sem ids');
    assert.ok((await errorsOf(BulkUpdateCertificatesDto, { ids: [1], changes: { title: 'Ok' }, extra: 1 })).length > 0, 'chave extra no topo');
  });

  it('bulk-update: o título é aparado (trim) antes de validar', () => {
    const dto = plainToInstance(BulkUpdateCertificatesDto, { ids: [1], changes: { title: '  Batizado 2026  ' } });
    assert.equal(dto.changes.title, 'Batizado 2026');
  });

  it('regenerate: modelo opcional (inteiro >= 1) e recalculateLevels booleano de verdade', async () => {
    assert.deepEqual(await errorsOf(RegenerateCertificatesDto, { ids: [1] }), []);
    assert.deepEqual(await errorsOf(RegenerateCertificatesDto, { ids: [1], templateId: 4, recalculateLevels: false }), []);
    for (const body of [{ templateId: 0 }, { templateId: null }, { templateId: 'a' }, { recalculateLevels: 'sim' }, { recalculateLevels: 1 }, { recalculateLevels: null }, { x: 1 }]) {
      assert.ok((await errorsOf(RegenerateCertificatesDto, { ids: [1], ...body })).length > 0, JSON.stringify(body));
    }
  });

  it('PATCH de um certificado: `templateId` é inteiro >= 1 (null/0 = erro); as demais chaves seguem como antes', async () => {
    assert.deepEqual(await errorsOf(UpdateCertificateDto, { templateId: 3 }), []);
    assert.deepEqual(await errorsOf(UpdateCertificateDto, { toLevelId: null, eventId: null }), []);
    for (const templateId of [0, null, 'x', 1.5]) assert.ok((await errorsOf(UpdateCertificateDto, { templateId })).length > 0, String(templateId));
  });
});

/** Datas que o `@IsDateString` aceitava e o `Date` do JS não lê (500) ou move em silêncio (02-30 vira 02 de março). */
const BAD_DATES = ['2026-W01-1', '2026-123', '20261231', '2026-02-30', '2026-13-01', '2026-12-05T25:61:00Z', '2026-12-05 10:00:00', 'ontem', '2026-1-5'];
const GOOD_DATES = ['2026-12-05', '2026-12-05T10:00:00Z', '2026-12-05T10:00:00.000Z', '2026-12-05T10:00:00-03:00', '2028-02-29'];

describe('datas estritas (issuedAt/from/to) em TODOS os DTOs de certificado', () => {
  const targets: Array<[string, (date: unknown) => Promise<string[]>]> = [
    ['bulk-update.changes.issuedAt', (d) => errorsOf(BulkUpdateCertificatesDto, { ids: [1], changes: { issuedAt: d } })],
    ['PATCH issuedAt', (d) => errorsOf(UpdateCertificateDto, { issuedAt: d })],
    ['POST /certificates issuedAt', (d) => errorsOf(CreateCertificateDto, { studentId: 1, title: 'Titulo', issuedAt: d })],
    ['POST /certificates/bulk issuedAt', (d) => errorsOf(BulkCreateCertificatesDto, { title: 'Titulo', issuedAt: d, items: [{ studentId: 1 }] })],
    ['GET /certificates from', (d) => errorsOf(ListCertificatesQueryDto, { from: d })],
    ['GET /certificates to', (d) => errorsOf(ListCertificatesQueryDto, { to: d })],
  ];
  for (const [label, run] of targets) {
    it(`${label}: recusa as formas que viravam Invalid Date/data movida e aceita as válidas`, async () => {
      for (const bad of BAD_DATES) assert.ok((await run(bad)).length > 0, `${label} deveria recusar ${JSON.stringify(bad)}`);
      for (const good of GOOD_DATES) assert.deepEqual(await run(good), [], `${label} deveria aceitar ${good}`);
    });
  }
});

describe('inteiros gigantes (INT4) em ids e chaves = erro de validação, nunca 500 no banco', () => {
  const BIG = [2_147_483_648, 1e308, 99_999_999_999];
  it('ids dos 3 lotes, do release e as chaves de changes/regenerate/PATCH/create/bulk', async () => {
    const refused = async (label: string, run: Promise<string[]>) => assert.ok((await run).length > 0, label);
    for (const big of BIG) {
      await refused(`bulk-delete ${big}`, errorsOf(BulkDeleteCertificatesDto, { ids: [big] }));
      await refused(`bulk-update ids ${big}`, errorsOf(BulkUpdateCertificatesDto, { ids: [big], changes: { title: 'Ok' } }));
      await refused(`regenerate ids ${big}`, errorsOf(RegenerateCertificatesDto, { ids: [big] }));
      await refused(`release ids ${big}`, errorsOf(ReleaseCertificatesDto, { ids: [big] }));
      await refused(`release eventId ${big}`, errorsOf(ReleaseCertificatesDto, { eventId: big }));
      for (const key of ['eventId', 'toLevelId', 'templateId']) {
        await refused(`changes.${key} ${big}`, errorsOf(BulkUpdateCertificatesDto, { ids: [1], changes: { [key]: big } }));
        await refused(`PATCH ${key} ${big}`, errorsOf(UpdateCertificateDto, { [key]: big }));
      }
      await refused(`regenerate templateId ${big}`, errorsOf(RegenerateCertificatesDto, { ids: [1], templateId: big }));
      await refused(`create studentId ${big}`, errorsOf(CreateCertificateDto, { studentId: big, title: 'Titulo' }));
      await refused(`create templateId ${big}`, errorsOf(CreateCertificateDto, { studentId: 1, title: 'Titulo', templateId: big }));
      await refused(`bulk studentId ${big}`, errorsOf(BulkCreateCertificatesDto, { title: 'Titulo', items: [{ studentId: big }] }));
      await refused(`bulk eventId ${big}`, errorsOf(BulkCreateCertificatesDto, { title: 'Titulo', eventId: big, items: [{ studentId: 1 }] }));
    }
    // O teto exato (INT4_MAX) ainda passa na validação.
    assert.deepEqual(await errorsOf(BulkDeleteCertificatesDto, { ids: [2_147_483_647] }), []);
    assert.deepEqual(await errorsOf(BulkUpdateCertificatesDto, { ids: [1], changes: { eventId: 2_147_483_647 } }), []);
  });
});

describe('deadlock/conflito vira 409 BULK_CONFLICT (nunca 500)', () => {
  const body = (e: { getResponse(): unknown }) => e.getResponse() as { code: string; statusCode: number; message: string };
  it('reconhece P2034, 40P01, 40001 e a mensagem do Postgres; ignora qualquer outro erro', () => {
    const p2034 = new Prisma.PrismaClientKnownRequestError('Transaction failed due to a write conflict or a deadlock. Please retry your transaction', { code: 'P2034', clientVersion: 'x' });
    for (const error of [p2034, new Error('ERROR: deadlock detected'), new Error('code: 40P01'), new Error('could not serialize access due to concurrent update'), new Error('SQLSTATE 40001')]) {
      const mapped = batchConflictOf(error);
      assert.ok(mapped, String(error));
      assert.equal(mapped.getStatus(), 409);
      assert.equal(body(mapped).code, CertificateErrorCode.BULK_CONFLICT);
      assert.equal(body(mapped).message, 'Outro lote mexeu nos mesmos certificados ao mesmo tempo. Tente de novo.');
    }
    const other = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'x' });
    for (const error of [other, new Error('connection refused'), 'texto', null, undefined]) assert.equal(batchConflictOf(error), null);
  });
});

describe('vocabulário de skipped e auditoria', () => {
  it('os 5 motivos do contrato, exatamente (o painel traduz estes códigos)', () => {
    assert.deepEqual(Object.keys(EditSkipReason).sort(), ['DUPLICATE_EVENT', 'LEVEL_INVALID', 'NOT_FOUND', 'RELEASED', 'TEMPLATE_INVALID']);
    for (const [key, value] of Object.entries(EditSkipReason)) assert.equal(key, value);
  });

  it('as 3 ações de auditoria existem no catálogo central, sem repetição', () => {
    for (const code of ['CERTIFICATE_BULK_UPDATE', 'CERTIFICATE_BULK_DELETE', 'CERTIFICATE_REGENERATE']) {
      assert.ok(AUDIT_ACTION_CODES.includes(code), code);
      assert.equal(AuditAction[code as keyof typeof AuditAction], code);
    }
    assert.equal(new Set(AUDIT_ACTION_CODES).size, AUDIT_ACTION_CODES.length);
  });
});

describe('controller: rotas, ordem, permissões e limite de uso', () => {
  const proto = CertificatesController.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const routeOf = (name: string) => ({
    path: Reflect.getMetadata('path', proto[name]) as string,
    method: Reflect.getMetadata('method', proto[name]) as number, // 0 GET, 1 POST, 2 PUT, 3 DELETE, 4 PATCH
  });
  const handlers = Object.getOwnPropertyNames(CertificatesController.prototype).filter((n) => n !== 'constructor');

  it('as 3 rotas novas são POST e vêm ANTES de qualquer rota com `:id` (senão cairiam em `:id` e o ParseIntPipe responderia 400)', () => {
    const expected: Record<string, string> = { bulkDelete: 'bulk-delete', bulkUpdate: 'bulk-update', regenerate: 'regenerate' };
    const firstParamRoute = handlers.findIndex((n) => String(routeOf(n).path).startsWith(':'));
    assert.ok(firstParamRoute > 0);
    for (const [handler, path] of Object.entries(expected)) {
      assert.deepEqual(routeOf(handler), { path, method: 1 }, handler);
      assert.ok(handlers.indexOf(handler) < firstParamRoute, `${handler} antes de ':id'`);
    }
  });

  it('permissões: editar e regenerar = certificates:edit; excluir em lote = certificates:delete (igual à exclusão de um por vez)', () => {
    const access = (name: string) => Reflect.getMetadata(CAN_ACCESS_KEY, proto[name]);
    assert.deepEqual(access('bulkUpdate'), { resource: 'certificates', action: 'edit' });
    assert.deepEqual(access('regenerate'), { resource: 'certificates', action: 'edit' });
    assert.deepEqual(access('bulkDelete'), { resource: 'certificates', action: 'delete' });
    assert.deepEqual(access('remove'), { resource: 'certificates', action: 'delete' });
  });

  describe('limite de uso (20/min por usuário e 200/min por IP)', () => {
    const NAMES = ['CERT_BULK_EDIT_THROTTLE_LIMIT', 'CERT_BULK_EDIT_IP_THROTTLE_LIMIT'];
    const backup = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
    afterEach(() => {
      for (const n of NAMES) {
        if (backup[n] === undefined) delete process.env[n];
        else process.env[n] = backup[n];
      }
    });
    const ctx = (user?: unknown) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) });

    for (const handler of ['bulkDelete', 'bulkUpdate', 'regenerate']) {
      it(`${handler}: UserThrottlerGuard + @Throttle de 60 s; limite lido a cada pedido (padrões 20 e 200; lixo = padrão)`, () => {
        const guards = Reflect.getMetadata('__guards__', proto[handler]) as unknown[];
        assert.ok(guards.includes(UserThrottlerGuard));
        assert.equal(Reflect.getMetadata('THROTTLER:TTLdefault', proto[handler]), 60_000);
        const limit = Reflect.getMetadata('THROTTLER:LIMITdefault', proto[handler]) as (c: unknown) => number;
        for (const n of NAMES) delete process.env[n];
        assert.equal(limit(ctx({ id: 1 })), 20, 'por usuário');
        assert.equal(limit(ctx(undefined)), 200, 'por IP (antes do login)');
        process.env.CERT_BULK_EDIT_THROTTLE_LIMIT = '3';
        process.env.CERT_BULK_EDIT_IP_THROTTLE_LIMIT = '7';
        assert.equal(limit(ctx({ id: 1 })), 3);
        assert.equal(limit(ctx(undefined)), 7);
        process.env.CERT_BULK_EDIT_THROTTLE_LIMIT = 'lixo';
        process.env.CERT_BULK_EDIT_IP_THROTTLE_LIMIT = '0';
        assert.equal(limit(ctx({ id: 1 })), 20);
        assert.equal(limit(ctx(undefined)), 200);
      });
    }
  });
});
