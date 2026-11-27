import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
  CERTIFICATE_VARIABLES,
  FONT_GROUPS,
  FONT_KEYS,
  FONT_VARIANTS,
  FontKey,
  validateCertificateLayout,
} from '../src/interface/http/certificates/certificate-layout';
import {
  CertificatePdfData,
  FONT_FILES,
  Variant,
  defaultFontsDir,
  renderCertificatePdf,
} from '../src/interface/http/certificates/certificate-pdf';
import { codeTail, slugify, zipEntryName, zipFileName } from '../src/interface/http/certificates/certificate-zip';
import { certificateSignedMaxBytes, certificateSignedQuotaBytes, signedFilePath, signedKindOf } from '../src/interface/http/certificates/certificate-signed-storage';
import { nextLevelFor } from '../src/interface/http/graduations/next-level';
import { pdfText } from './utils/pdf-text';

/**
 * Preparação de certificados em lote — regras PURAS (sem banco): próxima corda (secao 2), variáveis novas (secao 2), as 18 fontes
 * (secao 3), nomes das entradas do ZIP (secao 6) e chaves do armazenamento do assinado (secao 7).
 * docs/CONTRATO_CERTIFICADOS_PREPARACAO.md. O comportamento HTTP está em certificates-preparation*.e2e-spec.ts.
 */

const DOCS = path.resolve(__dirname, '..', '..', 'docs');
const read = (name: string) => readFileSync(path.join(DOCS, name), 'utf8');

// ---------------------------------------------------------------------------------------------------------------
// nextLevelFor
// ---------------------------------------------------------------------------------------------------------------

const lv = (id: number, order: number, graduationSystemId: number) => ({ id, order, graduationSystemId });

describe('nextLevelFor (próxima corda) — unitário', () => {
  const sys1 = [lv(1, 1, 10), lv(2, 2, 10), lv(3, 3, 10)];
  const sys2 = [lv(11, 1, 20), lv(12, 2, 20)];

  it('com graduação: o menor `order` maior que o atual, no MESMO sistema (ignora ordens fora de sequência)', () => {
    assert.equal(nextLevelFor(sys1[0], sys1)?.id, 2);
    assert.equal(nextLevelFor(sys1[1], sys1)?.id, 3);
    // buracos na numeração e lista desordenada
    assert.equal(nextLevelFor(lv(2, 5, 10), [lv(9, 30, 10), lv(2, 5, 10), lv(7, 12, 10), lv(1, 1, 10)])?.id, 7);
  });

  it('na última corda do sistema não há próxima (null)', () => {
    assert.equal(nextLevelFor(sys1[2], sys1), null);
  });

  it('NUNCA cruza de sistema: a próxima de um sistema não vem de outro, mesmo com `order` maior', () => {
    assert.equal(nextLevelFor(sys2[1], [...sys1, ...sys2]), null);
    assert.equal(nextLevelFor(sys1[2], [...sys1, ...sys2]), null);
    assert.equal(nextLevelFor(sys2[0], [...sys1, ...sys2])?.id, 12);
  });

  it('sem graduação e com UM único sistema: o nível de menor `order` (mesmo desordenado)', () => {
    assert.equal(nextLevelFor(null, [sys1[2], sys1[0], sys1[1]])?.id, 1);
    assert.equal(nextLevelFor(undefined, sys1)?.id, 1);
  });

  it('sem graduação e com 2+ sistemas (ou nenhum nível): null (a equipe escolhe)', () => {
    assert.equal(nextLevelFor(null, [...sys1, ...sys2]), null);
    assert.equal(nextLevelFor(null, []), null);
  });

  it('nível atual que não está na lista (sistema inativo/removido): null, sem lançar', () => {
    assert.equal(nextLevelFor(lv(99, 1, 77), sys1), null);
  });

  it('preserva campos extras do nível devolvido (genérico) e não altera a lista', () => {
    const levels = [{ ...lv(1, 1, 10), name: 'Verde' }, { ...lv(2, 2, 10), name: 'Amarela' }];
    const copy = JSON.parse(JSON.stringify(levels));
    assert.equal(nextLevelFor(levels[0], levels)?.name, 'Amarela');
    assert.deepEqual(levels, copy);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Variáveis
// ---------------------------------------------------------------------------------------------------------------

const BASE: CertificatePdfData = {
  organizationName: 'Grupo Ginga Brasil',
  studentName: 'Maria Souza',
  title: 'Batizado e troca de corda',
  issuedAt: new Date('2026-03-12T00:00:00.000Z'),
  verificationCode: 'codigo-de-teste-123',
  verificationUrl: 'https://app.e2e.test/verificar/codigo-de-teste-123',
};

function layoutWithText(text: string, fontKey: FontKey = 'helvetica', flags: { bold?: boolean; italic?: boolean } = {}) {
  return validateCertificateLayout({
    version: 1,
    page: { orientation: 'landscape', background: { color: '#ffffff' } },
    elements: [
      { id: 'codigo', type: 'text', x: 10, y: 80, w: 50, h: 8, text: 'Código: {codigo}', fontKey: 'helvetica', size: 10, color: '#000000', align: 'left', vAlign: 'top', bold: false, italic: false, uppercase: false, letterSpacing: 0, lineHeight: 1.2 },
      { id: 'qr', type: 'qr', x: 80, y: 70, size: 80, fg: '#111111' },
      { id: 'texto', type: 'text', x: 5, y: 5, w: 90, h: 10, text, fontKey, size: 14, color: '#000000', align: 'left', vAlign: 'top', bold: flags.bold ?? false, italic: flags.italic ?? false, uppercase: false, letterSpacing: 0, lineHeight: 1.2 },
    ],
  });
}

describe('Variáveis novas dos certificados (unitário)', () => {
  it('apelido, nomeCompleto, cordaAtual, proximaCorda, evento e dataEvento saem no PDF', async () => {
    const pdf = await renderCertificatePdf(
      {
        ...BASE,
        studentNickname: 'Mari',
        studentFullName: 'Maria da Silva Souza',
        currentRopeName: 'Corda Verde',
        nextRopeName: 'Corda Amarela',
        eventTitle: 'Batizado 2026',
        eventDate: new Date('2026-11-21T15:00:00.000Z'),
      },
      layoutWithText('A={apelido}|N={nomeCompleto}|C={cordaAtual}|P={proximaCorda}|E={evento}|D={dataEvento}'),
    );
    assert.ok(pdfText(pdf).includes('A=Mari|N=Maria da Silva Souza|C=Corda Verde|P=Corda Amarela|E=Batizado 2026|D=21/11/2026'), pdfText(pdf));
  });

  it('nomeCompleto cai no nome do aluno; apelido/cordas/evento ausentes ficam VAZIOS (sem "null" nem "undefined")', async () => {
    const pdf = await renderCertificatePdf(BASE, layoutWithText('N={nomeCompleto}|A={apelido}|C={cordaAtual}|P={proximaCorda}|E={evento}|D={dataEvento}|'));
    assert.ok(pdfText(pdf).includes('N=Maria Souza|A=|C=|P=|E=|D=|'), pdfText(pdf));
    assert.doesNotMatch(pdfText(pdf), /null|undefined/);
  });

  it('data do evento no dia de São Paulo (21h do dia 20 em UTC-3 ainda é o dia 20; 03h UTC do dia 21 é o dia 20)', async () => {
    const pdf = await renderCertificatePdf({ ...BASE, eventTitle: 'X', eventDate: new Date('2026-11-21T02:30:00.000Z') }, layoutWithText('D={dataEvento}'));
    assert.ok(pdfText(pdf).includes('D=20/11/2026'), pdfText(pdf));
  });

  it('variável desconhecida continua recusada e a mensagem lista as 14 variáveis', () => {
    assert.throws(
      () => layoutWithText('{inexistente}'),
      (err: unknown) => /variável desconhecida \{inexistente\}/.test((err as Error).message) && CERTIFICATE_VARIABLES.every((v) => (err as Error).message.includes(`{${v}}`)),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Fontes
// ---------------------------------------------------------------------------------------------------------------

/** Nome PostScript (parte da família) que o PDF embute para cada fonte (conferido no arquivo). */
const FAMILY_IN_PDF: Record<Exclude<FontKey, 'helvetica'>, string> = {
  playfair: 'PlayfairDisplay',
  cinzel: 'Cinzel',
  lora: 'Lora',
  montserrat: 'Montserrat',
  greatvibes: 'GreatVibes',
  cormorant: 'CormorantGaramond',
  ebgaramond: 'EBGaramond',
  baskerville: 'LibreBaskerville',
  merriweather: 'Merriweather',
  cinzeldecorative: 'CinzelDecorative',
  pinyon: 'PinyonScript',
  alexbrush: 'AlexBrush',
  dancing: 'DancingScript',
  parisienne: 'Parisienne',
  poppins: 'Poppins',
  oswald: 'Oswald',
  bebas: 'BebasNeue',
};

const baseFonts = (pdf: Buffer): string[] => [...pdf.toString('latin1').matchAll(/\/BaseFont \/([A-Za-z0-9+\-_]+)/g)].map((m) => m[1]);

describe('As 18 fontes dos certificados (unitário) — nenhuma cai na Helvetica', () => {
  const fontsDir = defaultFontsDir();

  it('são 18 (as 6 antigas + 12 novas), sem repetição, e cada uma tem grupo e variantes', () => {
    assert.equal(FONT_KEYS.length, 18);
    assert.equal(new Set(FONT_KEYS).size, 18);
    for (const key of FONT_KEYS) {
      assert.ok(FONT_VARIANTS[key], `FONT_VARIANTS.${key}`);
      assert.ok(FONT_GROUPS[key], `FONT_GROUPS.${key}`);
    }
    assert.deepEqual(Object.keys(FONT_FILES).sort(), FONT_KEYS.filter((k) => k !== 'helvetica').sort());
  });

  it('FONT_FILES casa com FONT_VARIANTS: cada variante declarada existe como arquivo e nenhuma sobra', () => {
    for (const key of FONT_KEYS.filter((k) => k !== 'helvetica') as Exclude<FontKey, 'helvetica'>[]) {
      const caps = FONT_VARIANTS[key];
      const expected: Variant[] = ['regular', ...(caps.bold ? (['bold'] as const) : []), ...(caps.italic ? (['italic'] as const) : []), ...(caps.bold && caps.italic ? (['boldItalic'] as const) : [])];
      assert.deepEqual(Object.keys(FONT_FILES[key]).sort(), [...expected].sort(), `${key}: variantes`);
    }
  });

  it('todo arquivo .woff referenciado existe, é WOFF de verdade e tem a licença OFL da família ao lado', () => {
    for (const [key, variants] of Object.entries(FONT_FILES)) {
      for (const [variant, file] of Object.entries(variants)) {
        const full = path.join(fontsDir, file as string);
        assert.ok(existsSync(full), `${key}/${variant}: ${file} ausente`);
        const head = readFileSync(full).subarray(0, 4).toString('latin1');
        assert.equal(head, 'wOFF', `${file} não é WOFF`);
        const family = (file as string).replace(/-latin-\d+-(normal|italic)\.woff$/, '');
        assert.ok(existsSync(path.join(fontsDir, `OFL-${family}.txt`)), `licença OFL-${family}.txt ausente`);
        assert.match(readFileSync(path.join(fontsDir, `OFL-${family}.txt`), 'utf8'), /SIL Open Font License/);
      }
    }
    // Nenhum .woff órfão (sem uso em FONT_FILES).
    const used = new Set(Object.values(FONT_FILES).flatMap((v) => Object.values(v)));
    const orphans = readdirSync(fontsDir).filter((f) => f.endsWith('.woff') && !used.has(f));
    assert.deepEqual(orphans, []);
  });

  it('TODAS as fontes carregam: o PDF embute a família (subconjunto) e NÃO cai na Helvetica', async () => {
    for (const key of FONT_KEYS.filter((k) => k !== 'helvetica') as Exclude<FontKey, 'helvetica'>[]) {
      const pdf = await renderCertificatePdf(BASE, layoutWithText('Ação coração Maria', key));
      const fonts = baseFonts(pdf);
      assert.ok(fonts.some((f) => new RegExp(`\\+${FAMILY_IN_PDF[key]}-Regular$`).test(f)), `${key}: família ${FAMILY_IN_PDF[key]} não embutida (fontes: ${fonts.join(', ')})`);
    }
  });

  it('negrito e itálico das fontes que os têm saem com a variante certa; o que a fonte não tem é ignorado (continua Regular)', async () => {
    for (const key of FONT_KEYS.filter((k) => k !== 'helvetica') as Exclude<FontKey, 'helvetica'>[]) {
      const caps = FONT_VARIANTS[key];
      const family = FAMILY_IN_PDF[key];
      const bold = baseFonts(await renderCertificatePdf(BASE, layoutWithText('Ação', key, { bold: true })));
      const italic = baseFonts(await renderCertificatePdf(BASE, layoutWithText('Ação', key, { italic: true })));
      const both = baseFonts(await renderCertificatePdf(BASE, layoutWithText('Ação', key, { bold: true, italic: true })));
      const has = (list: string[], suffix: string) => list.some((f) => new RegExp(`\\+${family}-${suffix}$`).test(f));
      assert.ok(caps.bold ? has(bold, 'Bold') : has(bold, 'Regular'), `${key}: negrito`);
      assert.ok(caps.italic ? has(italic, 'Italic') : has(italic, 'Regular'), `${key}: itálico`);
      if (caps.bold && caps.italic) assert.ok(has(both, 'BoldItalic'), `${key}: negrito+itálico`);
    }
  });

  it('tabela do contrato (preparação secao 3) = código: chaves, bold/itálico e grupo do seletor', () => {
    const doc = read('CONTRATO_CERTIFICADOS_PREPARACAO.md');
    const section = doc.slice(doc.indexOf('## 3. Fontes'), doc.indexOf('## 4.'));
    const rows = [...section.matchAll(/^\| `(\w+)` \| ([^|]+) \| (sim|não) \| (sim|não) \| ([^|]+) \|$/gm)].map((m) => ({
      key: m[1], bold: m[3] === 'sim', italic: m[4] === 'sim', group: m[5].trim(),
    }));
    assert.deepEqual(rows.map((r) => r.key), [...FONT_KEYS], 'chaves e ordem');
    for (const r of rows) {
      assert.deepEqual(FONT_VARIANTS[r.key as FontKey], { bold: r.bold, italic: r.italic }, `${r.key}: variantes`);
      assert.equal(FONT_GROUPS[r.key as FontKey], r.group, `${r.key}: grupo`);
    }
  });

  it('contrato antigo (modelos, secao 4) tem as mesmas 18 chaves e variantes', () => {
    const doc = read('CONTRATO_CERTIFICADOS_MODELOS.md');
    const section = doc.slice(doc.indexOf('## 4. Fontes'), doc.indexOf('## 5.'));
    const rows = [...section.matchAll(/^\| `(\w+)` \| [^|]+ \| (sim|não) \| (sim|não) \|$/gm)].map((m) => ({ key: m[1], bold: m[2] === 'sim', italic: m[3] === 'sim' }));
    assert.deepEqual(rows.map((r) => r.key), [...FONT_KEYS]);
    for (const r of rows) assert.deepEqual(FONT_VARIANTS[r.key as FontKey], { bold: r.bold, italic: r.italic }, r.key);
  });

  it('variáveis do contrato (preparação secao 2 e modelos secao 3) = CERTIFICATE_VARIABLES, na mesma ordem', () => {
    const prep = read('CONTRATO_CERTIFICADOS_PREPARACAO.md');
    const line = /^`aluno`, [\s\S]*?\.$/m.exec(prep.slice(prep.indexOf('## 2.')))![0];
    const listed = [...line.matchAll(/`(\w+)`/g)].map((m) => m[1]);
    assert.deepEqual(listed, [...CERTIFICATE_VARIABLES]);
    const old = read('CONTRATO_CERTIFICADOS_MODELOS.md');
    const oldSection = old.slice(old.indexOf('## 3. Variáveis'), old.indexOf('## 4.'));
    const oldKeys = [...oldSection.matchAll(/^\| `\{(\w+)\}` \|/gm)].map((m) => m[1]);
    assert.deepEqual(oldKeys, [...CERTIFICATE_VARIABLES]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Nomes do ZIP
// ---------------------------------------------------------------------------------------------------------------

describe('Nomes das entradas do ZIP (unitário)', () => {
  it('formato NNN-nome-slug-ultimos6.ext, ASCII, sem acento', () => {
    assert.equal(zipEntryName(1, 'João Çedilha da Conceição', 'clx9abc123def456', 'pdf'), '001-joao-cedilha-da-conceicao-def456.pdf');
    assert.equal(zipEntryName(42, 'Maria', 'abc', 'jpg'), '042-maria-000abc.jpg');
    assert.equal(zipEntryName(300, 'Zé', 'CLX9ABCXYZ', 'webp'), '300-ze-abcxyz.webp');
  });

  it('path traversal, barras, ".." e nomes hostis nunca saem no nome (só [a-z0-9-])', () => {
    const hostile = ['../../etc/passwd', '..\\..\\windows\\system32', 'a/b\\c', '....//', '%2e%2e%2f', 'C:\\x', '\u0000\u202e evil', '"; rm -rf /', '<script>alert(1)</script>', 'CON', ''];
    for (const name of hostile) {
      const entry = zipEntryName(7, name, '../../x/../y', 'pdf');
      assert.match(entry, /^007-[a-z0-9-]+-[a-z0-9]{6}\.pdf$/, `${JSON.stringify(name)} -> ${entry}`);
      assert.ok(!entry.includes('..') && !entry.includes('/') && !entry.includes('\\'), entry);
    }
  });

  it('extensão fora da lista vira pdf (nunca .exe/.html)', () => {
    for (const ext of ['exe', 'html', '../x', 'PDF', '']) assert.match(zipEntryName(1, 'A', 'b', ext), /\.pdf$/);
  });

  it('nunca repete nome: a posição desempata homônimos e códigos iguais', () => {
    const names = new Set(Array.from({ length: 300 }, (_, i) => zipEntryName(i + 1, 'Maria Silva', 'mesmocodigo', 'pdf')));
    assert.equal(names.size, 300);
  });

  it('slug limitado a 40 caracteres, sem "-" nas pontas; vazio usa o padrão', () => {
    const slug = slugify('A'.repeat(100));
    assert.equal(slug.length, 40);
    assert.equal(slugify('  --Ação  Rápida!!  '), 'acao-rapida');
    assert.equal(slugify('###', 40, 'grupo'), 'grupo');
    assert.equal(slugify(null), 'aluno');
    assert.equal(codeTail('abc'), '000abc');
    assert.equal(codeTail(null), '000000');
  });

  it('nome do arquivo ZIP: certificados-<slug>-<aaaa-mm-dd>.zip', () => {
    assert.equal(zipFileName('Batizado 2026 — Ginga Brasil', '2026-11-21'), 'certificados-batizado-2026-ginga-brasil-2026-11-21.zip');
    assert.equal(zipFileName(null, '2026-11-21'), 'certificados-grupo-2026-11-21.zip');
    assert.equal(zipFileName('x', 'hoje; rm'), 'certificados-x-0000-00-00.zip');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Armazenamento do assinado (funções puras)
// ---------------------------------------------------------------------------------------------------------------

describe('Chave e limites do arquivo assinado (unitário)', () => {
  const uuid = '123e4567-e89b-42d3-a456-426614174000';

  it('só aceita chaves org-<n>/<uuid>.<ext> geradas pelo servidor (sem traversal)', () => {
    const base = path.resolve('/tmp/cert-signed-test');
    assert.ok(signedFilePath(`org-1/${uuid}.pdf`, base)?.startsWith(base));
    for (const key of [`org-1/${uuid}.exe`, `org-1/../${uuid}.pdf`, `../org-1/${uuid}.pdf`, `org-x/${uuid}.pdf`, `org-1/${uuid}.PDF`, `/etc/passwd`, `org-1/${uuid}.pdf/../../x`, 'org-1/a.pdf', '']) {
      assert.equal(signedFilePath(key, base), null, key);
    }
  });

  it('limites por env: padrão 10 MB / 500 MB; valor inválido ou <= 0 cai no padrão', () => {
    assert.equal(certificateSignedMaxBytes({}), 10 * 1024 * 1024);
    assert.equal(certificateSignedMaxBytes({ CERT_SIGNED_MAX_MB: '2' }), 2 * 1024 * 1024);
    assert.equal(certificateSignedMaxBytes({ CERT_SIGNED_MAX_MB: '-1' }), 10 * 1024 * 1024);
    assert.equal(certificateSignedMaxBytes({ CERT_SIGNED_MAX_MB: 'abc' }), 10 * 1024 * 1024);
    assert.equal(certificateSignedQuotaBytes({}), 500 * 1024 * 1024);
    assert.equal(certificateSignedQuotaBytes({ CERT_SIGNED_QUOTA_MB: '1' }), 1024 * 1024);
  });

  it('signedKindOf: pdf | image | null', () => {
    assert.equal(signedKindOf('application/pdf'), 'pdf');
    assert.equal(signedKindOf('image/png'), 'image');
    assert.equal(signedKindOf('image/webp'), 'image');
    assert.equal(signedKindOf(null), null);
    assert.equal(signedKindOf('text/html'), null);
  });
});

describe('CORS do ZIP (unitário)', () => {
  it('main.ts expõe X-Certificates-Included, X-Certificates-Skipped, X-Roster-Total e Content-Disposition (o painel lê no navegador)', () => {
    const main = readFileSync(path.resolve(__dirname, '..', 'src', 'main.ts'), 'utf8');
    const exposed = /exposedHeaders:\s*\[([^\]]*)\]/.exec(main)?.[1] ?? '';
    for (const header of ['X-Certificates-Included', 'X-Certificates-Skipped', 'X-Roster-Total', 'Content-Disposition']) assert.ok(exposed.includes(`'${header}'`), header);
    assert.ok(exposed.includes('TOTAL_COUNT_HEADER'), 'X-Total-Count continua exposto');
  });
});
