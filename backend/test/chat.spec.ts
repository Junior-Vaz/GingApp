import { Test } from '@nestjs/testing';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { OrgRole } from '@prisma/client';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { JobsModule } from '../src/jobs/jobs.module';
import { AuditService } from '../src/shared/audit/audit.service';
import { UploadReaper } from '../src/shared/uploads/upload-reaper.service';
import { PrismaService } from '../src/shared/prisma/prisma.service';
import {
  BUILTIN_CAPOEIRA_STICKER_KEYS,
  BUILTIN_EMOJI_STICKER_KEYS,
  BUILTIN_STICKER_KEYS,
  isBuiltinStickerKey,
} from '../src/interface/http/chat/chat-builtin-stickers';
import { ChatErrorCode } from '../src/interface/http/chat/chat-errors';
import {
  CHAT_REACTIONS,
  canModerateRole,
  canUndoModerationBy,
  canonicalReaction,
  chatDisplayName,
  chatEtag,
  chatRoleLabel,
  detectContactInfo,
  etagMatches,
  isChatModerator,
  isContactExempt,
  isChatStaff,
  isEmojiOnly,
  parseIdCursor,
  parseStickerRef,
} from '../src/interface/http/chat/chat-rules';
import { normalizeUserText } from '../src/interface/http/feed/feed-text';
import { authorInfo } from '../src/interface/http/chat/chat-presenter';
import {
  CHAT_PURGE_CRON_EXPRESSION,
  CHAT_PURGE_CRON_NAME,
  CHAT_PURGE_CRON_TIMEZONE,
  ChatPurgeCronService,
  chatPurgeBootWarnings,
  chatPurgeMode,
  chatReportRetentionDays,
  chatRetentionDays,
} from '../src/jobs/chat-purge-cron.service';
import { chatStickerMaxBytes } from '../src/interface/http/uploads/uploads.service';

/** Chat do grupo (docs/CONTRATO_CHAT.md): regras PURAS (contato, so-emoji, figurinha, reacao, ETag, hierarquia, env da retencao). */
describe('chat (unidade)', () => {
  it('contato: URL em todas as formas (http, www, dominio com ou sem barra, encurtador, "ponto com", hxxp, ponto ofuscado, TLD fora da lista)', () => {
    for (const text of [
      'olha https://instagram.com/fulano',
      'http://x',
      'HTTPS://EXEMPLO.ORG',
      'acessa www.meusite.com.br',
      'www . meusite',
      'me segue em instagram.com/fulano',
      'meusite.com.br',
      'bit.ly/abc123',
      'wa.me/5511999999999',
      't.me/grupo',
      'discord.gg/xyz',
      'tinyurl.com/x',
      'meu site: ola.io',
      'entra em fulano ponto com',
      'fulano DOT com',
      'pontocom',
      'gmaildotcom',
      'meusite[.]com',
      'meusite(.)com',
      'meusite [dot] com',
      'meusite . com',
      'meusite . com . br',
      'hxxp://exemplo',
      'hxxps://exemplo',
      'evil.ru/x',
      'olha evil.social',
      'x.qq/abc',
      'exemplo.xyz',
      'M­e​uㅤsite.com',
    ]) {
      assert.equal(detectContactInfo(text), 'URL', text);
    }
  });

  it('contato: e-mail e usuario de rede social (arroba colada ou solta, "arroba", (at), sem TLD)', () => {
    for (const text of [
      'fulano@gmail.com',
      'manda pra fulano.silva+x@empresa.com.br ok',
      'fulano arroba gmail',
      'fulano (arroba) gmail',
      'fulano [arroba] gmail',
      'fulano (at) gmail',
      'fulano [at] gmail',
      'fulano @gmail.com',
      'fulano @ gmail . com',
      'fulano@gmail',
      'fulano @ gmail',
    ]) {
      assert.equal(detectContactInfo(text), 'EMAIL', text);
    }
    for (const text of ['@fulano', 'insta: @fulano.silva', '(@fulano)']) {
      assert.equal(detectContactInfo(text), 'HANDLE', text);
    }
  });

  it('contato: arroba depois de palavra, mesmo em outra linha, e bloqueada (como e-mail)', () => {
    assert.notEqual(detectContactInfo('ola\n@fulano_x'), null);
  });

  it('contato: telefone = 8+ digitos Unicode seguidos, ou 9+ com ate 3 nao-letras entre eles; keycap, largura total, arabe-indico, devanagari, separadores raros', () => {
    for (const text of [
      '11999998888',
      '(11) 99999-8888',
      '11 9 9999 8888',
      '11.99999.8888',
      'meu zap 11-99999-8888 ta',
      '+55 (11) 99999-8888',
      '11/99999/9999',
      '11,99999,8888',
      '11_99999_8888',
      '11*99999*8888',
      '11 - 99999 - 8888',
      '１１９９９９９８８８８', // largura total
      '١١٩٩٩٩٨٨٨٨', // arabe-indico
      '११९९९९८८८८', // devanagari
      '12345678', // 8 seguidos
      '1️⃣1️⃣9️⃣9️⃣9️⃣9️⃣9️⃣9️⃣', // keycaps (8)
      '11­99999­8888', // soft hyphen
      '11ㅤ99999ㅤ8888', // Hangul filler
      '1​1​9​9​9​9​8​8​8​8',
      'um um nove nove nove nove nove', // 7 numeros por extenso
      'Zero Onze nove nove oito oito sete sete seis seis', // 7+ palavras-numero (acentos e caixa)
    ]) {
      assert.equal(detectContactInfo(text), 'PHONE', text.replace(/[^\x20-\x7E]/g, '?'));
    }
  });

  it('contato: ~30 frases naturais em portugues NAO sao bloqueadas (falso positivo medido)', () => {
    const natural = [
      'Boa noite, pessoal! 🎉',
      'treino às 19h30 na quadra 3, valeu mestre!',
      'dia 10/12 tem roda aberta',
      'dia 10/12/2026 tem batizado',
      'R$ 150,00 a mensalidade',
      'R$ 1.500,00 no total',
      'turma 2024 formada',
      'tem 3 lugares no carro',
      'o link https não abriu aqui',
      'chego às 18:30 e saio às 21:00',
      'são 12 alunos e 4 professores',
      'a roda começa 7h30 e vai até 10h',
      'quem leva o berimbau e o pandeiro?',
      'obrigado, até sábado :)',
      'cordão amarelo 2 pontas',
      'dia 15 de dezembro de 2026',
      'preciso de 2 vagas pra sábado',
      'tem um ponto com certeza hoje',
      'o ponto com mais votos ganha',
      '2026-11-28',
      'me avisa quando chegar, ok?',
      'bora treinar 😂😂',
      'apelido: Zé do Berimbau',
      'sala 12, andar 3',
      'meio-dia e meia na quinta-feira',
      'um, dois, três, quatro: vamos de novo!',
      'ok.Bora treinar',
      'fim.Axé',
      'São 8 da noite. Com certeza chego cedo.',
      'Mestre, 2 perguntas: 1) horário 2) valor?',
      'ginga, au, meia-lua... 1 2 3 4!',
      '5 de 10 alunos vieram, 2 faltaram, 3 justificaram',
      'versão 1.5 do app abriu bem',
      'é só às 19h, quarta 15/12, e quinta 16/12',
    ];
    assert.ok(natural.length >= 30);
    const blocked = natural.filter((text) => detectContactInfo(text) !== null);
    assert.deepEqual(blocked, [], 'frases naturais bloqueadas');
  });

  it('contato: falso positivo CONHECIDO e documentado (9+ digitos soltos numa lista de precos)', () => {
    assert.equal(detectContactInfo('R$ 150,00 - 2024'), 'PHONE');
  });

  it('contato: caracteres invisiveis no meio nao escondem o telefone', () => {
    assert.equal(detectContactInfo('1​1​9​9​9​9​8​8​8​8'), 'PHONE');
  });

  it('contato: so quem modera (MESTRE/PROFESSOR/INSTRUTOR) e isento; MONITOR, ALUNO e RESPONSAVEL seguem a regra', () => {
    for (const r of [OrgRole.MESTRE, OrgRole.PROFESSOR, OrgRole.INSTRUTOR]) assert.equal(isContactExempt(r), true, r);
    for (const r of [OrgRole.MONITOR, OrgRole.ALUNO, OrgRole.RESPONSAVEL]) assert.equal(isContactExempt(r), false, r);
    assert.equal(isContactExempt(undefined), false);
    assert.equal(isChatStaff(OrgRole.MONITOR), true, 'MONITOR continua isento so do slow mode');
  });

  it('nome exibido: invisiveis, marcas bidi e tags Unicode saem do apelido/nome (texto puro)', () => {
    assert.equal(chatDisplayName('a؜b⁦c⁪d\u{E0041}e', null), 'abcde');
    assert.equal(chatDisplayName(null, 'Jo‮ao​ Silva'), 'Joao');
    assert.equal(chatDisplayName('‮⁦', 'Maria Souza'), 'Maria', 'apelido so de invisiveis cai para o 1o nome');
    assert.equal(normalizeUserText('a؜b⁦c⁪d\u{E0041}e', false), 'abcde', 'a correcao esta no feed-text (INVISIBLE), vale para o feed tambem');
  });

  it('so emoji: 1 a 3 emojis (com variacao, tom de pele, ZWJ e espacos); texto ou 4+ nao', () => {
    for (const text of ['🎉', '😂😂', '🔥 🔥 🔥', '❤️', '👍🏽', '👨‍👩‍👧', '🥋🎶']) assert.equal(isEmojiOnly(text), true, text);
    for (const text of ['', 'oi', 'oi 🎉', '🎉🎉🎉🎉', '1', 'a🎉', '🎉 !']) assert.equal(isEmojiOnly(text), false, text);
    assert.equal(isEmojiOnly(null), false);
  });

  it('figurinha: builtin so com chave do catalogo; custom so com id inteiro positivo; resto invalido', () => {
    assert.deepEqual(parseStickerRef('builtin:berimbau'), { kind: 'builtin', key: 'berimbau' });
    assert.deepEqual(parseStickerRef('builtin:meia-lua'), { kind: 'builtin', key: 'meia-lua' });
    assert.deepEqual(parseStickerRef('custom:12'), { kind: 'custom', id: 12 });
    assert.deepEqual(parseStickerRef('custom:2147483647'), { kind: 'custom', id: 2147483647 });
    for (const bad of [
      'builtin:nao-existe', 'builtin:', 'builtin:BERIMBAU', 'custom:0', 'custom:012', 'custom:-1', 'custom:1.5', 'custom:abc', 'custom:2147483648',
      'custom:99999999999', 'berimbau', 'builtin:berimbau ', ' builtin:berimbau', 'builtin:berimbau\n', '', 'x:1', 'custom:1;DROP', null, undefined, 12, {}, ['custom:1'],
    ]) {
      assert.equal(parseStickerRef(bad), null, String(bad));
    }
    assert.equal(parseStickerRef(`custom:${'1'.repeat(80)}`), null);
  });

  it('catalogo embutido: 28 chaves (8 de capoeira + 20 emojis), unicas, em minusculas/hifen, iguais as do contrato', () => {
    assert.equal(BUILTIN_CAPOEIRA_STICKER_KEYS.length, 8);
    assert.equal(BUILTIN_EMOJI_STICKER_KEYS.length, 20);
    assert.equal(BUILTIN_STICKER_KEYS.length, 28);
    assert.equal(new Set(BUILTIN_STICKER_KEYS).size, 28);
    assert.ok(BUILTIN_STICKER_KEYS.every((k) => /^[a-z0-9-]{1,40}$/.test(k)));
    assert.deepEqual([...BUILTIN_CAPOEIRA_STICKER_KEYS], ['berimbau', 'pandeiro', 'atabaque', 'corda', 'roda', 'ginga', 'au', 'meia-lua']);
    assert.deepEqual(
      [...BUILTIN_EMOJI_STICKER_KEYS],
      ['palmas', 'fogo', 'coracao', 'risada', 'forca', 'parabens', 'festa', 'trofeu', 'estrela', 'joia', 'uau', 'tchau', 'bora', 'axe', 'saudade', 'pensando', 'choro', 'legal', 'oss', 'vitoria'],
    );
    assert.equal(isBuiltinStickerKey('axe'), true);
    assert.equal(isBuiltinStickerKey('__proto__'), false);
    assert.equal(isBuiltinStickerKey('constructor'), false);
  });

  it('reacoes: conjunto fixo de 6; com ou sem U+FE0F vira o canonico; o resto e recusado', () => {
    assert.deepEqual([...CHAT_REACTIONS], ['👍', '❤️', '😂', '🔥', '👏', '😮']);
    assert.equal(canonicalReaction('❤'), '❤️');
    assert.equal(canonicalReaction('❤️'), '❤️');
    assert.equal(canonicalReaction('👍'), '👍');
    for (const bad of ['😭', '', 'a', '👍👍', '👍🏽', '💩', null, undefined, 5, '❤️❤️', ' 👍']) assert.equal(canonicalReaction(bad), null, String(bad));
  });

  it('ETag fraca: formato W/"<ms>-<id>", grupo vazio W/"0-0"; If-None-Match casa fraco/forte, lista e *', () => {
    const etag = chatEtag(new Date(1_700_000_000_123), 42);
    assert.equal(etag, 'W/"1700000000123-42"');
    assert.equal(chatEtag(null, null), 'W/"0-0"');
    assert.equal(chatEtag(undefined, undefined), 'W/"0-0"');
    assert.equal(etagMatches(etag, etag), true);
    assert.equal(etagMatches('"1700000000123-42"', etag), true, 'sem o W/ (comparacao fraca)');
    assert.equal(etagMatches('W/"1,x", W/"1700000000123-42"', etag), true, 'lista');
    assert.equal(etagMatches('*', etag), true);
    assert.equal(etagMatches('W/"1700000000124-42"', etag), false, 'updatedAt mudou');
    assert.equal(etagMatches('W/"1700000000123-43"', etag), false, 'id mudou');
    assert.equal(etagMatches(undefined, etag), false);
    assert.equal(etagMatches('', etag), false);
  });

  it('cursor de id: so inteiro positivo em texto, sem zeros a esquerda, ate 2147483647', () => {
    assert.equal(parseIdCursor('1'), 1);
    assert.equal(parseIdCursor('1042'), 1042);
    assert.equal(parseIdCursor('2147483647'), 2147483647);
    for (const bad of ['0', '-1', '01', '1.5', 'abc', '', '2147483648', '99999999999', ' 5', '5 ', '5;', undefined, null, 5]) {
      assert.equal(parseIdCursor(bad), null, String(bad));
    }
  });

  it('nome exibido: apelido, senao o primeiro nome; nunca o sobrenome; vazio = Participante', () => {
    assert.equal(chatDisplayName('Dani', 'Daniela Souza Lima'), 'Dani');
    assert.equal(chatDisplayName('  Boa   Vida ', 'X Y'), 'Boa Vida');
    assert.equal(chatDisplayName(null, 'Daniela Souza Lima'), 'Daniela');
    assert.equal(chatDisplayName('', '  Joao   da Silva'), 'Joao');
    assert.equal(chatDisplayName(undefined, undefined), 'Participante');
    assert.equal(chatDisplayName(null, '   '), 'Participante');
    assert.equal(chatDisplayName('x'.repeat(100), null).length, 40);
    // nunca o nome completo
    assert.ok(!chatDisplayName(null, 'Daniela Souza Lima').includes('Souza'));
    // a ficha (Person) vence o login; sem ficha usa o nome do login
    assert.deepEqual(authorInfo({ id: 1, name: 'Maria Aparecida Santos', photo: '/api/uploads/a.webp', person: null }), { name: 'Maria', photo: '/api/uploads/a.webp' });
    assert.deepEqual(
      authorInfo({ id: 1, name: 'Maria Aparecida Santos', photo: '/api/uploads/a.webp', person: { name: 'Maria Aparecida Santos', nickname: 'Cida', photo: '/api/uploads/b.webp' } }),
      { name: 'Cida', photo: '/api/uploads/b.webp' },
    );
  });

  it('rotulo do papel: Mestre/Professor/Instrutor/Monitor/Aluno; responsavel e desconhecido = null', () => {
    assert.equal(chatRoleLabel(OrgRole.MESTRE), 'Mestre');
    assert.equal(chatRoleLabel(OrgRole.PROFESSOR), 'Professor');
    assert.equal(chatRoleLabel(OrgRole.INSTRUTOR), 'Instrutor');
    assert.equal(chatRoleLabel(OrgRole.MONITOR), 'Monitor');
    assert.equal(chatRoleLabel(OrgRole.ALUNO), 'Aluno');
    assert.equal(chatRoleLabel(OrgRole.RESPONSAVEL), null);
    assert.equal(chatRoleLabel(null), null);
    assert.equal(chatRoleLabel(undefined), null);
  });

  it('papeis: moderam MESTRE/PROFESSOR/INSTRUTOR; equipe inclui MONITOR; aluno e responsavel nao', () => {
    for (const r of [OrgRole.MESTRE, OrgRole.PROFESSOR, OrgRole.INSTRUTOR]) assert.equal(isChatModerator(r), true, r);
    for (const r of [OrgRole.MONITOR, OrgRole.ALUNO, OrgRole.RESPONSAVEL]) assert.equal(isChatModerator(r), false, r);
    for (const r of [OrgRole.MESTRE, OrgRole.PROFESSOR, OrgRole.INSTRUTOR, OrgRole.MONITOR]) assert.equal(isChatStaff(r), true, r);
    for (const r of [OrgRole.ALUNO, OrgRole.RESPONSAVEL]) assert.equal(isChatStaff(r), false, r);
    assert.equal(isChatModerator(undefined), false);
  });

  it('hierarquia: MESTRE modera todos; PROFESSOR/INSTRUTOR so quem nao e MESTRE/PROFESSOR/INSTRUTOR; demais ninguem', () => {
    const all = [OrgRole.MESTRE, OrgRole.PROFESSOR, OrgRole.INSTRUTOR, OrgRole.MONITOR, OrgRole.ALUNO, OrgRole.RESPONSAVEL];
    for (const t of all) assert.equal(canModerateRole(OrgRole.MESTRE, t), true, `MESTRE->${t}`);
    for (const actor of [OrgRole.PROFESSOR, OrgRole.INSTRUTOR]) {
      for (const t of [OrgRole.MESTRE, OrgRole.PROFESSOR, OrgRole.INSTRUTOR]) assert.equal(canModerateRole(actor, t), false, `${actor}->${t}`);
      for (const t of [OrgRole.MONITOR, OrgRole.ALUNO, OrgRole.RESPONSAVEL]) assert.equal(canModerateRole(actor, t), true, `${actor}->${t}`);
      assert.equal(canModerateRole(actor, null), true, 'quem ja saiu do grupo');
      assert.equal(canModerateRole(actor, undefined), true);
    }
    for (const actor of [OrgRole.MONITOR, OrgRole.ALUNO, OrgRole.RESPONSAVEL]) {
      for (const t of all) assert.equal(canModerateRole(actor, t), false, `${actor}->${t}`);
    }
  });

  it('desfazer: o que o MESTRE fez so o MESTRE desfaz; o resto, qualquer moderador; nao moderador nunca', () => {
    assert.equal(canUndoModerationBy(OrgRole.MESTRE, OrgRole.MESTRE), true);
    assert.equal(canUndoModerationBy(OrgRole.PROFESSOR, OrgRole.MESTRE), false);
    assert.equal(canUndoModerationBy(OrgRole.INSTRUTOR, OrgRole.MESTRE), false);
    assert.equal(canUndoModerationBy(OrgRole.PROFESSOR, OrgRole.PROFESSOR), true);
    assert.equal(canUndoModerationBy(OrgRole.PROFESSOR, OrgRole.INSTRUTOR), true);
    assert.equal(canUndoModerationBy(OrgRole.PROFESSOR, null), true);
    assert.equal(canUndoModerationBy(OrgRole.PROFESSOR, undefined), true);
    assert.equal(canUndoModerationBy(OrgRole.ALUNO, OrgRole.PROFESSOR), false);
    assert.equal(canUndoModerationBy(OrgRole.MONITOR, null), false);
  });

  it('codigos de erro: todos unicos, prefixados com CHAT_ e iguais a propria chave', () => {
    const entries = Object.entries(ChatErrorCode);
    assert.equal(new Set(Object.values(ChatErrorCode)).size, entries.length);
    for (const [key, value] of entries) {
      assert.equal(key, value);
      assert.match(value, /^CHAT_[A-Z_]+$/);
    }
    for (const code of ['CHAT_DISABLED', 'CHAT_READ_ONLY', 'CHAT_MUTED', 'CHAT_SLOW_MODE', 'CHAT_DUPLICATE', 'CHAT_CONTACT_INFO', 'CHAT_BLOCKED_WORD', 'CHAT_VALIDATION',
      'CHAT_NOT_FOUND', 'CHAT_MODERATION_NOT_ALLOWED', 'CHAT_INVALID_CURSOR', 'CHAT_STICKER_LIMIT']) {
      assert.ok(Object.values(ChatErrorCode).includes(code as never), code);
    }
  });

  it('retencao: CHAT_PURGE padrao ON; dry-run e off reconhecidos; aviso no boot so fora de on', () => {
    assert.equal(chatPurgeMode({}), 'on');
    assert.equal(chatPurgeMode({ CHAT_PURGE: '' }), 'on');
    assert.equal(chatPurgeMode({ CHAT_PURGE: 'on' }), 'on');
    assert.equal(chatPurgeMode({ CHAT_PURGE: 'true' }), 'on');
    assert.equal(chatPurgeMode({ CHAT_PURGE: 'lixo' }), 'on');
    assert.equal(chatPurgeMode({ CHAT_PURGE: ' DRY-RUN ' }), 'dry-run');
    for (const off of ['false', 'off', '0', 'FALSE']) assert.equal(chatPurgeMode({ CHAT_PURGE: off }), 'off', off);
    assert.deepEqual(chatPurgeBootWarnings({}), []);
    assert.deepEqual(chatPurgeBootWarnings({ CHAT_PURGE: 'on' }), []);
    assert.equal(chatPurgeBootWarnings({ CHAT_PURGE: 'dry-run' }).length, 1);
    assert.match(chatPurgeBootWarnings({ CHAT_PURGE: 'off' })[0], /CHAT_PURGE=off.*NÃO expiram em 90 dias/);
  });

  it('retencao: 90 dias (mensagens) e 365 (denuncias) por padrao; valor invalido ou <= 0 volta ao padrao', () => {
    assert.equal(chatRetentionDays({}), 90);
    assert.equal(chatRetentionDays({ CHAT_RETENTION_DAYS: '30' }), 30);
    for (const bad of ['0', '-5', 'abc', '1.5', '']) assert.equal(chatRetentionDays({ CHAT_RETENTION_DAYS: bad }), 90, bad);
    assert.equal(chatReportRetentionDays({}), 365);
    assert.equal(chatReportRetentionDays({ CHAT_REPORT_RETENTION_DAYS: '730' }), 730);
    for (const bad of ['0', '-5', 'abc']) assert.equal(chatReportRetentionDays({ CHAT_REPORT_RETENTION_DAYS: bad }), 365, bad);
  });

  it('o @Cron da retencao esta no JobsModule e no agendador real: diario 03:40 America/Sao_Paulo', async () => {
    assert.equal(CHAT_PURGE_CRON_EXPRESSION, '40 3 * * *');
    assert.ok((Reflect.getMetadata('providers', JobsModule) as unknown[]).includes(ChatPurgeCronService), 'registrado no JobsModule');
    const moduleRef = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [ChatPurgeCronService, { provide: PrismaService, useValue: {} }, { provide: AuditService, useValue: {} }, { provide: UploadReaper, useValue: {} }],
    }).compile();
    try {
      await moduleRef.init();
      const job = moduleRef.get(SchedulerRegistry).getCronJob(CHAT_PURGE_CRON_NAME);
      assert.equal(job.cronTime.source, '40 3 * * *');
      assert.equal(job.cronTime.timeZone, CHAT_PURGE_CRON_TIMEZONE);
      assert.equal(CHAT_PURGE_CRON_TIMEZONE, 'America/Sao_Paulo');
      const next = job.nextDate().setZone('America/Sao_Paulo');
      assert.deepEqual([next.hour, next.minute], [3, 40]);
    } finally {
      await moduleRef.close();
    }
  });

  it('figurinha do grupo: peso final maximo 150 KB (CHAT_STICKER_MAX_KB ajusta; invalido volta a 150)', () => {
    assert.equal(chatStickerMaxBytes({}), 150 * 1024);
    assert.equal(chatStickerMaxBytes({ CHAT_STICKER_MAX_KB: '200' }), 200 * 1024);
    assert.equal(chatStickerMaxBytes({ CHAT_STICKER_MAX_KB: '0' }), 150 * 1024);
    assert.equal(chatStickerMaxBytes({ CHAT_STICKER_MAX_KB: 'x' }), 150 * 1024);
  });
});
