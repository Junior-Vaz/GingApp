import { Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { resolveUploadsDir } from '../../../shared/uploads/uploads-dir';
import { resolveFeedMediaDir } from '../feed/feed-media-storage';
import {
  PrivateFileType,
  detectPrivateFileType,
  resolvePrivateUploadsDir,
  sanitizeImage,
} from '../registration-forms/private-storage';
import { resolveTournamentPhotosDir } from '../tournaments/tournament-photo-storage';

/**
 * Armazenamento PRIVADO do certificado ASSINADO (docs/CONTRATO_CERTIFICADOS_PREPARACAO.md secao 7). Modelo: anexos dos formularios
 * (registration-forms/private-storage.ts) e fotos do chaveamento (tournaments/tournament-photo-storage.ts).
 *  - diretorio: CERTIFICATE_SIGNED_DIR; padrao `<PRIVATE_UPLOADS_DIR>/certificates-signed` (subpasta que NAO casa `org-<n>`: a varredura
 *    dos anexos dos formularios so entra em `org-<n>` na raiz do diretorio privado). Nunca dentro de UPLOADS_DIR (servido em
 *    /api/uploads) — assertCertificateSignedDirSafe confere no boot;
 *  - chave relativa gerada aqui: `org-<n>/<uuid>.<pdf|jpg|png|webp>`; o nome do cliente nunca entra no caminho; arquivo 0600, flag `wx`;
 *  - tipo REAL pelos magic bytes (PDF, JPEG, PNG, WebP); o mimetype do cliente e ignorado. Imagem passa pelo sharp (sem EXIF/GPS, lado
 *    maior <= 2400); PDF nao e alterado. Imagem sem sharp disponivel = 503 (nada e gravado: o original poderia carregar GPS).
 */

/** Teto absoluto aceito por arquivo (CERT_SIGNED_MAX_MB; padrao 10 MB; valor invalido ou <= 0 cai no padrao). Lido a cada chamada. */
export function certificateSignedMaxBytes(env: NodeJS.ProcessEnv = process.env): number {
  const mb = Number(env.CERT_SIGNED_MAX_MB);
  return Math.floor((Number.isFinite(mb) && mb > 0 ? mb : 10) * 1024 * 1024);
}

/** Cota por grupo em bytes (CERT_SIGNED_QUOTA_MB; padrao 500; valor invalido ou <= 0 cai no padrao). */
export function certificateSignedQuotaBytes(env: NodeJS.ProcessEnv = process.env): number {
  const mb = Number(env.CERT_SIGNED_QUOTA_MB);
  return Math.floor((Number.isFinite(mb) && mb > 0 ? mb : 500) * 1024 * 1024);
}

/** Diretorio dos assinados. Lido a cada chamada (os testes trocam a env). */
export function resolveCertificateSignedDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.CERTIFICATE_SIGNED_DIR?.trim();
  if (configured) return path.resolve(configured);
  return path.join(resolvePrivateUploadsDir(env), 'certificates-signed');
}

/** Boot: diretorio fora do publico e diferente dos demais diretorios privados (formularios, feed, fotos do chaveamento). */
export function assertCertificateSignedDirSafe(env: NodeJS.ProcessEnv = process.env): void {
  const norm = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  const dir = norm(resolveCertificateSignedDir(env));
  const publicDir = norm(resolveUploadsDir());
  if (dir === publicDir || dir.startsWith(publicDir + path.sep)) {
    throw new Error('CERTIFICATE_SIGNED_DIR não pode ficar dentro de UPLOADS_DIR (os certificados assinados seriam públicos).');
  }
  const formsDir = norm(resolvePrivateUploadsDir(env));
  const rel = path.relative(formsDir, dir);
  if (dir === formsDir || /^org-\d/.test(rel.split(path.sep)[0] ?? '')) {
    throw new Error('CERTIFICATE_SIGNED_DIR não pode ser o diretório dos anexos dos formulários (PRIVATE_UPLOADS_DIR) nem uma pasta org-<n> dele.');
  }
  for (const other of [resolveFeedMediaDir(env), resolveTournamentPhotosDir(env)].map(norm)) {
    if (dir === other || dir.startsWith(other + path.sep) || other.startsWith(dir + path.sep)) {
      throw new Error('CERTIFICATE_SIGNED_DIR não pode ser igual, ancestral nem descendente dos diretórios do feed e das fotos do chaveamento.');
    }
  }
}

/** Chave gerada pelo servidor; qualquer outra forma e recusada (path traversal impossivel). */
export const SIGNED_STORAGE_KEY_REGEX = /^org-\d{1,10}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$/;

/** Caminho absoluto de uma chave, ou null se a chave nao for do formato gerado / escapar do diretorio. */
export function signedFilePath(storageKey: string, baseDir: string = resolveCertificateSignedDir()): string | null {
  if (!SIGNED_STORAGE_KEY_REGEX.test(storageKey)) return null;
  const base = path.resolve(baseDir);
  const full = path.resolve(base, ...storageKey.split('/'));
  return full.startsWith(base + path.sep) ? full : null;
}

export type SignedKind = 'pdf' | 'image';

export function signedKindOf(mime: string | null | undefined): SignedKind | null {
  if (!mime) return null;
  return mime === 'application/pdf' ? 'pdf' : mime.startsWith('image/') ? 'image' : null;
}

export type SignedProcessResult =
  | { ok: true; buffer: Buffer; type: PrivateFileType }
  | { ok: false; reason: 'TYPE' | 'DECODE' | 'UNAVAILABLE' };

/**
 * Valida (magic bytes) e prepara o arquivo para gravar: PDF intacto; imagem reprocessada pelo sharp (sem EXIF/GPS, lado maior
 * <= 2400, mesmo formato). `TYPE` = nao e PDF/JPEG/PNG/WebP (inclui .exe renomeado, SVG, HTML, GIF, ZIP); `DECODE` = a imagem
 * nao decodifica; `UNAVAILABLE` = sharp indisponivel (imagem nunca e gravada sem reprocessar).
 */
export async function processSignedFile(buffer: Buffer): Promise<SignedProcessResult> {
  const type = detectPrivateFileType(buffer);
  if (!type) return { ok: false, reason: 'TYPE' };
  if (type.mime === 'application/pdf') return { ok: true, buffer, type };
  const sanitized = await sanitizeImage(buffer, type);
  if (!sanitized) return { ok: false, reason: 'DECODE' };
  if (!sanitized.reprocessed) return { ok: false, reason: 'UNAVAILABLE' };
  return { ok: true, buffer: sanitized.buffer, type };
}

export interface StoredSignedFile {
  storageKey: string;
  sha256: string;
  sizeBytes: number;
  mime: string;
}

/** Grava o buffer (ja validado) com nome novo: `wx` (nunca sobrescreve) e 0600. */
export async function storeSignedFile(organizationId: number, buffer: Buffer, type: PrivateFileType): Promise<StoredSignedFile> {
  const storageKey = `org-${organizationId}/${randomUUID()}.${type.ext}`;
  const full = signedFilePath(storageKey);
  if (!full) throw new Error('Chave de armazenamento inválida.');
  await fs.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
  await fs.writeFile(full, buffer, { flag: 'wx', mode: 0o600 });
  return { storageKey, sha256: createHash('sha256').update(buffer).digest('hex'), sizeBytes: buffer.length, mime: type.mime };
}

/** Le o arquivo ou null se a chave for invalida / o arquivo nao existir. Nunca lanca por ENOENT. */
export async function readSignedFile(storageKey: string): Promise<Buffer | null> {
  const full = signedFilePath(storageKey);
  if (!full) return null;
  try {
    return await fs.readFile(full);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Apaga os arquivos (ignora vazios, chaves invalidas e inexistentes). Devolve quantos saiu. NUNCA lanca: falha de disco vira log
 * (a acao principal ja foi confirmada no banco). Chamar SEMPRE depois do commit.
 */
export async function deleteSignedFiles(
  keys: Iterable<string | null | undefined>,
  logger?: Logger,
  baseDir: string = resolveCertificateSignedDir(),
): Promise<number> {
  let deleted = 0;
  for (const key of new Set(keys)) {
    if (!key) continue;
    const full = signedFilePath(key, baseDir);
    if (!full) continue;
    try {
      await fs.unlink(full);
      deleted += 1;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger?.warn(`Não foi possível apagar um certificado assinado do disco: ${(error as Error).message}`);
      }
    }
  }
  return deleted;
}
