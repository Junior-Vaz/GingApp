# Contrato — Relação de alunos em PDF (retrato)

Pedido do dono (2026-11-27): na tela de **Alunos**, poder **imprimir em PDF, em retrato, a relação dos alunos, bem bonita, com foto
de perfil e demais dados**. Gerado no **backend** (pdfkit, como os certificados): as fotos estão no disco do servidor, o PDF sai
igual em qualquer navegador e o volume não pesa no celular.

## 1. Rota

`GET /students/roster.pdf` (autenticada, `Content-Type: application/pdf`). **Declarar antes de `GET /students/:id`**
(mesmo cuidado de `GET /students/export.csv`, que mora em `student-transfer.controller.ts`; siga o padrão dele).

Permissão: a mesma do CSV de alunos (`students:view`, com o **escopo de unidade** do professor). ALUNO/RESPONSAVEL = 403.
Feature flag e demais guardas como no CSV.

Query (mesmos filtros da lista, sem paginação):
| Param | Valores | Padrão |
|---|---|---|
| `q`, `status`, `unitId`, `role`, `groupRoleId` | iguais a `GET /students` (`ListStudentsQueryDto`) | — |
| `layout` | `lista` (1 coluna, ~12 por página) \| `cartoes` (2 colunas, ~8 por página, foto maior) | `lista` |
| `fields` | lista separada por vírgula de: `apelido,corda,turma,unidade,situacao,idade,nascimento,telefone,email,responsavel` (a **foto** e o **nome** sempre saem, a menos de `foto=false`) | `apelido,corda,turma,situacao` |
| `foto` | `true` \| `false` | `true` |
| `titulo` | texto 1..80 (substitui "Relação de alunos") | "Relação de alunos" |

Ordem: sempre alfabética pelo nome (A-Z, sem diferenciar acento/caixa). Alunos **anonimizados** (`anonymizedAt`) ficam de fora.
Campo desconhecido em `fields`, `layout` inválido ou `titulo` fora do tamanho = 400. **Nunca** sai CPF/documento, nem em campo opcional.

Limites: máx. **1000** alunos por PDF (acima = 409 `{ code: 'ROSTER_LIMIT' }` com a contagem, sem gerar nada); lista vazia = 404
`{ code: 'ROSTER_EMPTY' }`. Throttle 6/min por usuário (`STUDENT_ROSTER_THROTTLE_LIMIT`) e por IP (`STUDENT_ROSTER_IP_THROTTLE_LIMIT`, 60),
documentados nos `.env` como as outras envs. Cabeçalhos: `Content-Disposition: attachment; filename="relacao-de-alunos-<slug-do-grupo>-<aaaa-mm-dd>.pdf"`
(slug ASCII, sem aspas/CRLF), `Cache-Control: no-store`, `X-Roster-Total: <n>`. CORS precisa expor `X-Roster-Total` (`main.ts`).
Auditoria `STUDENT_ROSTER_PDF` em `audit-actions.ts` (só contagem, filtros e campos; **nunca nomes**).

## 2. Visual (A4 retrato, 595 x 842 pt) — "bem bonito"

- **Cabeçalho da 1ª página**: faixa na cor de marca do painel (leia `painel.gingapp.com.br/src/styles.css`, token `--primary`; use o verde
  escuro com um detalhe laranja como nos certificados), logo do grupo à esquerda (só se for upload local do grupo, como no certificado; senão
  nome do grupo em tipografia de destaque), título grande, subtítulo com os filtros aplicados em português ("Situação: Ativos · Unidade: X · Busca: Y"),
  data/hora (America/Sao_Paulo) e total de alunos. Páginas seguintes: cabeçalho compacto.
- **Rodapé em toda página**: "Página X de Y", nome do grupo e "Gerado em dd/mm/aaaa hh:mm" (X de Y exige `bufferPages`).
- **Linha de aluno (`lista`)**: foto redonda (recorte circular, borda fina) à esquerda; nome em negrito; abaixo, apelido em itálico entre aspas se pedido;
  à direita colunas compactas conforme `fields`. Fundo zebrado suave, linha separadora fina, nunca corta uma linha entre páginas.
- **Cartão (`cartoes`)**: grade 2 colunas, cartão com cantos arredondados, foto maior (~64 pt), nome, apelido, corda, turma, situação em chip.
- **Foto**: `Student.photo` quando é upload local do grupo (`/api/uploads/<uuid>.<ext>`; leia como o certificado lê imagens, **só do diretório de uploads**, com teto de
  tamanho, nunca URL externa). pdfkit não lê WebP: converta com `sharp` para JPEG/PNG pequeno (≈ 160 px, qualidade ~80) **uma vez por foto**, em lotes limitados.
  Sem foto, arquivo ausente, URL externa ou erro = **círculo com as iniciais** (cor derivada do id, estável). Falha de foto NUNCA derruba o PDF.
- **Corda**: desenhe a corda do nível atual do aluno (último `StudentGraduation` por `graduatedAt desc, id desc`) como uma barra horizontal pequena
  respeitando `style` (`SOLID`, `SPLIT` listras, `BRAIDED` diagonais), `colors` e pontas (`tipStart`/`tipEnd`), com o nome do nível ao lado. Sem graduação = "—".
  Use as funções/contrato de corda existentes (`graduations/rope.ts`, `LEVEL_SELECT`, `withRope`); não reinvente.
- **Situação** em chip colorido (Ativo verde, Inativo cinza, Suspenso âmbar, ... conforme o enum `StudentStatus`; rótulos em português). **Idade** = anos completos
  hoje (data civil), `nascimento` = dd/mm/aaaa; ambos só se pedidos. **Turma** = turmas ativas do aluno, separadas por vírgula, truncadas com "…".
  **Responsável** = nome do 1º responsável (só para menores de 18) e telefone dele quando `telefone` também foi pedido.
- Fontes: só as já embutidas (Helvetica e as de `backend/assets/fonts`, p. ex. Montserrat para texto e Playfair/Cinzel para o título). Texto sempre quebra/trunca dentro da
  caixa (nome comprido, apelido com acento, emoji removido/substituído — sem caixinhas). Caracteres de controle removidos.
- Dados do usuário no PDF são texto puro (sem interpretar `{}` nem HTML).

## 3. Painel (`painel.gingapp.com.br`)

Em `modules/alunos/alunos-page.tsx`, ao lado de "Exportar CSV": botão **"Imprimir PDF"** (ícone `Printer`) que abre o diálogo **"Relação de alunos em PDF"**:
- resumo: "N alunos (filtros atuais: …)" (usa `list.total` e os filtros `status`, `unitId`, `groupRoleId`, busca); aviso e botões desabilitados se N > 1000; se N = 0 mensagem e botão desabilitado;
- **Modelo**: dois cartões selecionáveis com mini-prévia ("Lista" e "Cartões");
- **O que incluir**: caixas (Foto, Apelido, Corda, Turma, Unidade, Situação, Idade, Nascimento, Telefone, E-mail, Responsável) com os padrões do §1;
  aviso discreto "Dados de contato são pessoais (LGPD): imprima só o necessário" quando Telefone/E-mail/Responsável/Nascimento estiverem marcados;
- **Título** (opcional);
- botões **"Baixar PDF"** (blob autenticado `api.getBlob`, nome pelo `Content-Disposition` com fallback `relacao-de-alunos-<data>.pdf`) e **"Abrir para imprimir"**
  (abre a aba **no clique**, antes do `await`, e depois aponta para o blob; se o navegador bloquear, cai no download e avisa);
- erros por código/status em português (403, 404 `ROSTER_EMPTY`, 409 `ROSTER_LIMIT`, 429, rede); estado "Gerando…"; **lembra as últimas escolhas** em `localStorage` (try/catch);
- Respeita o papel: só aparece para quem já vê o "Exportar CSV". Responsivo (celular 320-390 px: diálogo rolável, alvos de 44 px, sem overflow horizontal).
- Os parâmetros enviados têm EXATAMENTE os nomes do §1 (`fields` em lista separada por vírgula, `foto=false` só quando desligada).

## 4. Testes e verificação
- Backend: e2e com permissão (ALUNO/RESPONSAVEL 403; INSTRUTOR/PROFESSOR com escopo), multi-tenant (outro grupo nunca aparece), filtros respeitados, anonimizado fora, 404/409, `fields`/`layout`/`titulo` inválidos = 400,
  ordem das rotas (`/students/roster.pdf` não cai em `/:id`), foto externa/ausente/corrompida não derruba, nenhum CPF no texto do PDF, campos opcionais só quando pedidos (use `test/utils/pdf-text.ts`), auditoria sem nomes, cabeçalhos. Unit: idade, slug, iniciais, chips.
- **Visual obrigatório**: gerar PDFs de amostra com ~30 alunos (nomes longos, acentos, sem foto, com foto, cordas SOLID/SPLIT/BRAIDED/com pontas, menor de idade) nos dois layouts e **renderizar as páginas em PNG** (ex.: `pdftoppm`, `mutool` ou `pdfjs-dist`) para olhar de verdade; corrigir o que estiver cortado/feio. Guardar os PNGs em `D:\tmp\roster-shots`.
- Painel: vitest do diálogo (padrões, avisos, parâmetros exatos, blob, abrir/baixar, erros por código, localStorage, limites) + captura visual do diálogo em 1280 e 390 px.

## 5. Notas do backend

Decisões tomadas na implementação (2026-11-27). Onde o contrato era ambíguo, valeu a opção mais segura. O painel deve seguir estes pontos.

1. **Onde mora**: `students/student-roster.controller.ts` (rota), `student-roster.service.ts` (dados + fotos), `student-roster-pdf.ts` (desenho pdfkit), `student-roster.ts`
   (funções puras: idade, slug, iniciais, chips, texto seguro, `fields`) e `dto/student-roster-query.dto.ts`. O controller é registrado ANTES do `StudentsController`
   (`/students/roster.pdf` nunca cai em `/:id`). O `where` é o mesmo `StudentsService.listWhere` da lista/CSV (organização, escopo de unidade, `status`/`unitId`/`role`/`groupRoleId`/`q`),
   mais `anonymizedAt: null`. Sem `@RequireFeature` (igual ao CSV). O `select` nunca lê `Student.document`.
2. **Parâmetros**: DTO estrito (`forbidNonWhitelisted`): `limit`, `offset`, `order` e qualquer outro nome = **400**. `fields` aceita lista com vírgula (ou o parâmetro repetido), sem
   diferenciar caixa/espaços, e ignora repetidos; `fields=` (vazio) = nenhum campo opcional (só foto + nome). A ordem das colunas no PDF é SEMPRE a canônica do contrato
   (`apelido, corda, turma, unidade, situacao, idade, nascimento, telefone, email, responsavel`), não a do pedido. `foto` só aceita `true`/`false`. `titulo` é normalizado
   (`normalizeUserText`) antes de medir 1..80; se só sobrar emoji/caracteres sem glifo, vale o título padrão.
3. **Erros**: `404 { statusCode, error, code: 'ROSTER_EMPTY', message }`; `409 { statusCode, error, code: 'ROSTER_LIMIT', message, total, max }` (a contagem é `total`); ambos
   antes de ler foto/gerar. Throttle por usuário (`STUDENT_ROSTER_THROTTLE_LIMIT`, 6/min) e por IP (`STUDENT_ROSTER_IP_THROTTLE_LIMIT`, 60/min), lidos a cada pedido; excedido = 429.
4. **Cabeçalhos**: `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="relacao-de-alunos-<slug>-<aaaa-mm-dd>.pdf"` (slug ASCII do `slug` do grupo, até 40
   caracteres; data de São Paulo), `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` (acréscimo) e `X-Roster-Total`. `main.ts` expõe `X-Roster-Total` (o
   `Content-Disposition` já era exposto pelos certificados).
5. **Auditoria `STUDENT_ROSTER_PDF`** (entidade `student`, só quando o PDF sai): `meta = { total, layout, fields, foto, status, unitId, role, groupRoleId, hasSearch, customTitle }`.
   Nunca grava nomes, o texto da busca nem o texto do título. Os rótulos da ação no painel/admin (`atividade-api.ts`, `audit.ts`) são do lado do painel.
6. **Ordem**: alfabética pelo nome em memória (`Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true })`, empate pelo id), porque a collation do banco pode ser "C" (Á depois de Z).
   Inclui as mesmas pessoas que a lista (por exemplo matrículas da equipe, `isStaff`), menos as anonimizadas.
7. **Idade e responsável**: idade = anos completos pela data civil de São Paulo (`ageOn`); nascimento ausente, no futuro ou > 120 anos = "—". "Menor" = idade < 18; **nascimento
   desconhecido NÃO é tratado como menor** (sem responsável). Responsável = o de menor `id` (cadastrado primeiro); o telefone dele só sai se `telefone` também foi pedido.
8. **Corda**: graduação mais recente (`graduatedAt desc, id desc`) de qualquer sistema, via `LEVEL_SELECT` + `withRope`; desenhada horizontal como o `RopeSwatch` do painel (SOLID cheia,
   SPLIT em faixas empilhadas, BRAIDED diagonal, pontas de 20% cada, brilho e contorno). Turmas = matrícula ACTIVE em turma ACTIVE, por nome.
9. **Foto/logo**: a foto só é lida do diretório de uploads (`UPLOAD_FILENAME_REGEX`, teto de 10 MB, tipo pelos magic bytes). Aceita `/api/uploads/<uuid>.<ext>` e também a URL absoluta
   do próprio backend que termina nesse caminho (mesma regra de `uploadFilenameOf`/logo do grupo); qualquer outra URL = iniciais. O sharp converte para **JPEG quadrado 160 px, qualidade 80,
   fundo branco, EXIF aplicado**, uma vez por arquivo, no máximo 8 por vez; sem sharp, ninguém ganha foto (todos iniciais). O logo vira PNG de até 320 px (transparência mantida) numa placa branca.
10. **Texto**: `pdfSafeText` = `normalizeUserText` + só os caracteres que as fontes embutidas (subset latin) desenham: ASCII, Latin-1, `œ Œ ı`, aspas/travessões/reticências, `•`, `€`, `™`. Letra fora disso
    tenta a forma sem acento (`Ł`→`L`, `Đ`→`D`, `Ž`→`Z`...); emoji, CJK, cirílico etc. SAEM (nunca viram caixinha). `{}` e HTML ficam literais. Sem ligadura `fi/fl` (o texto extraído do PDF não perde letras).
    O subtítulo nunca imprime uma busca com 6+ dígitos ("Busca: (número omitido)"): a lista pode ser buscada por documento/telefone, o PDF não leva CPF nem por aí.
11. **Layout**: lista = linha de 54 pt (~12 na 1ª página e ~13 nas demais); as colunas têm a largura do maior valor presente e, se não cabem ao lado do nome, passam a 2 fileiras em grade
    (com responsável + telefone a linha sobe para 68 pt). Cartões = grade de 2 colunas de altura uniforme conforme os campos: ~10 por página com os campos padrão (o contrato dizia "~8"; é aproximado).
    Sem foto e sem colunas a linha da lista fica baixa (32/40 pt).
12. **Testes**: `service.settings` (`maxStudents`, `fontsDir`, `uploadsDir`) é o ponto de injeção dos e2e (teto menor que 1000, Helvetica para o texto ficar legível, diretório de uploads temporário);
    a produção não mexe. Variáveis de limite nos `.env`/compose/`env-setup.ts` seguem o desenho de `CERT_EXPORT_THROTTLE_LIMIT`.
