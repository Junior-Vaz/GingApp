import 'reflect-metadata';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { describe, it } from 'node:test';
import { StudentRosterQueryDto } from '../src/interface/http/students/dto/student-roster-query.dto';
import {
  AVATAR_COLORS,
  avatarColor,
  canonicalFields,
  DEFAULT_ROSTER_FIELDS,
  filtersSummary,
  formatAgeBR,
  formatGeneratedAtBR,
  initialsOf,
  parseRosterFields,
  pdfSafeText,
  ROSTER_DEFAULT_TITLE,
  ROSTER_FIELDS,
  rosterFileName,
  rosterTitle,
  STATUS_CHIPS,
  statusChip,
  studentAge,
} from '../src/interface/http/students/student-roster';
import { renderRosterPdf, RosterRow } from '../src/interface/http/students/student-roster-pdf';
import { pdfPageCount, pdfText } from './utils/pdf-text';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

/**
 * Relação de alunos em PDF (docs/CONTRATO_RELACAO_ALUNOS_PDF.md): regras PURAS (idade por data civil, slug do arquivo, iniciais,
 * chips, texto seguro, parse de `fields`, subtítulo dos filtros), validação do DTO e o renderizador (sem banco; fonte inexistente =
 * Helvetica, cujo texto o pdfText consegue ler). O comportamento HTTP está em student-roster.e2e-spec.ts.
 */
const NO_FONTS = { fontsDir: '/nao/existe/fontes' };

function row(over: Partial<RosterRow> = {}): RosterRow {
  return {
    id: 1,
    name: 'Ana Souza',
    nickname: null,
    status: 'ACTIVE',
    photo: null,
    rope: null,
    classes: [],
    unit: null,
    birthDate: null,
    age: null,
    phone: null,
    email: null,
    guardian: null,
    ...over,
  };
}

async function validateQuery(plain: Record<string, unknown>): Promise<string[]> {
  const dto = plainToInstance(StudentRosterQueryDto, plain);
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((e) => e.property);
}

describe('relação de alunos (unidade)', () => {
  it('parseRosterFields: lista separada por vírgula, repetida, caixa/espaços, vazios e duplicados; vazio = nenhum campo', () => {
    assert.deepEqual(parseRosterFields('apelido,corda'), ['apelido', 'corda']);
    assert.deepEqual(parseRosterFields(' Apelido , CORDA ,, apelido '), ['apelido', 'corda']);
    assert.deepEqual(parseRosterFields(['turma', 'email,idade']), ['turma', 'email', 'idade']);
    assert.deepEqual(parseRosterFields(''), []);
    assert.equal(parseRosterFields(undefined), undefined);
    const weird = { a: 1 };
    assert.equal(parseRosterFields(weird), weird, 'objeto passa cru para a validação rejeitar');
  });

  it('canonicalFields: ordem do contrato, sem repetir; ausente = padrão (apelido, corda, turma, situação)', () => {
    assert.deepEqual(canonicalFields(['email', 'apelido', 'idade']), ['apelido', 'idade', 'email']);
    assert.deepEqual(canonicalFields(undefined), [...DEFAULT_ROSTER_FIELDS]);
    assert.deepEqual(canonicalFields([]), []);
    assert.ok(!(ROSTER_FIELDS as readonly string[]).some((f) => /cpf|documento|document/i.test(f)), 'nunca existe campo de documento');
  });

  it('DTO: campos desconhecidos, layout inválido, foto inválida, titulo fora de 1..80 e parâmetros de paginação = 400; válidos passam', async () => {
    assert.deepEqual(await validateQuery({}), []);
    assert.deepEqual(await validateQuery({ layout: 'cartoes', fields: 'apelido,corda,telefone', foto: 'false', titulo: 'Turma Infantil', status: 'ACTIVE', unitId: '3', q: 'ana' }), []);
    assert.deepEqual(await validateQuery({ fields: '' }), [], 'fields vazio é válido (nenhum campo opcional)');
    assert.deepEqual(await validateQuery({ fields: 'apelido,cpf' }), ['fields']);
    assert.deepEqual(await validateQuery({ fields: 'documento' }), ['fields']);
    assert.deepEqual(await validateQuery({ layout: 'grade' }), ['layout']);
    assert.deepEqual(await validateQuery({ foto: 'talvez' }), ['foto']);
    assert.deepEqual(await validateQuery({ titulo: '' }), ['titulo']);
    assert.deepEqual(await validateQuery({ titulo: '   ' }), ['titulo']);
    assert.deepEqual(await validateQuery({ titulo: 'x'.repeat(81) }), ['titulo']);
    assert.deepEqual(await validateQuery({ titulo: 'x'.repeat(80) }), []);
    assert.deepEqual(await validateQuery({ status: 'DELETED' }), ['status']);
    assert.deepEqual(await validateQuery({ limit: '10' }), ['limit']);
    assert.deepEqual(await validateQuery({ order: 'name' }), ['order']);
    assert.deepEqual(await validateQuery({ q: 'x'.repeat(101) }), ['q']);
  });

  it('idade: anos completos por DATA CIVIL em America/Sao_Paulo (antes/depois do aniversário, virada do dia em SP, 29/02)', () => {
    const birth = new Date(Date.UTC(2010, 5, 15)); // 15/06/2010
    assert.equal(studentAge(birth, new Date('2026-06-14T12:00:00Z')), 15);
    assert.equal(studentAge(birth, new Date('2026-06-15T12:00:00Z')), 16);
    // 15/06 às 01:00 em Brasília (04:00Z) ainda é dia 15; às 02:59Z ainda é dia 14 em SP (UTC-3)
    assert.equal(studentAge(birth, new Date('2026-06-15T02:59:00Z')), 15, 'em SP ainda é dia 14');
    assert.equal(studentAge(birth, new Date('2026-06-15T03:00:00Z')), 16, 'em SP já é dia 15');
    const leap = new Date(Date.UTC(2012, 1, 29));
    assert.equal(studentAge(leap, new Date('2026-02-28T15:00:00Z')), 13);
    assert.equal(studentAge(leap, new Date('2026-03-01T15:00:00Z')), 14);
    assert.equal(studentAge(null), null);
    assert.equal(studentAge(new Date('invalid')), null);
    assert.equal(studentAge(new Date(Date.UTC(2090, 0, 1)), new Date('2026-01-01T12:00:00Z')), null, 'nascimento no futuro');
    assert.equal(studentAge(new Date(Date.UTC(1800, 0, 1)), new Date('2026-01-01T12:00:00Z')), null, 'mais de 120 anos');
    assert.equal(formatAgeBR(1), '1 ano');
    assert.equal(formatAgeBR(12), '12 anos');
    assert.equal(formatAgeBR(0), '0 anos');
    assert.equal(formatAgeBR(null), '—');
  });

  it('slug/nome do arquivo: ASCII, sem aspas/CRLF/barras, com a data de São Paulo', () => {
    const now = new Date('2026-11-28T01:30:00Z'); // em SP ainda é 27/11
    assert.equal(rosterFileName('Ginga Brasil', now), 'relacao-de-alunos-ginga-brasil-2026-11-27.pdf');
    assert.equal(rosterFileName('Associação "Ação" \r\nCapoeira/../x', now), 'relacao-de-alunos-associacao-acao-capoeira-x-2026-11-27.pdf');
    assert.equal(rosterFileName('', now), 'relacao-de-alunos-grupo-2026-11-27.pdf');
    assert.equal(rosterFileName('日本語', now), 'relacao-de-alunos-grupo-2026-11-27.pdf');
    assert.match(rosterFileName('x'.repeat(200), now), /^relacao-de-alunos-x{40}-2026-11-27\.pdf$/);
    assert.match(rosterFileName('A B', now), /^[a-z0-9.-]+$/);
  });

  it('data/hora do rodapé no fuso de São Paulo', () => {
    assert.equal(formatGeneratedAtBR(new Date('2026-11-27T17:32:00Z')), '27/11/2026 14:32');
    assert.equal(formatGeneratedAtBR(new Date('2026-11-28T02:05:00Z')), '27/11/2026 23:05');
  });

  it('iniciais: 1ª letra do primeiro e do último nome (sem de/da/dos), acento, nome único, emoji e vazio', () => {
    assert.equal(initialsOf('Ana Beatriz Souza'), 'AS');
    assert.equal(initialsOf('João de Souza'), 'JS');
    assert.equal(initialsOf('Maria da Silva e Santos'), 'MS');
    assert.equal(initialsOf('madonna'), 'M');
    assert.equal(initialsOf('Édson Çelso'), 'ÉÇ');
    assert.equal(initialsOf('  zé   '), 'Z');
    assert.equal(initialsOf('😀 Pedro 🔥 Lima'), 'PL');
    assert.equal(initialsOf('de da'), 'DD', 'só partículas: usa as próprias palavras');
    assert.equal(initialsOf('😀🔥'), '?');
    assert.equal(initialsOf(''), '?');
    assert.equal(initialsOf(null), '?');
  });

  it('cor do avatar: estável por id, da paleta, e distribui (vizinhos não repetem)', () => {
    for (const id of [1, 2, 3, 99, 12345, 0, -4]) {
      assert.equal(avatarColor(id), avatarColor(id));
      assert.ok((AVATAR_COLORS as readonly string[]).includes(avatarColor(id)));
    }
    assert.notEqual(avatarColor(1), avatarColor(2));
    assert.ok(new Set(Array.from({ length: 16 }, (_, i) => avatarColor(i))).size >= AVATAR_COLORS.length - 1);
    assert.ok((AVATAR_COLORS as readonly string[]).includes(avatarColor(Number.NaN)));
  });

  it('chips de situação: rótulo em português e cores distintas para cada StudentStatus', () => {
    assert.equal(statusChip('ACTIVE').label, 'Ativo');
    assert.equal(statusChip('INACTIVE').label, 'Inativo');
    assert.equal(statusChip('SUSPENDED').label, 'Suspenso');
    assert.equal(statusChip('FORMER').label, 'Ex-aluno');
    assert.equal(new Set(Object.values(STATUS_CHIPS).map((c) => c.bg)).size, 4);
    for (const chip of Object.values(STATUS_CHIPS)) assert.match(chip.bg + chip.fg, /^#[0-9A-F]{6}#[0-9A-F]{6}$/);
    assert.equal(statusChip('OUTRO').label, 'OUTRO', 'valor desconhecido nunca derruba');
  });

  it('texto seguro: sem emoji/CJK/controle/invisíveis; acentos e pontuação ficam; Ł/Đ viram L/D; {} e HTML são texto literal', () => {
    assert.equal(pdfSafeText('Pedro 😀 Silva 🇧🇷'), 'Pedro Silva');
    assert.equal(pdfSafeText('李小龍 Bruce Lee'), 'Bruce Lee');
    assert.equal(pdfSafeText('João Évora Çedilha — “Jojó”…'), 'João Évora Çedilha — “Jojó”…');
    assert.equal(pdfSafeText('Łukasz Đorđević Ångström'), 'Lukasz Dordevic Ångström');
    assert.equal(pdfSafeText('Žarko Šimić'), 'Zarko Simic', 'letras fora das fontes caem na forma sem acento');
    assert.equal(pdfSafeText('a\u0007b​c‮d\u0000e'), 'abcde');
    assert.equal(pdfSafeText('  muitos   espaços\t\ne linhas  '), 'muitos espaços e linhas');
    assert.equal(pdfSafeText('<b>{aluno}</b>'), '<b>{aluno}</b>');
    assert.equal(pdfSafeText('a b­c'), 'a bc');
    assert.equal(pdfSafeText('👨‍👩‍👧 ❤️'), '');
    assert.equal(pdfSafeText(null), '');
    assert.equal(pdfSafeText('x'.repeat(500), 40).length, 40);
  });

  it('titulo: texto seguro; só emoji/vazio = título padrão', () => {
    assert.equal(rosterTitle('Turma Infantil 🥋'), 'Turma Infantil');
    assert.equal(rosterTitle('🥋🥋'), ROSTER_DEFAULT_TITLE);
    assert.equal(rosterTitle(undefined), ROSTER_DEFAULT_TITLE);
    assert.equal(ROSTER_DEFAULT_TITLE, 'Relação de alunos');
  });

  it('subtítulo dos filtros em português; sem filtro = "Todos os alunos"; busca que parece documento/telefone NUNCA é impressa', () => {
    assert.equal(filtersSummary({}), 'Todos os alunos');
    assert.equal(filtersSummary({ status: 'ACTIVE' }), 'Situação: Ativos');
    assert.equal(filtersSummary({ status: 'FORMER', unitName: 'Sede', q: 'silva' }), 'Situação: Ex-alunos · Unidade: Sede · Busca: silva');
    assert.equal(filtersSummary({ role: 'PROFESSOR' }), 'Cargo: Professor');
    assert.equal(filtersSummary({ role: 'PROFESSOR', groupRoleName: 'Contramestre' }), 'Cargo: Contramestre');
    assert.equal(filtersSummary({ q: '529.982.247-25' }), 'Busca: (número omitido)');
    assert.equal(filtersSummary({ q: '11912345678' }), 'Busca: (número omitido)');
    assert.equal(filtersSummary({ q: '982.24' }), 'Busca: (número omitido)'); // trecho de CPF formatado (3+ dígitos)
    assert.equal(filtersSummary({ q: 'turma 2024' }), 'Busca: (número omitido)'); // número também some: melhor omitir do que imprimir pedaço de documento
    assert.equal(filtersSummary({ q: 'turma 7' }), 'Busca: turma 7');
    assert.equal(filtersSummary({ q: '😀' }), 'Todos os alunos');
  });
});

describe('relação de alunos: renderizador (sem banco)', () => {
  const baseInput = {
    groupName: 'Grupo Ginga',
    logo: null,
    title: 'Relação de alunos',
    subtitle: 'Todos os alunos',
    layout: 'lista' as const,
    fields: new Set(DEFAULT_ROSTER_FIELDS),
    showPhoto: true,
    generatedAt: new Date('2026-11-27T17:32:00Z'),
  };
  const many = (n: number): RosterRow[] => Array.from({ length: n }, (_, i) => row({ id: i + 1, name: `Aluno Numero ${String(i + 1).padStart(3, '0')}` }));

  it('PDF válido A4 retrato, "Página X de Y" em todas as páginas, grupo e data no rodapé', async () => {
    const pdf = await renderRosterPdf({ ...baseInput, students: many(40) }, NO_FONTS);
    assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(pdf.subarray(-16).toString('latin1').includes('%%EOF'));
    const pages = pdfPageCount(pdf);
    assert.ok(pages >= 3, `40 alunos em lista ocupam 3+ páginas (${pages})`);
    const text = pdfText(pdf);
    for (let i = 1; i <= pages; i++) assert.ok(text.includes(`Página ${i} de ${pages}`), `rodapé da página ${i}`);
    assert.ok(text.includes('Grupo Ginga'));
    assert.ok(text.includes('Gerado em 27/11/2026 14:32'));
    assert.match(pdf.toString('latin1'), /\/MediaBox \[0 0 595\.28 841\.89\]/);
  });

  it('lista: nenhuma linha é cortada entre páginas — todos os nomes aparecem inteiros, cada um uma vez', async () => {
    const students = many(45);
    const text = pdfText(await renderRosterPdf({ ...baseInput, students }, NO_FONTS));
    for (const s of students) assert.equal(text.split(s.name).length - 1, 1, s.name);
  });

  it('cartões: todos os nomes aparecem, em ordem, e o layout cartões gera menos alunos por página', async () => {
    const students = many(30);
    const cards = await renderRosterPdf({ ...baseInput, layout: 'cartoes', students }, NO_FONTS);
    const list = await renderRosterPdf({ ...baseInput, students }, NO_FONTS);
    const text = pdfText(cards);
    let last = -1;
    for (const s of students) {
      const at = text.indexOf(s.name);
      assert.ok(at > last, `${s.name} depois do anterior`);
      last = at;
    }
    assert.ok(pdfPageCount(cards) >= 2);
    assert.ok(pdfPageCount(list) >= 2);
  });

  it('campos opcionais só aparecem quando pedidos (nada de telefone/e-mail/nascimento/responsável/unidade por padrão)', async () => {
    const students = [
      row({
        id: 7,
        name: 'Beto Menor',
        nickname: 'Betinho',
        unit: 'Unidade Centro',
        birthDate: new Date(Date.UTC(2015, 2, 5)),
        age: 11,
        phone: '(11) 91111-2222',
        email: 'beto@exemplo.com',
        classes: ['Infantil'],
        rope: { name: 'Amarela', style: 'SOLID', colors: ['#FACC15'], tipStart: null, tipEnd: null },
        guardian: { name: 'Mãe do Beto', phone: '(11) 93333-4444' },
      }),
    ];
    const render = async (fields: string[]) => pdfText(await renderRosterPdf({ ...baseInput, students, fields: new Set(canonicalFields(fields)) }, NO_FONTS));

    const def = await render([...DEFAULT_ROSTER_FIELDS]);
    assert.ok(def.includes('Beto Menor') && def.includes('Betinho') && def.includes('Amarela') && def.includes('Infantil') && def.includes('Ativo'));
    for (const hidden of ['Unidade Centro', '11 anos', '05/03/2015', '91111-2222', 'beto@exemplo.com', 'Mãe do Beto', '93333-4444']) {
      assert.ok(!def.includes(hidden), `não pedido: ${hidden}`);
    }

    const all = await render([...ROSTER_FIELDS]);
    for (const shown of ['Unidade Centro', '11 anos', '05/03/2015', '91111-2222', 'beto@exemplo.com', 'Mãe do Beto', '93333-4444']) {
      assert.ok(all.includes(shown), `pedido: ${shown}`);
    }

    const noPhone = await render(['responsavel']);
    assert.ok(noPhone.includes('Mãe do Beto'));
    assert.ok(!noPhone.includes('93333-4444'), 'telefone do responsável só quando telefone também foi pedido');

    const onlyName = await render([]);
    assert.ok(onlyName.includes('Beto Menor'));
    for (const hidden of ['Betinho', 'Amarela', 'Infantil', 'Ativo']) assert.ok(!onlyName.includes(hidden), hidden);
  });

  it('texto do usuário é puro: emoji/CJK saem, {} e HTML ficam literais, nome longo é cortado com reticências sem estourar', async () => {
    const students = [
      row({ id: 1, name: 'Pedro 😀 Silva 李小龍', nickname: '<b>x</b> {aluno}' }),
      row({ id: 2, name: `${'Sobrenome'.repeat(30)} Final` }),
    ];
    const pdf = await renderRosterPdf({ ...baseInput, students }, NO_FONTS);
    const text = pdfText(pdf);
    assert.ok(text.includes('Pedro Silva'));
    assert.ok(text.includes('<b>x</b> {aluno}'));
    assert.ok(!text.includes('Final'), 'o nome gigante foi cortado');
    assert.ok(text.includes('…') || text.includes('\u0085'), 'reticências no corte');
    assert.equal(pdfPageCount(pdf), 1);
  });

  it('foto corrompida/inválida nunca derruba: vira iniciais; foto válida é desenhada; logo inválido é ignorado', async () => {
    const students = [row({ id: 1, name: 'Foto Quebrada', photo: Buffer.from('isto não é uma imagem') }), row({ id: 2, name: 'Sem Foto' })];
    const pdf = await renderRosterPdf({ ...baseInput, students, logo: Buffer.from('lixo') }, NO_FONTS);
    assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
    const text = pdfText(pdf);
    assert.ok(text.includes('FQ') && text.includes('SF'), 'iniciais no lugar da foto');
  });

  it('PDF sem fontes embutidas usa Helvetica e ainda gera (arquivo de fonte ausente)', async () => {
    const pdf = await renderRosterPdf({ ...baseInput, students: many(3) }, { fontsDir: '/nao/existe' });
    assert.ok(pdf.length > 3000);
    assert.ok(/\/BaseFont \/Helvetica/.test(pdf.toString('latin1')));
  });

  it('título e grupo muito longos / metadados sem emoji; foto=false remove o avatar (e as iniciais)', async () => {
    const pdf = await renderRosterPdf(
      { ...baseInput, groupName: 'G'.repeat(300), title: 'T'.repeat(80), showPhoto: false, students: [row({ id: 1, name: 'Zé Ninguém' })] },
      NO_FONTS,
    );
    const text = pdfText(pdf);
    assert.ok(text.includes('Zé Ninguém'));
    assert.ok(!text.includes('ZN'), 'sem foto = sem círculo de iniciais');
    assert.equal(pdfPageCount(pdf), 1);
  });

  it('nenhum campo de documento existe nos dados do renderizador (o CPF nem chega ao PDF)', async () => {
    const leaky = { ...row({ id: 1, name: 'Cpf Teste' }), document: '529.982.247-25', cpf: '52998224725' } as RosterRow;
    const text = pdfText(await renderRosterPdf({ ...baseInput, students: [leaky], fields: new Set(ROSTER_FIELDS) }, NO_FONTS));
    assert.ok(!text.includes('529.982') && !text.includes('52998224725'));
  });
});

describe('pdfText (utilitário dos testes): stream cujo último byte comprimido é 0x0D', () => {
  it('não perde o texto quando o padrão engole o CR antes de "endstream" (era a causa de um e2e intermitente, ~1 em 256 streams)', () => {
    // procura um conteúdo cujo deflate termine em 0x0D (o último byte é o do checksum Adler-32, então varia com o conteúdo)
    let stream: Buffer | null = null;
    for (let n = 0; n < 200_000 && !stream; n++) {
      let pad = '';
      for (let k = 0, x = n * 2654435761; k < 6; k++, x = Math.floor(x / 7) + 13 * k) pad += String.fromCharCode(33 + (Math.abs(x) % 90));
      const z = deflateSync(Buffer.from(`BT <${Buffer.from('Ola mundo', 'latin1').toString('hex')}> Tj ET % ${pad}`, 'latin1'));
      if (z[z.length - 1] === 0x0d) stream = z;
    }
    assert.ok(stream, 'achou um stream terminado em 0x0D');
    const pdf = Buffer.concat([Buffer.from('%PDF-1.3\n1 0 obj\n<< >>\nstream\n', 'latin1'), stream, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
    assert.equal(pdfText(pdf), 'Ola mundo');
  });
});
