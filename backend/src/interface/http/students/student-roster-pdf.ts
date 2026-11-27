import { Logger } from '@nestjs/common';
import { RopeStyle, StudentStatus } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { formatCivilDateBR } from '../../../shared/dates/format-br';
import { defaultFontsDir, FontSelector } from '../certificates/certificate-pdf';
import { FontKey } from '../certificates/certificate-layout';
import {
  avatarColor,
  formatAgeBR,
  formatGeneratedAtBR,
  initialsOf,
  pdfSafeText,
  RosterField,
  RosterLayout,
  statusChip,
  StatusChip,
} from './student-roster';

/**
 * Relação de alunos em PDF (docs/CONTRATO_RELACAO_ALUNOS_PDF.md §2): A4 retrato, pdfkit, fontes embutidas (Montserrat para o texto,
 * Playfair/Cinzel para o destaque; Helvetica se o arquivo faltar). Dois layouts: `lista` (uma linha por aluno, zebrada) e `cartoes`
 * (grade de 2 colunas). Nunca corta uma linha/cartão entre páginas; texto sempre quebra/trunca dentro da caixa; foto ausente ou
 * ilegível = círculo com iniciais. Tudo que vem do usuário passa por `pdfSafeText` (texto puro, sem emoji/caixinha).
 * Não consulta banco nem disco de uploads: o service entrega os dados e as fotos já reduzidas (Buffer JPEG).
 */

const logger = new Logger('StudentRosterPdf');

export interface RosterRope {
  name: string;
  style: RopeStyle;
  colors: string[];
  tipStart: string | null;
  tipEnd: string | null;
}

export interface RosterRow {
  id: number;
  name: string;
  nickname: string | null;
  status: StudentStatus;
  /** JPEG já reduzido (≈160 px) ou null (sem foto / ilegível). */
  photo: Buffer | null;
  rope: RosterRope | null;
  classes: string[];
  unit: string | null;
  birthDate: Date | null;
  age: number | null;
  phone: string | null;
  email: string | null;
  /** 1º responsável (só de menores de 18) — o telefone só sai quando o campo `telefone` também foi pedido. */
  guardian: { name: string; phone: string | null } | null;
}

export interface RosterRenderInput {
  groupName: string;
  /** Logo do grupo já lido do diretório de uploads (PNG/JPEG reduzido) ou null: sem ele o nome do grupo vira o destaque. */
  logo: Buffer | null;
  title: string;
  /** Resumo dos filtros ("Situação: Ativos · Unidade: X"). */
  subtitle: string;
  layout: RosterLayout;
  fields: ReadonlySet<RosterField>;
  showPhoto: boolean;
  students: readonly RosterRow[];
  generatedAt: Date;
}

/** Ponto de injeção dos testes (fonte inexistente = Helvetica, cujo texto o `pdfText` dos testes consegue ler). */
export interface RosterRenderOptions {
  fontsDir?: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Constantes visuais (marca do painel: --primary oklch(.365 .067 158) = #194931; laranja de destaque como nos certificados)
// ---------------------------------------------------------------------------------------------------------------

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MX = 34;
const CW = PAGE_W - MX * 2;
const HEADER_FULL_H = 104;
const HEADER_COMPACT_H = 36;
const FOOTER_H = 44;
const CONTENT_BOTTOM = PAGE_H - FOOTER_H;

const C = {
  primary: '#194931',
  primaryDeep: '#133A27',
  primarySoft: '#1F5A3C',
  accent: '#E8801C',
  accentSoft: '#F6C48F',
  onBand: '#D3E6DA',
  ink: '#19251D',
  muted: '#6B746E',
  hair: '#DCE2DD',
  zebra: '#F2F7F3',
  tint: '#E0EFE1',
  cardBorder: '#CFDAD2',
  white: '#FFFFFF',
} as const;

/** O fontkit aceita { recurso: false } (os tipos do pdfkit só declaram a lista). Sem ligadura fi/fl o texto extraído do PDF não perde letras. */
const NO_LIGATURES = { liga: false } as unknown as PDFKit.Mixins.TextOptions['features'];

type CellField = Exclude<RosterField, 'apelido'>;

const CELL_LABEL: Record<CellField, string> = {
  corda: 'CORDA',
  turma: 'TURMA',
  unidade: 'UNIDADE',
  situacao: 'SITUAÇÃO',
  idade: 'IDADE',
  nascimento: 'NASCIMENTO',
  telefone: 'TELEFONE',
  email: 'E-MAIL',
  responsavel: 'RESPONSÁVEL',
};

/** Teto de largura (pt) de cada coluna da lista (sem o respiro). A largura real é a do MAIOR valor presente, limitada por este teto. */
const LIST_CELL_CAP: Record<CellField, number> = {
  corda: 112,
  turma: 90,
  unidade: 86,
  situacao: 70,
  idade: 50,
  nascimento: 62,
  telefone: 84,
  email: 124,
  responsavel: 104,
};

/** Quanto cada coluna pode ENCOLHER (largura mínima) quando falta espaço; as ausentes aqui (idade, nascimento, situação) nunca encolhem. */
const LIST_CELL_MIN: Partial<Record<CellField, number>> = { corda: 80, turma: 56, unidade: 56, telefone: 76, email: 70, responsavel: 66 };

/** Piso (só no caso extremo, com quase todos os campos ligados): até onde as colunas de texto encolhem antes de mexer nas rígidas. */
const LIST_CELL_FLOOR: Partial<Record<CellField, number>> = { corda: 62, turma: 44, unidade: 44, email: 54, responsavel: 50 };

/** Respiro à direita de cada coluna da lista. */
const LIST_GAP = 10;

const CELL_ORDER: readonly CellField[] = ['corda', 'turma', 'unidade', 'situacao', 'idade', 'nascimento', 'telefone', 'email', 'responsavel'];

// ---------------------------------------------------------------------------------------------------------------
// Caneta: fonte + medida + texto por linha de base (centraliza pela altura das maiúsculas, igual em Montserrat e Helvetica)
// ---------------------------------------------------------------------------------------------------------------

type Align = 'left' | 'right' | 'center';

class Pen {
  private readonly fonts: FontSelector;
  private size = 10;
  /** Largura de cada caractere por fonte+tamanho: medir caractere a caractere (sem kerning, o que só superestima um pouco) é ordens de grandeza mais rápido que o `widthOfString` do fontkit por texto. */
  private readonly charWidths = new Map<string, Map<string, number>>();
  private widthKey = '';

  constructor(
    readonly doc: PDFKit.PDFDocument,
    fontsDir: string,
  ) {
    this.fonts = new FontSelector(doc, fontsDir);
  }

  set(key: FontKey, size: number, bold = false, italic = false): this {
    this.fonts.use(key, bold, italic);
    this.doc.fontSize(size);
    this.size = size;
    this.widthKey = `${key}|${bold ? 'b' : ''}${italic ? 'i' : ''}|${size}`;
    return this;
  }

  width(text: string, spacing = 0): number {
    if (!text) return 0;
    let table = this.charWidths.get(this.widthKey);
    if (!table) {
      table = new Map();
      this.charWidths.set(this.widthKey, table);
    }
    let sum = 0;
    let count = 0;
    for (const ch of text) {
      let w = table.get(ch);
      if (w === undefined) {
        w = this.doc.widthOfString(ch, { features: NO_LIGATURES });
        table.set(ch, w);
      }
      sum += w;
      count++;
    }
    return sum + spacing * Math.max(0, count - 1);
  }

  /** Texto numa linha só, com a linha de base em `baseline` (nunca quebra, nunca cria página). */
  text(text: string, x: number, baseline: number, color: string, align: Align = 'left', spacing = 0): void {
    if (!text) return;
    const w = this.width(text, spacing);
    const left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    const ascender = ((this.doc as unknown as { _font: { ascender: number } })._font.ascender / 1000) * this.size;
    this.doc.fillColor(color).fillOpacity(1);
    this.doc.text(text, left, baseline - ascender, { lineBreak: false, characterSpacing: spacing, features: NO_LIGATURES });
  }

  /** Corta com reticências para caber em `maxW` (busca binária; nunca devolve mais largo que a caixa). */
  fit(text: string, maxW: number, spacing = 0): string {
    if (!text || maxW <= 0) return '';
    if (this.width(text, spacing) <= maxW) return text;
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (this.width(`${text.slice(0, mid).trimEnd()}…`, spacing) <= maxW) lo = mid;
      else hi = mid - 1;
    }
    const cut = text.slice(0, lo).trimEnd();
    return cut ? `${cut}…` : this.width('…', spacing) <= maxW ? '…' : '';
  }

  /** Quebra por palavras em até `maxLines` linhas; palavra maior que a caixa é fatiada por caractere; o excesso vira "…" na última linha. */
  wrap(text: string, maxW: number, maxLines: number): string[] {
    if (!text || maxW <= 0 || maxLines <= 0) return [];
    const words = text.split(' ').filter(Boolean);
    const lines: string[] = [];
    let cur = '';
    let idx = 0;
    let overflow = false;
    while (idx < words.length) {
      const word = words[idx]!;
      const candidate = cur ? `${cur} ${word}` : word;
      if (this.width(candidate) <= maxW) {
        cur = candidate;
        idx++;
        continue;
      }
      if (cur) {
        lines.push(cur);
        cur = '';
        if (lines.length >= maxLines) {
          overflow = true;
          break;
        }
        continue; // tenta a mesma palavra na linha seguinte
      }
      // palavra sozinha maior que a linha: fatia por caractere
      let n = 1;
      while (n < word.length && this.width(word.slice(0, n + 1)) <= maxW) n++;
      lines.push(word.slice(0, n));
      words[idx] = word.slice(n);
      if (!words[idx]) idx++;
      if (lines.length >= maxLines) {
        overflow = idx < words.length;
        break;
      }
    }
    if (!overflow && cur && lines.length < maxLines) lines.push(cur);
    if (overflow && lines.length > 0) {
      const last = lines.length - 1;
      lines[last] = this.fit(`${lines[last]} ${words.slice(idx).join(' ')}`.trim(), maxW);
    }
    return lines.map((l) => (this.width(l) > maxW ? this.fit(l, maxW) : l)).filter((l) => l !== '');
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Desenhos: corda, chip, avatar
// ---------------------------------------------------------------------------------------------------------------

const HEX6 = /^#[0-9A-Fa-f]{6}$/;
const safeHex = (value: string | null | undefined, fallback: string): string => (value && HEX6.test(value) ? value : fallback);

/**
 * Corda do nível em barra HORIZONTAL (mesmo desenho do RopeSwatch do painel, deitado): SOLID = cor cheia; SPLIT = faixas iguais
 * empilhadas ao longo da corda; BRAIDED = listras diagonais alternadas; pontas (tipStart à esquerda, tipEnd à direita) ocupam 20% cada
 * e o corpo fica entre elas; leve brilho cilíndrico e contorno fino. Nunca lança.
 */
function drawRope(doc: PDFKit.PDFDocument, x: number, y: number, w: number, h: number, rope: RosterRope): void {
  try {
    const palette = rope.colors.map((c) => safeHex(c, '#D4D4D8')).slice(0, 3);
    if (palette.length === 0) palette.push('#D4D4D8');
    const tipStart = rope.tipStart && HEX6.test(rope.tipStart) ? rope.tipStart : null;
    const tipEnd = rope.tipEnd && HEX6.test(rope.tipEnd) ? rope.tipEnd : null;
    const radius = Math.min(h * 0.4, 4);
    const tip = w * 0.2;
    const bx0 = x + (tipStart ? tip : 0);
    const bx1 = x + w - (tipEnd ? tip : 0);
    const bw = bx1 - bx0;
    const n = palette.length;

    doc.save();
    doc.roundedRect(x, y, w, h, radius).clip();
    if (rope.style === 'BRAIDED' && n > 1) {
      doc.rect(bx0, y, bw, h).fill(palette[0]!);
      doc.save();
      doc.rect(bx0, y, bw, h).clip();
      const stripe = Math.max(3.2, h * 0.55);
      const slant = h * 0.7;
      for (let i = -2, k = 0; bx0 + i * stripe < bx1 + slant; i++, k++) {
        const x0 = bx0 + i * stripe;
        doc
          .moveTo(x0, y + h)
          .lineTo(x0 + stripe, y + h)
          .lineTo(x0 + stripe + slant, y)
          .lineTo(x0 + slant, y)
          .closePath()
          .fill(palette[((k % n) + n) % n]!);
      }
      doc.restore();
    } else if (rope.style === 'SPLIT' && n > 1) {
      for (let i = 0; i < n; i++) doc.rect(bx0, y + (h / n) * i, bw, h / n + 0.4).fill(palette[i]!);
    } else {
      doc.rect(bx0, y, bw, h).fill(palette[0]!);
    }
    if (tipStart) doc.rect(x, y, tip, h).fill(tipStart);
    if (tipEnd) doc.rect(x + w - tip, y, tip, h).fill(tipEnd);
    doc.lineWidth(0.7).strokeColor('#000000').strokeOpacity(0.35);
    if (tipStart) doc.moveTo(bx0, y).lineTo(bx0, y + h).stroke();
    if (tipEnd) doc.moveTo(bx1, y).lineTo(bx1, y + h).stroke();
    // brilho de corda cilíndrica (claro no topo, sombra embaixo)
    const shine = doc.linearGradient(x, y, x, y + h);
    shine.stop(0, '#FFFFFF', 0.38).stop(0.45, '#FFFFFF', 0).stop(1, '#000000', 0.22);
    doc.rect(x, y, w, h).fill(shine);
    doc.restore();
    doc.save();
    doc.roundedRect(x + 0.3, y + 0.3, w - 0.6, h - 0.6, radius).lineWidth(0.6).strokeColor('#000000').strokeOpacity(0.38).stroke();
    doc.restore();
  } catch (error) {
    logger.warn(`Corda ignorada no PDF: ${(error as Error).message}`);
  }
}

/** Chip colorido (cantos totalmente arredondados). Devolve a largura desenhada. `baseline` = linha de base do texto. */
function drawChip(pen: Pen, x: number, baseline: number, chip: StatusChip, size = 6.8): number {
  const doc = pen.doc;
  pen.set('montserrat', size, true);
  const label = pdfSafeText(chip.label, 20) || '—';
  const padX = 6;
  const w = pen.width(label, 0.2) + padX * 2;
  const h = size + 5.6;
  const top = baseline - size * 0.72 - 2.6;
  doc.save();
  doc.roundedRect(x, top, w, h, h / 2).fill(chip.bg);
  doc.restore();
  pen.text(label, x + padX, baseline, chip.fg, 'left', 0.2);
  return w;
}

/** Foto redonda (borda fina) ou círculo com as iniciais (cor estável pelo id). Foto que o pdfkit recusar = iniciais; nunca derruba. */
function drawAvatar(pen: Pen, cx: number, cy: number, r: number, row: RosterRow): void {
  const doc = pen.doc;
  let drawn = false;
  if (row.photo) {
    try {
      doc.save();
      doc.circle(cx, cy, r).clip();
      doc.image(row.photo, cx - r, cy - r, { width: r * 2, height: r * 2 });
      doc.restore();
      drawn = true;
    } catch (error) {
      doc.restore();
      logger.warn(`Foto ignorada na relação (aluno ${row.id}): ${(error as Error).message}`);
    }
  }
  if (drawn) {
    doc.save();
    doc.circle(cx, cy, r).lineWidth(0.9).strokeColor('#BFCDC4').stroke();
    doc.restore();
    return;
  }
  doc.save();
  doc.circle(cx, cy, r).fill(avatarColor(row.id));
  doc.restore();
  const size = Math.max(7, r * (initialsOf(row.name).length > 1 ? 0.82 : 0.95));
  pen.set('montserrat', size, true);
  pen.text(initialsOf(row.name), cx, cy + size * 0.35, C.white, 'center', 0.3);
}

// ---------------------------------------------------------------------------------------------------------------
// Texto dos campos de um aluno (já seguro para as fontes)
// ---------------------------------------------------------------------------------------------------------------

const DASH = '—';

/** O pdfkit é síncrono (1000 alunos = alguns segundos de CPU): a cada N alunos devolve o controle ao event loop para a API não travar. */
const YIELD_EVERY = 20;
const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

interface Prepared {
  row: RosterRow;
  name: string;
  nickname: string;
  rope: { name: string; data: RosterRope } | null;
  classes: string;
  unit: string;
  birth: string;
  age: string;
  phone: string;
  email: string;
  guardian: string;
  guardianPhone: string;
  chip: StatusChip;
}

function prepare(row: RosterRow): Prepared {
  const nick = pdfSafeText(row.nickname, 60);
  return {
    row,
    name: pdfSafeText(row.name, 120) || '(sem nome)',
    nickname: nick ? `“${nick}”` : '',
    rope: row.rope ? { name: pdfSafeText(row.rope.name, 60) || DASH, data: row.rope } : null,
    classes: row.classes.map((c) => pdfSafeText(c, 60)).filter(Boolean).join(', '),
    unit: pdfSafeText(row.unit, 80),
    birth: row.birthDate ? formatCivilDateBR(row.birthDate) : '',
    age: row.age === null ? '' : formatAgeBR(row.age),
    phone: pdfSafeText(row.phone, 30),
    email: pdfSafeText(row.email, 120),
    guardian: row.guardian ? pdfSafeText(row.guardian.name, 80) : '',
    guardianPhone: row.guardian ? pdfSafeText(row.guardian.phone, 30) : '',
    chip: statusChip(row.status),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Renderizador
// ---------------------------------------------------------------------------------------------------------------

interface ListGrid {
  rows: 1 | 2;
  valueLines: 1 | 2;
  colW: number[];
  cellRows: CellField[][];
  nameW: number;
  photoW: number;
}

class RosterRenderer {
  private readonly doc: PDFKit.PDFDocument;
  private readonly pen: Pen;
  private y = 0;
  private pageNo = 0;
  private readonly cells: CellField[];
  private readonly showNick: boolean;
  private readonly groupName: string;
  private readonly title: string;

  constructor(
    private readonly input: RosterRenderInput,
    fontsDir: string,
  ) {
    this.doc = new PDFDocument({
      size: 'A4',
      layout: 'portrait',
      margin: 0,
      bufferPages: true,
      info: {
        Title: (pdfSafeText(input.title, 80) || 'Relação de alunos').slice(0, 200),
        Author: (pdfSafeText(input.groupName, 120) || 'GingApp').slice(0, 200),
        Producer: 'GingApp',
      },
    });
    this.pen = new Pen(this.doc, fontsDir);
    this.cells = CELL_ORDER.filter((f) => input.fields.has(f));
    this.showNick = input.fields.has('apelido');
    this.groupName = pdfSafeText(input.groupName, 120) || 'GingApp';
    this.title = pdfSafeText(input.title, 80) || 'Relação de alunos';
  }

  async render(): Promise<Buffer> {
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
      this.doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      this.doc.on('end', () => resolve(Buffer.concat(chunks)));
      this.doc.on('error', reject);
    });
    const prepared = this.input.students.map(prepare);
    this.newPage();
    if (this.input.layout === 'cartoes') await this.drawCards(prepared);
    else await this.drawList(prepared);
    this.drawFooters();
    this.doc.end();
    return done;
  }

  // ---- páginas, cabeçalhos e rodapé ----

  private newPage(): void {
    if (this.pageNo > 0) this.doc.addPage();
    this.pageNo += 1;
    if (this.pageNo === 1) {
      this.drawFullHeader();
      this.y = HEADER_FULL_H + 14;
    } else {
      this.drawCompactHeader();
      this.y = HEADER_COMPACT_H + 14;
    }
  }

  private drawFullHeader(): void {
    const { doc, pen } = this;
    doc.save();
    doc.rect(0, 0, PAGE_W, HEADER_FULL_H).fill(C.primary);
    // detalhe de fundo: círculos mais claros no canto (recortados pela faixa)
    doc.save();
    doc.rect(0, 0, PAGE_W, HEADER_FULL_H).clip();
    doc.circle(PAGE_W - 46, -18, 104).fillOpacity(0.5).fill(C.primarySoft);
    doc.circle(PAGE_W - 120, HEADER_FULL_H + 38, 62).fillOpacity(0.35).fill(C.primaryDeep);
    doc.restore();
    doc.rect(0, HEADER_FULL_H - 4.5, PAGE_W, 4.5).fillOpacity(1).fill(C.accent);
    doc.restore();

    let textX = MX;
    const logo = this.input.logo;
    if (logo) {
      const size = 62;
      const top = (HEADER_FULL_H - 4.5 - size) / 2;
      doc.save();
      doc.roundedRect(MX, top, size, size, 11).fillOpacity(1).fill(C.white);
      try {
        doc.roundedRect(MX + 4, top + 4, size - 8, size - 8, 7).clip();
        doc.image(logo, MX + 4, top + 4, { fit: [size - 8, size - 8], align: 'center', valign: 'center' });
      } catch (error) {
        logger.warn(`Logo ignorado na relação: ${(error as Error).message}`);
      }
      doc.restore();
      textX = MX + size + 16;
    }

    const rightW = 104;
    const textW = PAGE_W - MX - rightW - 12 - textX;

    // detalhe laranja + nome do grupo (sem logo, o nome é o destaque)
    doc.save();
    doc.roundedRect(textX, 17, 26, 3, 1.5).fillOpacity(1).fill(C.accent);
    doc.restore();
    const groupUpper = this.groupName.toUpperCase();
    if (logo) {
      pen.set('cinzel', 8.6, true);
      pen.text(pen.fit(groupUpper, textW, 1.4), textX, 33, C.accentSoft, 'left', 1.4);
    } else {
      // sem logo o nome do grupo é o destaque: o maior tamanho (13 -> 9) que cabe em 1 linha
      let gs = 13;
      pen.set('cinzel', gs, true);
      while (gs > 9 && pen.width(groupUpper, 1.6) > textW) {
        gs -= 0.5;
        pen.set('cinzel', gs, true);
      }
      pen.text(pen.fit(groupUpper, textW, 1.6), textX, 36, C.white, 'left', 1.6);
    }

    // título: o maior tamanho (24 -> 15) que cabe em 1 linha; abaixo disso, reticências
    let size = 24;
    pen.set('playfair', size, true);
    while (size > 15 && pen.width(this.title) > textW) {
      size -= 1;
      pen.set('playfair', size, true);
    }
    pen.text(pen.fit(this.title, textW), textX, 63, C.white);

    // filtros aplicados
    pen.set('montserrat', 8.2);
    const sub = pen.wrap(pdfSafeText(this.input.subtitle, 300) || 'Todos os alunos', textW, 2);
    sub.forEach((line, i) => pen.text(line, textX, 80 + i * 10.5, C.onBand));

    // total + data/hora (direita)
    const right = PAGE_W - MX;
    const total = this.input.students.length;
    pen.set('playfair', 27, true);
    pen.text(String(total), right, 44, C.white, 'right');
    pen.set('montserrat', 6.8, true);
    pen.text(total === 1 ? 'ALUNO' : 'ALUNOS', right, 56, C.accentSoft, 'right', 1.6);
    pen.set('montserrat', 7.4);
    pen.text(formatGeneratedAtBR(this.input.generatedAt), right, 74, C.onBand, 'right');
  }

  private drawCompactHeader(): void {
    const { doc, pen } = this;
    doc.save();
    doc.rect(0, 0, PAGE_W, HEADER_COMPACT_H).fill(C.primary);
    doc.rect(0, HEADER_COMPACT_H - 3, PAGE_W, 3).fill(C.accent);
    doc.restore();
    const rightW = 190;
    pen.set('playfair', 12, true);
    pen.text(pen.fit(this.title, CW - rightW - 16), MX, 20.5, C.white);
    pen.set('cinzel', 7.4, true);
    pen.text(pen.fit(this.groupName.toUpperCase(), rightW, 1.2), PAGE_W - MX, 20, C.accentSoft, 'right', 1.2);
  }

  /** "Página X de Y", grupo e data/hora em TODA página (precisa de bufferPages para saber o Y). */
  private drawFooters(): void {
    const { doc, pen } = this;
    const range = doc.bufferedPageRange();
    const total = range.count;
    const stamp = `Gerado em ${formatGeneratedAtBR(this.input.generatedAt)}`;
    for (let i = 0; i < total; i++) {
      doc.switchToPage(range.start + i);
      const lineY = PAGE_H - 34;
      doc.save();
      doc.moveTo(MX, lineY).lineTo(PAGE_W - MX, lineY).lineWidth(0.6).strokeColor(C.hair).stroke();
      doc.restore();
      pen.set('montserrat', 7.2);
      pen.text(pen.fit(this.groupName, 190), MX, lineY + 13, C.muted);
      pen.set('montserrat', 7.4, true);
      pen.text(`Página ${i + 1} de ${total}`, PAGE_W / 2, lineY + 13, C.primary, 'center');
      pen.set('montserrat', 7.2);
      pen.text(stamp, PAGE_W - MX, lineY + 13, C.muted, 'right');
    }
  }

  // ---- layout LISTA ----

  private async drawList(students: Prepared[]): Promise<void> {
    const g = this.listGrid(students);
    // só nome (sem foto e sem colunas): linha baixa; com apelido, um pouco mais alta; 2 fileiras com responsável + telefone: mais alta (2 linhas)
    const minimal = !this.input.showPhoto && this.cells.length === 0;
    const rowH = minimal ? (this.showNick ? 40 : 32) : g.rows === 2 && g.valueLines === 2 ? 68 : 54;
    for (const [index, s] of students.entries()) {
      if (this.y + rowH > CONTENT_BOTTOM) this.newPage();
      this.drawListRow(s, index, this.y, rowH, g);
      this.y += rowH;
      if (index % YIELD_EVERY === YIELD_EVERY - 1) await yieldToEventLoop();
    }
    // fecha a última linha
    this.doc.save();
    this.doc.moveTo(MX, this.y).lineTo(MX + CW, this.y).lineWidth(0.6).strokeColor(C.hair).stroke();
    this.doc.restore();
  }

  /** Largura natural (pt) de uma coluna: a do maior valor presente (limitada pelo teto) + o respiro; nunca menor que o rótulo. */
  private naturalWidth(field: CellField, students: Prepared[]): number {
    const { pen } = this;
    pen.set('montserrat', 5.9, true);
    let max = pen.width(CELL_LABEL[field], 0.7);
    const text = (pick: (s: Prepared) => string): void => {
      pen.set('montserrat', 8.2);
      for (const s of students) max = Math.max(max, pen.width(pick(s)));
    };
    switch (field) {
      case 'corda':
        pen.set('montserrat', 8.2);
        for (const s of students) max = Math.max(max, 34 + 5 + (s.rope ? pen.width(s.rope.name) : 0));
        break;
      case 'situacao':
        pen.set('montserrat', 6.8, true);
        for (const s of students) max = Math.max(max, pen.width(s.chip.label, 0.2) + 12);
        break;
      case 'turma':
        text((s) => s.classes);
        break;
      case 'unidade':
        text((s) => s.unit);
        break;
      case 'idade':
        text((s) => s.age);
        break;
      case 'nascimento':
        text((s) => s.birth);
        break;
      case 'telefone':
        text((s) => s.phone);
        break;
      case 'email':
        text((s) => s.email);
        break;
      case 'responsavel':
        text((s) => s.guardian);
        if (this.input.fields.has('telefone')) {
          pen.set('montserrat', 7.4); // o telefone do responsável vai na 2ª linha
          for (const s of students) max = Math.max(max, pen.width(s.guardianPhone));
        }
        break;
    }
    return Math.min(LIST_CELL_CAP[field], Math.ceil(max)) + LIST_GAP;
  }

  /**
   * Colunas da lista. 1 fileira se tudo cabe ao lado do nome; senão 2 fileiras em grade (coluna = a maior das duas; o ponto de divisão é o
   * que dá a grade mais estreita). Se ainda passar do espaço, só as colunas "elásticas" (textos) encolhem; as rígidas (idade, nascimento,
   * situação) mantêm a largura.
   */
  private listGrid(students: Prepared[]): ListGrid {
    const padX = 10;
    const photoW = this.input.showPhoto ? 46 : 0;
    const nameMin = 112;
    const avail = CW - padX * 2 - photoW - nameMin;
    const cells = this.cells;
    const nat = new Map<CellField, number>(cells.map((f) => [f, this.naturalWidth(f, students)]));
    const minOf = (f: CellField): number => Math.min(nat.get(f)!, (LIST_CELL_MIN[f] ?? nat.get(f)!) + LIST_GAP);
    const floorOf = (f: CellField): number => Math.min(minOf(f), (LIST_CELL_FLOOR[f] ?? minOf(f)) + LIST_GAP);
    const base = CW - padX * 2 - photoW;
    // linhas de valor por célula: 1 fileira deixa turma/unidade/responsável ocupar 2; 2 fileiras só dá 2 ao responsável com telefone
    const wide = cells.some((f) => f === 'turma' || f === 'unidade' || f === 'responsavel');
    const phoneUnderGuardian = cells.includes('responsavel') && cells.includes('telefone');

    const sum = cells.reduce((acc, f) => acc + nat.get(f)!, 0);
    if (sum <= avail) return { rows: 1, valueLines: wide ? 2 : 1, colW: cells.map((f) => nat.get(f)!), cellRows: [cells], nameW: base - sum, photoW };

    // 2 fileiras: escolhe o ponto de divisão de menor largura total
    let best: { row1: CellField[]; row2: CellField[]; natW: number[]; minW: number[]; floorW: number[]; total: number } | null = null;
    for (let k = Math.ceil(cells.length / 2); k < Math.max(cells.length, 2); k++) {
      const row1 = cells.slice(0, k);
      const row2 = cells.slice(k);
      const natW = row1.map((f, j) => Math.max(nat.get(f)!, row2[j] ? nat.get(row2[j]!)! : 0));
      const minW = row1.map((f, j) => Math.max(minOf(f), row2[j] ? minOf(row2[j]!) : 0));
      const floorW = row1.map((f, j) => Math.max(floorOf(f), row2[j] ? floorOf(row2[j]!) : 0));
      const total = natW.reduce((a, b) => a + b, 0);
      if (!best || total < best.total) best = { row1, row2, natW, minW, floorW, total };
    }
    const pick = best ?? { row1: cells, row2: [] as CellField[], natW: cells.map((f) => nat.get(f)!), minW: cells.map(minOf), floorW: cells.map(floorOf), total: sum };
    const total = (arr: number[]): number => arr.reduce((a, b) => a + b, 0);
    // encolhe por etapas: natural -> mínimo -> piso (só as colunas de texto) -> escala uniforme (nunca na prática)
    const shrink = (from: number[], to: number[]): number[] | null => {
      const need = total(from) - avail;
      const slack = from.map((w, j) => Math.max(0, w - to[j]!));
      const slackSum = total(slack);
      return slackSum >= need ? from.map((w, j) => w - (slackSum > 0 ? (slack[j]! / slackSum) * need : 0)) : null;
    };
    let colW = pick.natW;
    if (total(colW) > avail) {
      colW = shrink(pick.natW, pick.minW) ?? shrink(pick.minW, pick.floorW) ?? pick.floorW.map((w) => (total(pick.floorW) > avail ? (w * avail) / total(pick.floorW) : w));
    }
    const used = colW.reduce((a, b) => a + b, 0);
    return { rows: 2, valueLines: phoneUnderGuardian ? 2 : 1, colW, cellRows: [pick.row1, pick.row2], nameW: base - used, photoW };
  }

  private drawListRow(s: Prepared, index: number, y: number, rowH: number, g: ListGrid): void {
    const { doc, pen } = this;
    const padX = 10;
    doc.save();
    if (index % 2 === 1) doc.rect(MX, y, CW, rowH).fill(C.zebra);
    doc.moveTo(MX, y).lineTo(MX + CW, y).lineWidth(0.5).strokeColor(C.hair).stroke();
    doc.restore();

    const x0 = MX + padX;
    if (this.input.showPhoto) drawAvatar(pen, x0 + 19, y + rowH / 2, 19, s.row);
    const nameX = x0 + g.photoW;

    // nome (negrito, até 2 linhas) + apelido (itálico entre aspas)
    const nick = this.showNick && s.nickname ? s.nickname : '';
    pen.set('montserrat', 10.4, true);
    const nameLines = pen.wrap(s.name, g.nameW - 8, nick ? 2 : 2);
    const lh = 12.6;
    const nickH = nick ? 11 : 0;
    const blockH = nameLines.length * lh + nickH;
    let by = y + (rowH - blockH) / 2;
    pen.set('montserrat', 10.4, true);
    nameLines.forEach((line, i) => pen.text(line, nameX, by + 9.6 + i * lh, C.ink));
    if (nick) {
      pen.set('montserrat', 8.2, false, true);
      by += nameLines.length * lh;
      pen.text(pen.fit(nick, g.nameW - 8), nameX, by + 8.4, C.muted);
    }

    // colunas à direita
    const cellsX = nameX + g.nameW;
    g.cellRows.forEach((cellRow, rowIdx) => {
      let cx = cellsX;
      cellRow.forEach((field, j) => {
        const w = g.colW[j]!;
        const subH = g.rows === 2 ? rowH / 2 : rowH;
        const subTop = y + rowIdx * (rowH / 2);
        this.drawListCell(field, s, cx, subTop, w - LIST_GAP, subH, g.valueLines);
        cx += w;
      });
    });
  }

  /** Uma célula "rótulo pequeno + valor". `valueLines` (1 ou 2) vale para a fileira inteira: os rótulos ficam alinhados; só turma/unidade/responsável usam a 2ª linha. */
  private drawListCell(field: CellField, s: Prepared, x: number, top: number, w: number, h: number, valueLines: 1 | 2): void {
    const { pen } = this;
    const lines = valueLines === 2 && (field === 'turma' || field === 'responsavel' || field === 'unidade') ? 2 : 1;
    const blockH = 15.5 + (valueLines - 1) * 10.2 + 2.5;
    const t = top + (h - blockH) / 2;
    pen.set('montserrat', 5.9, true);
    pen.text(CELL_LABEL[field], x, t + 4.6, C.muted, 'left', 0.7);
    const vb = t + 15.5; // linha de base do valor
    this.drawValue(field, s, x, vb, w, lines);
  }

  /** Valor de um campo (1 ou 2 linhas) com a 1ª linha de base em `vb`. */
  private drawValue(field: CellField, s: Prepared, x: number, vb: number, w: number, maxLines: number, inlinePhone = false): void {
    const { pen, doc } = this;
    const size = 8.2;
    const lineH = 10.2;
    switch (field) {
      case 'corda': {
        if (!s.rope) {
          pen.set('montserrat', size);
          pen.text(DASH, x, vb, C.muted);
          return;
        }
        const barW = w >= 90 ? 34 : 26;
        drawRope(doc, x, vb - 7.4, barW, 8.6, s.rope.data);
        pen.set('montserrat', size);
        const lines = pen.wrap(s.rope.name, w - barW - 5, maxLines);
        lines.forEach((l, i) => pen.text(l, x + barW + 5, vb + i * lineH, C.ink));
        return;
      }
      case 'situacao': {
        drawChip(pen, x, vb, s.chip, 6.8);
        return;
      }
      case 'turma':
      case 'unidade': {
        const text = field === 'turma' ? s.classes : s.unit;
        pen.set('montserrat', size);
        if (!text) return void pen.text(DASH, x, vb, C.muted);
        pen.wrap(text, w, maxLines).forEach((l, i) => pen.text(l, x, vb + i * lineH, C.ink));
        return;
      }
      case 'idade':
      case 'nascimento':
      case 'telefone':
      case 'email': {
        const text = field === 'idade' ? s.age : field === 'nascimento' ? s.birth : field === 'telefone' ? s.phone : s.email;
        pen.set('montserrat', size);
        pen.text(text ? pen.fit(text, w) : DASH, x, vb, text ? C.ink : C.muted);
        return;
      }
      case 'responsavel': {
        pen.set('montserrat', size);
        if (!s.guardian) return void pen.text(DASH, x, vb, C.muted);
        const withPhone = this.input.fields.has('telefone') && !!s.guardianPhone;
        if (inlinePhone && withPhone) {
          // cartão: "Nome  ·  (11) 99999-9999" na mesma linha (o nome encolhe antes do telefone)
          pen.set('montserrat', 7.8);
          const phoneW = pen.width(s.guardianPhone) + 14;
          pen.set('montserrat', size);
          const nameShown = pen.fit(s.guardian, Math.max(40, w - phoneW));
          const nameW = pen.width(nameShown);
          pen.text(nameShown, x, vb, C.ink);
          pen.set('montserrat', 7.8);
          pen.text(`·  ${s.guardianPhone}`, x + nameW + 5, vb, C.muted);
          return;
        }
        pen.text(pen.fit(s.guardian, w), x, vb, C.ink);
        if (maxLines > 1 && withPhone) {
          pen.set('montserrat', 7.4);
          pen.text(pen.fit(s.guardianPhone, w), x, vb + lineH, C.muted);
        }
        return;
      }
    }
  }

  // ---- layout CARTÕES ----

  /** Campos do cartão: rope/turma/situação ficam junto do nome; o resto vai numa grade de 2 colunas (e-mail e responsável ocupam a linha toda). */
  private cardExtras(): { field: CellField; span: boolean }[] {
    const extras: CellField[] = ['unidade', 'idade', 'nascimento', 'telefone', 'email', 'responsavel'];
    return extras.filter((f) => this.cells.includes(f)).map((field) => ({ field, span: field === 'email' || field === 'responsavel' }));
  }

  private async drawCards(students: Prepared[]): Promise<void> {
    const { doc, pen } = this;
    const gap = 12;
    const cardW = (CW - gap) / 2;
    const pad = 12;
    const photoR = 32;
    const showPhoto = this.input.showPhoto;
    const fields = this.input.fields;

    // altura UNIFORME (a mesma para todos os cartões do arquivo), conforme os campos pedidos
    const extras = this.cardExtras();
    const rowsOfExtras = this.layoutExtras(extras);
    const rightH =
      2 * 13.2 + (this.showNick ? 11.5 : 0) + (fields.has('corda') ? 15 : 0) + (fields.has('turma') ? 12 : 0) + (fields.has('situacao') ? 17 : 0);
    const topH = Math.max(showPhoto ? photoR * 2 : 0, rightH);
    const cardH = pad + topH + (rowsOfExtras.length > 0 ? 8 + rowsOfExtras.length * 25 : 0) + pad - 2;

    let col = 0;
    let drawn = 0;
    for (const s of students) {
      if (drawn++ % YIELD_EVERY === YIELD_EVERY - 1) await yieldToEventLoop();
      if (col === 0 && this.y + cardH > CONTENT_BOTTOM) this.newPage();
      const x = MX + col * (cardW + gap);
      const y = this.y;
      doc.save();
      doc.roundedRect(x, y, cardW, cardH, 10).fillOpacity(1).fill(C.white);
      doc.restore();
      doc.save();
      doc.roundedRect(x, y, cardW, cardH, 10).clip();
      doc.rect(x, y, cardW, 3.6).fill('#C9E2D1');
      doc.restore();
      doc.save();
      doc.roundedRect(x + 0.4, y + 0.4, cardW - 0.8, cardH - 0.8, 10).lineWidth(0.8).strokeColor(C.cardBorder).stroke();
      doc.restore();

      const tx = x + pad + (showPhoto ? photoR * 2 + 12 : 4);
      const tw = x + cardW - pad - tx;
      if (showPhoto) drawAvatar(pen, x + pad + photoR, y + pad + 3 + photoR, photoR, s.row);

      let ty = y + pad + 2;
      pen.set('montserrat', 11, true);
      const nameLines = pen.wrap(s.name, tw, 2);
      nameLines.forEach((line, i) => pen.text(line, tx, ty + 9.4 + i * 13.2, C.ink));
      ty += nameLines.length * 13.2;
      if (this.showNick && s.nickname) {
        pen.set('montserrat', 8.4, false, true);
        pen.text(pen.fit(s.nickname, tw), tx, ty + 8.6, C.muted);
        ty += 11.5;
      }
      if (fields.has('corda')) {
        ty += 3;
        if (s.rope) {
          drawRope(doc, tx, ty, 34, 8.6, s.rope.data);
          pen.set('montserrat', 8.2);
          pen.text(pen.fit(s.rope.name, tw - 40), tx + 40, ty + 7.2, C.ink);
        } else {
          pen.set('montserrat', 8.2);
          pen.text(`Corda ${DASH}`, tx, ty + 7.2, C.muted);
        }
        ty += 12;
      }
      if (fields.has('turma')) {
        pen.set('montserrat', 7.8);
        pen.text(pen.fit(s.classes ? `Turma: ${s.classes}` : `Turma: ${DASH}`, tw), tx, ty + 9.2, C.muted);
        ty += 12;
      }
      if (fields.has('situacao')) {
        ty += 3;
        drawChip(pen, tx, ty + 9, s.chip, 6.8);
      }

      // grade dos demais campos
      if (rowsOfExtras.length > 0) {
        const gy = y + pad + topH + 4;
        doc.save();
        doc.moveTo(x + pad, gy).lineTo(x + cardW - pad, gy).lineWidth(0.5).strokeColor(C.hair).stroke();
        doc.restore();
        const colW = (cardW - pad * 2) / 2;
        rowsOfExtras.forEach((rowCells, r) => {
          const rowTop = gy + 4 + r * 25;
          rowCells.forEach(({ field, span, c }) => {
            const cx = x + pad + c * colW;
            const w = (span ? colW * 2 : colW) - 8;
            pen.set('montserrat', 5.9, true);
            pen.text(CELL_LABEL[field], cx, rowTop + 7, C.muted, 'left', 0.7);
            this.drawValue(field, s, cx, rowTop + 18, w, 1, true);
          });
        });
      }

      col += 1;
      if (col === 2) {
        col = 0;
        this.y += cardH + gap;
      }
    }
    if (col !== 0) this.y += cardH + gap;
  }

  /** Distribui os campos extras em linhas de 2 colunas; um campo largo (span) fecha a linha e ocupa as duas colunas. */
  private layoutExtras(extras: { field: CellField; span: boolean }[]): { field: CellField; span: boolean; c: number }[][] {
    const rows: { field: CellField; span: boolean; c: number }[][] = [];
    let current: { field: CellField; span: boolean; c: number }[] = [];
    for (const e of extras) {
      if (e.span) {
        if (current.length > 0) rows.push(current);
        rows.push([{ ...e, c: 0 }]);
        current = [];
        continue;
      }
      current.push({ ...e, c: current.length });
      if (current.length === 2) {
        rows.push(current);
        current = [];
      }
    }
    if (current.length > 0) rows.push(current);
    return rows;
  }
}

/** Renderiza a relação inteira em memória. Falha de fonte/foto/logo nunca derruba o arquivo (Helvetica / iniciais / sem logo). */
export async function renderRosterPdf(input: RosterRenderInput, options: RosterRenderOptions = {}): Promise<Buffer> {
  return new RosterRenderer(input, options.fontsDir ?? defaultFontsDir()).render();
}
