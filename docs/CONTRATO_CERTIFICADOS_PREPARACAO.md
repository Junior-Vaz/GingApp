# Contrato — Certificados: preparação em lote, liberação, ZIP, assinado, variáveis e fontes

Complementa `docs/CONTRATO_CERTIFICADOS_MODELOS.md` (que continua valendo; as listas de variáveis e fontes de lá passam a ser
as **deste documento** — atualizar §3 e §4 do contrato antigo para ficarem iguais, os testes de conformidade leem os dois).
Decisões do dono (2026-11-21): (1) campo novo **Nome completo** na ficha do aluno; (2) liberação **manual**, em lote ou
individual; (3) o arquivo **assinado substitui o gerado** no app do aluno.

Caso de uso: o grupo tem um batizado próximo, **pré-cria** os certificados de todos (rascunho), imprime, colhe as assinaturas,
**sobe o assinado**, e **depois do evento libera** para os alunos verem/baixarem no app. Pode baixar **todos em ZIP**.

## 1. Modelo de dados (migration `20261121000000_certificate_preparation`, escrita à mão, sem BOM)

`enum CertificateStatus { DRAFT RELEASED }`

`Certificate` ganha:
| Coluna | Tipo | Regra |
|---|---|---|
| `status` | `CertificateStatus` default `RELEASED` | linhas existentes = `RELEASED` (nada some do app) |
| `releasedAt` | `DateTime?` | linhas existentes = `COALESCE(issuedAt, createdAt)`; `null` em rascunho |
| `eventId` | `Int?` FK `Event` `onDelete: SetNull`, índice | evento de origem (batizado) |
| `fromLevelId` / `toLevelId` | `Int?` FK `GraduationLevel` `onDelete: SetNull` | corda atual e **corda que vai receber**, congeladas na criação |
| `signedStorageKey` | `String? @unique` | chave `org-<n>/<uuid>.<pdf|jpg|png|webp>` no armazenamento privado |
| `signedMime`, `signedBytes`, `signedSha256`, `signedAt`, `signedByUserId` | opcionais | metadados; `signedByUserId` só informativo (sem FK) |

`Student` ganha `nickname String?` (≤ 40) e `fullName String?` (≤ 120), **por grupo** (como `Student.name`), editáveis pela equipe.
Não há mudança em `Person`. LGPD: a anonimização do aluno zera os dois campos e **apaga os arquivos assinados** (ver §8).

## 2. Variáveis de texto (lista final — SSOT; painel e backend iguais)

`aluno`, `apelido`, `nomeCompleto`, `grupo`, `titulo`, `graduacao`, `cordaAtual`, `proximaCorda`, `evento`, `dataEvento`, `data`,
`dataExtenso`, `codigo`, `link`.

| Variável | Valor |
|---|---|
| `{aluno}` | `Student.name` (igual a hoje, lido ao vivo) |
| `{apelido}` | `Student.nickname` → senão `Person.nickname` → senão vazio |
| `{nomeCompleto}` | `Student.fullName` → senão `Student.name` |
| `{cordaAtual}` | nome do nível `fromLevelId` (vazio se não houver) |
| `{proximaCorda}` | nome do nível `toLevelId` (vazio se não houver) |
| `{evento}` | título do evento vinculado (vazio se não houver) |
| `{dataEvento}` | data do evento `dd/mm/aaaa` (vazio se não houver) |
| demais | iguais ao contrato antigo §3 |

O **PDF público** (QR, sem login) continua escondendo dados de graduação: `{graduacao}`, `{cordaAtual}`, `{proximaCorda}` saem
vazios nele (e só existe para certificado `RELEASED`, §4). Dados de exemplo da prévia: apelido "Maria", nomeCompleto "Maria da Silva
Santos", cordaAtual "Corda Verde", proximaCorda "Corda Verde e Amarela", evento "Batizado 2026", dataEvento = hoje.

**Próxima corda (cálculo, no backend)**: corda atual = `StudentGraduation` mais recente do aluno (`graduatedAt desc, id desc`).
Próxima = o nível do **mesmo** `graduationSystemId` com o menor `order` maior que o da atual. Aluno sem graduação: se o grupo tem
**um único** sistema de graduação, o nível de menor `order` dele; senão `null`. Sem próximo nível (já na última) = `null`.
Função pura `nextLevelFor(...)` testada; usada pelo `candidates` e pela criação em lote quando `toLevelId` não vem.

## 3. Fontes (`FontKey`) — lista final (18; as 6 atuais + 12 novas, todas OFL, subset latin do `@fontsource`, cobrem português)

| Chave | Família | bold | italic | Grupo no seletor |
|---|---|---|---|---|
| `helvetica` | Helvetica (embutida; rótulo "Padrão") | sim | sim | Sem serifa |
| `playfair` | Playfair Display | sim | sim | Serifa |
| `cinzel` | Cinzel | sim | não | Serifa |
| `lora` | Lora | sim | sim | Serifa |
| `montserrat` | Montserrat | sim | sim | Sem serifa |
| `greatvibes` | Great Vibes | não | não | Manuscrita |
| `cormorant` | Cormorant Garamond | sim | sim | Serifa |
| `ebgaramond` | EB Garamond | sim | sim | Serifa |
| `baskerville` | Libre Baskerville | sim | sim | Serifa |
| `merriweather` | Merriweather | sim | sim | Serifa |
| `cinzeldecorative` | Cinzel Decorative | sim | não | Destaque |
| `pinyon` | Pinyon Script | não | não | Manuscrita |
| `alexbrush` | Alex Brush | não | não | Manuscrita |
| `dancing` | Dancing Script | sim | não | Manuscrita |
| `parisienne` | Parisienne | não | não | Manuscrita |
| `poppins` | Poppins | sim | sim | Sem serifa |
| `oswald` | Oswald | sim | não | Destaque |
| `bebas` | Bebas Neue | não | não | Destaque |

Backend: `.woff` em `backend/assets/fonts/` (+ licença OFL de cada família), `FONT_KEYS`, `FONT_VARIANTS` e `FONT_FILES` atualizados;
fonte que falhar = Helvetica (já é assim). Painel: pacote `@fontsource/<família>` (importação dinâmica sob demanda, como hoje),
`FONTS` com `group`, seletor agrupado. Se algum pacote não existir com esse nome/peso, trocar por outra OFL equivalente **e
atualizar esta tabela e os testes** (não deixar divergir).

## 4. Rascunho × liberado (regra central)

`DRAFT` é invisível para quem não é equipe do grupo:
- `GET /certificates/me`, `GET /certificates/:id/pdf` (aluno/responsável), `GET /certificates/:id/signed` (aluno) → **somente `RELEASED`**; rascunho = 404 igual a inexistente.
- `GET /public/certificates/:code` e `:code/pdf` (QR) → 404 enquanto `DRAFT`.
- **Ranking** (+20 por certificado e conquistas), **passaporte** (contagem), **ficha compartilhada** (`person-ficha`) e **exportação de conta**: só `RELEASED`. `queueSync` (ranking) ao liberar, retirar liberação, criar já liberado e excluir.
- Equipe (`certificates:view`, com escopo de unidade) vê tudo e baixa o PDF gerado de rascunho (para imprimir e assinar; **sem marca d'água**).
- Certificado criado pelo `POST /certificates` de sempre continua nascendo `RELEASED` (comportamento atual), salvo `status: 'DRAFT'` no corpo (novo campo opcional).

## 5. Rotas novas / alteradas (todas sob `@RequireFeature('certificates')`; id de outro grupo = 404)

Permissões: ver/exportar = `certificates:view`; criar em lote = `certificates:create`; liberar/retirar, subir/remover assinado,
editar = `certificates:edit`. Escopo de unidade do professor vale em tudo. **Declarar as rotas estáticas ANTES de `/:id`.**

| Rota | Corpo / resposta |
|---|---|
| `GET /certificates/prepare/candidates?eventId=` **ou** `?studentIds=1,2,3` (≤ 100) | `{ event: {id,title,date,type}|null, items: Candidate[], levels: Level[] }` |
| `POST /certificates/bulk` | `{ title, eventId?, templateId?, issuedAt?, status?: 'DRAFT'|'RELEASED' (padrão DRAFT), items: [{ studentId, toLevelId?, studentGraduationId? }] }` (1..300) → 201 `{ created: [{id, studentId}], skipped: [{studentId, reason}] }` |
| `POST /certificates/release` | `{ ids: number[] }` **ou** `{ eventId: number }` (exatamente um) → 200 `{ released: number, skipped: number }` (só rascunhos; idempotente) |
| `POST /certificates/:id/release` | 200 certificado (idempotente) |
| `POST /certificates/:id/unrelease` | 200 certificado volta a `DRAFT` (`releasedAt=null`) |
| `GET /certificates/export?eventId=&status=&ids=1,2&versao=gerado|assinado` | `application/zip` (ver §6) |
| `POST /certificates/:id/signed` | multipart `file` → 200 certificado (ver §7) |
| `GET /certificates/:id/signed` | arquivo assinado (equipe com `view`; aluno só se `RELEASED`); 404 se não houver |
| `DELETE /certificates/:id/signed` | 204 |
| `GET /certificates` (alterada) | novos filtros `status`, `eventId`, `signed=true|false`; cada item ganha os campos do §5.1 |
| `GET /certificates/me` (alterada) | só `RELEASED`; ganha `hasSigned`, `signedKind` |
| `GET /certificates/:id/pdf` (alterada) | **aluno/responsável**: devolve o assinado se existir (`Content-Type` do arquivo, `Content-Disposition: attachment`), senão o gerado. **Equipe**: sempre o gerado |
| `PATCH /certificates/:id` (alterada) | aceita `toLevelId?` e `eventId?` só em `DRAFT` (senão 409 `CERTIFICATE_RELEASED`) |

`Candidate = { studentId, name, nickname|null, fullName|null, photo|null, participantStatus|null, currentLevel: Rope|null, suggestedNextLevel: Rope|null, existingCertificateId: number|null }`.
Com `eventId`: participantes **com `studentId`** (convidado sem aluno fica de fora), status ≠ `CANCELLED`/`DECLINED`, ordenados por nome;
`existingCertificateId` = certificado já criado para o mesmo `eventId` e aluno (a tela marca "já existe"). `Level = Rope & { graduationSystemId }`
(`Rope` = `{id,name,order,color,style,colors}` do contrato atual de corda).

### 5.1 Campos novos em cada item de leitura do certificado
`status`, `releasedAt`, `eventId`, `event: {id,title,date}|null`, `fromLevel: Rope|null`, `toLevel: Rope|null`, `hasSigned: boolean`,
`signedAt: string|null`, `signedKind: 'pdf'|'image'|null`. Nunca vazar `signedStorageKey`, `signedSha256`, `signedByUserId`, `layoutSnapshot`.

### 5.2 Erros
400 validação (mensagem em português); 404; 409 `CERTIFICATE_RELEASED` (editar rascunho-only), 409 `BULK_LIMIT` (> 300), 413
`SIGNED_FILE_TOO_LARGE`, 415 `SIGNED_FILE_UNSUPPORTED`, 409 `SIGNED_QUOTA_EXCEEDED`, 503 `PHOTO_PROCESSING_UNAVAILABLE`-like
**não se aplica** (PDF sem sharp; imagem de assinado sem sharp = 503 `SIGNED_PROCESSING_UNAVAILABLE`). Formato como o dos
modelos: `{ statusCode, error, code, message }`.

## 6. ZIP (`GET /certificates/export`)
- Seleção: `ids` (lista) **ou** filtros `eventId`/`status`; teto **300** certificados (acima = 409 `BULK_LIMIT`, sem gerar nada).
- `versao=gerado` (padrão): PDF gerado de cada um; `versao=assinado`: só os que têm assinado (os demais ficam de fora e entram no cabeçalho).
- Cabeçalhos: `Content-Type: application/zip`, `Content-Disposition: attachment; filename="certificados-<slug-do-evento|grupo>-<aaaa-mm-dd>.zip"`, `Cache-Control: no-store`, `X-Certificates-Included`, `X-Certificates-Skipped`.
- Nome de cada entrada: `<NNN>-<nome-do-aluno-slug>-<últimos-6-do-código>.<pdf|jpg|png|webp>` (ASCII, sem `/`, `..`, nem nomes repetidos).
- Geração **uma por vez** (memória limitada), lib `fflate` **declarada em `backend/package.json`** (hoje só transitiva), nível de compressão baixo (PDF não comprime).
- Limite de uso: 5/min por usuário (`CERT_EXPORT_THROTTLE_LIMIT`). Auditoria `CERTIFICATE_EXPORT` (sem nomes; só contagem e filtros).
- Falha ao gerar um item não derruba o ZIP: entra no `X-Certificates-Skipped` e é registrada no log.

## 7. Certificado assinado
- Aceita **PDF, JPEG, PNG ou WebP**, até **10 MB** (`CERT_SIGNED_MAX_MB`, padrão 10). Tipo pelos **magic bytes** (o mimetype do cliente é ignorado).
  Imagem passa por `sharp` (remove EXIF, lado maior ≤ 2400); PDF não é alterado. Armazenamento **privado** próprio:
  `CERTIFICATE_SIGNED_DIR` (padrão `<PRIVATE_UPLOADS_DIR>/certificates-signed`), arquivo `0600`, chave `org-<n>/<uuid>.<ext>`.
- Cota por grupo: `CERT_SIGNED_QUOTA_MB` (padrão 500), soma de `signedBytes`, verificada sob advisory lock (409 `SIGNED_QUOTA_EXCEEDED`).
- Reenviar **substitui** (o arquivo antigo é apagado **depois do commit**); `DELETE` apaga arquivo e metadados. Excluir o certificado
  apaga o arquivo. Nunca é servido por `/api/uploads` (público) — só pelas rotas autenticadas acima, com `nosniff`, `no-store`, CSP sandbox.
- Auditoria `CERTIFICATE_SIGNED_UPLOAD | CERTIFICATE_SIGNED_DELETE` (sem o conteúdo).
- A verificação pública (QR) **nunca** expõe o arquivo assinado.

## 8. Segurança, LGPD e multi-tenant
- Tudo filtra por `organizationId` do token; alunos/eventos/níveis/modelos de outro grupo no corpo = `skipped`/400, nunca vazam.
- Rascunho nunca aparece em nenhuma rota de aluno/pública nem em ranking/passaporte/ficha/exportação (§4); teste e2e adversarial
  percorre **todas** as consultas a `prisma.certificate` listadas no mapa (certificates.service, ranking.service, ranking-student,
  passport, person-ficha ×2, graduations (bloqueio de exclusão continua contando todos), account-export).
- Anonimização do aluno: `nickname`/`fullName` = `null` e **apagar os arquivos assinados** dos certificados dele (coluna zerada +
  arquivo removido após o commit; mesmo padrão `UploadReaper` das fotos).
- Exportação de conta (LGPD) passa a omitir `layoutSnapshot` e a chave do assinado; inclui `status`, `signedAt`.
- Rate limit do assinado: reutilizar o padrão do upload (20/min por usuário).
- Lote: transação única; auditoria `CERTIFICATE_BULK_CREATE` (contagem, evento), `CERTIFICATE_RELEASE`, `CERTIFICATE_UNRELEASE`.

## 9. Ficha do aluno (Apelido e Nome completo)
`POST/PATCH /students` aceitam `nickname?` (≤ 40) e `fullName?` (≤ 120), texto normalizado, `""` → `null`; as respostas de aluno
os devolvem. **Importação CSV** ganha as colunas "Apelido" e "Nome completo" (hoje "Apelido" cai em colunas ignoradas).
Painel: campos no formulário de aluno e na ficha. Não mexe em `Person` nem em `PATCH /people/me`.

## 10. Painel (resumo do comportamento)
- Lista: coluna **Situação** (Rascunho/Liberado), evento, corda que vai receber (corda desenhada), ícone "assinado"; filtros
  situação / evento / assinado; ações por linha: Liberar | Retirar liberação, Enviar assinado | Baixar assinado | Remover assinado.
- Barra de lote (com filtro de evento ativo): **Liberar todos do evento**, **Baixar todos (ZIP)** (geradas) e **ZIP dos assinados**,
  com confirmação mostrando a quantidade e aviso se passar de 300.
- Rota `/certificados/preparar`: escolhe o **evento** (ou adiciona alunos soltos), título, modelo, data; tabela de candidatos com
  checkbox, apelido/nome completo, corda atual, **corda que vai receber** (select, padrão = sugerida), "já existe" desabilitado;
  botão **Criar rascunhos**; resultado com criados/ignorados. Responsivo (cartões no celular).
- Editor de modelos: chips das variáveis novas (agrupadas), dados de exemplo, seletor de fonte agrupado (§3).
## 11. App (resumo)
`/certificates/me` já vem só com liberados; a seção "Meus certificados" mostra selo "Assinado" quando `hasSigned`; o botão de
baixar usa o `Content-Type` da resposta para escolher a extensão (`.pdf` ou imagem).

## 12. Notas do backend (decisões tomadas na implementação; o contrato acima continua valendo)
1. **`skipped[].reason` do lote** (vocabulário FIXO, o painel traduz): `ALREADY_EXISTS` (já existe certificado do aluno no evento **ou** aluno repetido na lista),
   `STUDENT_NOT_FOUND` (aluno inexistente, de outro grupo ou fora do escopo de unidade) e `LEVEL_INVALID` (corda `toLevelId` ou graduação `studentGraduationId`
   que não são do grupo/do aluno). Cada item traz também `message` (português). Evento ou modelo de outro grupo no corpo = 400 (lote inteiro).
2. **Modelo do lote**: sem `templateId`, usa o padrão do uso `BATIZADO` (evento do tipo BATIZADO), `EVENTO` (outro tipo de evento) ou `OUTRO` (sem evento); sem padrão = clássico.
3. **`POST /certificates` único** não preenche `fromLevelId`/`toLevelId`/`eventId` (só o lote e o PATCH em rascunho). Aceita `status` opcional (`DRAFT`); `null` = omitido.
4. **Ranking**: o ponto do certificado continua datado por `issuedAt ?? createdAt` (comportamento anterior); liberar/retirar/excluir disparam o recálculo (1º bloco de 20 alunos
   na hora, o resto em segundo plano). Rascunho nunca pontua.
5. **Rotas e permissões**: `prepare/candidates`, `export` = `certificates:view` (INSTRUTOR lê e exporta); lote = `create`; liberar/retirar/assinado = `edit`. PROFESSOR não tem
   `delete` em certificados (matriz) — `DELETE /certificates/:id` = 403 para ele, com ou sem escopo. `POST .../release`, `POST .../signed`, `POST /release` respondem 200; `POST /bulk` 201.
6. **ZIP**: vai para um arquivo temporário do sistema (`os.tmpdir()`, 0600, apagado ao fim da resposta) — nunca fica inteiro na memória; teto de 1 GiB somando os arquivos (o que
   passar entra em `X-Certificates-Skipped`). `X-Certificates-Skipped` é uma CONTAGEM. Nada para exportar (0 certificados, ou nenhum com assinado em `versao=assinado`) = **404
   `EXPORT_EMPTY`** (sem ZIP vazio). Compressão nível 1 nos gerados; assinados só são guardados. Limites por usuário/min: `CERT_EXPORT_THROTTLE_LIMIT` (5) e, por IP,
   `CERT_EXPORT_IP_THROTTLE_LIMIT` (60). CORS agora expõe `X-Certificates-Included`, `X-Certificates-Skipped` e `Content-Disposition`.
7. **Assinado**: `GET /certificates/:id/signed` e o `/pdf` do aluno respondem `Content-Disposition: attachment`, `Cache-Control: private, no-store`, `nosniff`, CSP sandbox, CORP same-origin.
   Teto de 10 MB (`CERT_SIGNED_MAX_MB`); como o nginx do painel/app corta o corpo em `10m` (multipart passa de 10 MB), **em produção use 9**. Arquivo ausente no disco: o aluno recebe o
   gerado e o `GET /signed` responde 404. Limites do envio: `CERT_SIGNED_THROTTLE_LIMIT` (20/usuário) e `CERT_SIGNED_IP_THROTTLE_LIMIT` (120/IP). Sem job de limpeza de órfãos (o arquivo
   novo é apagado se a transação falhar; sobra órfão só se o processo morrer entre gravar e confirmar) — pendência.
8. **Fontes**: os 12 pacotes existiam com os pesos da tabela (`@fontsource` 5.3.0); nada foi trocado. Os `.woff` + licenças OFL foram copiados para `backend/assets/fonts`.
   O contrato antigo (§3/§4) já estava igual e os testes conferem os dois documentos.
9. **Importação/exportação CSV de alunos**: linhas aceitam `nickname`/`fullName` (≤ 40/≤ 120; erro por linha); a exportação ganhou as colunas finais `Apelido;Nome completo`.
10. **Auditoria**: `CERTIFICATE_BULK_CREATE`, `CERTIFICATE_RELEASE`, `CERTIFICATE_UNRELEASE`, `CERTIFICATE_SIGNED_UPLOAD`, `CERTIFICATE_SIGNED_DELETE`, `CERTIFICATE_EXPORT` (só contagens/ids/filtros).
    Os rótulos em português dessas ações ficam em `admin.gingapp.com.br/src/utils/audit.ts` e `painel.../atividade-api.ts` (fora do escopo do backend) — pendência.
11. **Correções da revisão adversarial** (testes de regressão em `backend/test/certificates-preparation-review.e2e-spec.ts`, mais os casos novos no spec adversarial):
    - **ZIP e cliente que desiste**: o temporário é apagado no `close` da RESPOSTA (o `close` do read stream não chega com o pipe do Nest), a geração para no laço quando o
      cliente já saiu e o descritor é fechado antes do `unlink` (com tentativas, por causa do Windows). Erro no meio da geração também apaga o temporário.
    - **Excluir certificado × envio concorrente**: a exclusão é `DELETE ... RETURNING` e apaga do disco a chave que ELA removeu. Envio cujo certificado sumiu no meio = 404.
    - **Anonimização**: os assinados do aluno são zerados num único `UPDATE ... RETURNING` e é exatamente essa lista que sai do disco.
    - **Aluno anonimizado**: `POST /certificates/:id/signed` responde **409 `STUDENT_ANONYMIZED`** (conferido sob `FOR SHARE` na linha do aluno, dentro da transação do envio, então
      não corre contra a anonimização). Decisão: liberar/retirar a liberação e editar título seguem permitidos (não carregam dado pessoal; o aluno aparece como "Pessoa removida"),
      mas o lote trata aluno anonimizado como `STUDENT_NOT_FOUND`.
    - **PATCH de corda/evento só em rascunho**: o UPDATE leva `status = DRAFT` no WHERE; perder a corrida para uma liberação = 409 `CERTIFICATE_RELEASED`.
    - **PATCH `eventId`**: mesma regra do lote (um certificado por aluno e evento, qualquer título), sob o mesmo advisory lock do lote; duplicado = **409
      `CERTIFICATE_DUPLICATE_EVENT`** (o próprio certificado não conta). Sem índice único novo.
    - **Lote**: `toLevelId` precisa ser do mesmo sistema da corda atual do aluno (senão `LEVEL_INVALID`; sem graduação, qualquer corda do grupo) e o aluno é revalidado dentro da
      transação (`FOR SHARE`): removido/anonimizado em paralelo vira `STUDENT_NOT_FOUND` em `skipped`, nunca 500.
