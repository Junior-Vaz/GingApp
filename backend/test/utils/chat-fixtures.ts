import { INestApplication } from '@nestjs/common';
import { OrganizationType, OrgRole, PrismaClient, RecordStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { DEV_PASSWORD } from './list-helpers';

/** Dominio dos e-mails dos usuarios dos e2e do chat. */
export const CHAT_DOMAIN = '@e2e-chat.local';

/** Marcadores que NUNCA podem aparecer numa resposta do chat (sobrenome, e-mail, telefone, nascimento, documento de terceiros). */
export const LEAK = {
  phone: '11987654321',
  personPhone: '21977776666',
  personEmail: 'ficha.privada@e2e-chat-privado.local',
  birth: '1987-04-23',
  document: '123.456.789-00',
} as const;

export interface ChatUser {
  id: number;
  token: string;
  email: string;
  role: OrgRole;
  organizationId: number;
  fullName: string;
  nickname: string | null;
}

export interface NewUserOptions {
  fullName?: string;
  nickname?: string | null;
  photo?: string | null;
  /** false = sem ficha (Person): o nome vem do login. */
  person?: boolean;
}

/** Corpo de resposta para o JSON capturado (CHAT_CAPTURE_DIR): so grava quando a env aponta para uma pasta. */
export function capture(name: string, request: string, res: { status: number; headers?: Record<string, unknown>; body?: unknown }): void {
  const dir = process.env.CHAT_CAPTURE_DIR?.trim();
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const headers: Record<string, unknown> = {};
  for (const key of ['cache-control', 'vary']) if (res.headers?.[key] !== undefined) headers[key] = res.headers[key];
  // So a ETag do chat (janela ao vivo: W/"<ms>-<id>"); a ETag generica que o Express poe em todo JSON nao interessa ao app.
  const etag = res.headers?.etag;
  if (typeof etag === 'string' && /^W\/"\d+-\d+"$/.test(etag)) headers.etag = etag;
  const body = res.status === 304 ? null : (res.body ?? null);
  writeFileSync(join(dir, `${name}.json`), `${JSON.stringify({ request, status: res.status, headers, body }, null, 2)}\n`, 'utf8');
}

/**
 * Mundo de teste do chat: dois grupos (A e B) e usuarios PROPRIOS (dominio @e2e-chat.local), sem tocar no seed. `cleanup()` apaga tudo
 * (banco) e confere por consulta (2a via) que nada ficou.
 */
export class ChatWorld {
  readonly stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  orgA = 0;
  orgB = 0;
  readonly userIds: number[] = [];
  readonly personIds: number[] = [];
  private seq = 0;

  constructor(
    readonly app: INestApplication,
    readonly prisma: PrismaClient,
    private readonly label: string,
  ) {}

  http = () => request(this.app.getHttpServer());
  auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  get = (token: string, url: string) => this.http().get(url).set(this.auth(token));
  post = (token: string, url: string, body?: object) => this.http().post(url).set(this.auth(token)).send(body ?? {});
  put = (token: string, url: string, body?: object) => this.http().put(url).set(this.auth(token)).send(body ?? {});
  patch = (token: string, url: string, body?: object) => this.http().patch(url).set(this.auth(token)).send(body ?? {});
  del = (token: string, url: string) => this.http().delete(url).set(this.auth(token));

  /** Cria os 2 grupos: A com o chat no PADRAO do banco (ligado, slow mode 2 s) e B tambem. */
  async init(): Promise<void> {
    const mk = async (suffix: string) =>
      (
        await this.prisma.organization.create({
          data: { name: `E2E chat ${this.label} ${suffix} ${this.stamp}`, slug: `e2e-chat-${this.label}-${suffix}-${this.stamp}`, type: OrganizationType.GROUP, status: RecordStatus.ACTIVE },
        })
      ).id;
    this.orgA = await mk('a');
    this.orgB = await mk('b');
  }

  async user(org: number, role: OrgRole, tag: string, opts: NewUserOptions = {}): Promise<ChatUser> {
    const fullName = opts.fullName ?? `${tag[0].toUpperCase()}${tag.slice(1)} Sobrenome${tag}Secreto`;
    const email = `${tag}-${this.stamp}${CHAT_DOMAIN}`;
    const user = await this.prisma.user.create({
      data: { email, passwordHash: await bcrypt.hash(DEV_PASSWORD, 4), name: fullName, phone: LEAK.phone, photo: opts.photo ?? null, userType: 'MEMBER' },
    });
    this.userIds.push(user.id);
    await this.prisma.organizationUser.create({ data: { organizationId: org, userId: user.id, role, status: 'ACTIVE' } });
    const nickname = opts.nickname === undefined ? null : opts.nickname;
    if (opts.person !== false) {
      const person = await this.prisma.person.create({
        data: {
          gingappCode: `E2ECHAT-${this.stamp}-${++this.seq}`,
          name: fullName,
          nickname,
          birthDate: new Date('1987-04-23T00:00:00Z'),
          phone: LEAK.personPhone,
          email: LEAK.personEmail,
          userId: user.id,
        },
      });
      this.personIds.push(person.id);
    }
    const login = await this.http().post('/api/auth/login').send({ email, password: DEV_PASSWORD }).expect(200);
    return { id: user.id, token: login.body.accessToken as string, email, role, organizationId: org, fullName, nickname };
  }

  /** Mensagens direto no banco (sem passar pela API): `ageMinutes` envelhece o createdAt. */
  async seedMessages(org: number, authorUserId: number, count: number, prefix = 'msg', ageDays = 0): Promise<number[]> {
    const ids: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const row = await this.prisma.chatMessage.create({
        data: { organizationId: org, authorUserId, type: 'TEXT', body: `${prefix} ${i}`, createdAt: new Date(Date.now() - ageDays * 86_400_000 + i) },
      });
      ids.push(row.id);
    }
    return ids;
  }

  /** Limpa tudo do mundo e confere por consulta (2a via) que nada ficou no banco. Chame no after(). */
  async cleanup(): Promise<void> {
    const orgs = [this.orgA, this.orgB].filter(Boolean);
    const p = this.prisma;
    await p.chatReport.deleteMany({ where: { organizationId: { in: orgs } } });
    await p.chatMessage.deleteMany({ where: { organizationId: { in: orgs } } });
    await p.chatSticker.deleteMany({ where: { organizationId: { in: orgs } } });
    await p.auditLog.deleteMany({ where: { OR: [{ organizationId: { in: orgs } }, { userId: { in: this.userIds } }] } });
    await p.dataDeletionRequest.deleteMany({ where: { userId: { in: this.userIds } } });
    await p.notification.deleteMany({ where: { userId: { in: this.userIds } } });
    await p.upload.deleteMany({ where: { OR: [{ organizationId: { in: orgs } }, { userId: { in: this.userIds } }] } });
    await p.organizationUser.deleteMany({ where: { OR: [{ organizationId: { in: orgs } }, { userId: { in: this.userIds } }] } });
    await p.person.deleteMany({ where: { id: { in: this.personIds } } });
    await p.user.deleteMany({ where: { id: { in: this.userIds } } });
    await p.organization.deleteMany({ where: { id: { in: orgs } } });
    const left = await Promise.all([
      p.chatMessage.count({ where: { organizationId: { in: orgs } } }),
      p.chatReaction.count({ where: { userId: { in: this.userIds } } }),
      p.chatMute.count({ where: { organizationId: { in: orgs } } }),
      p.chatReadState.count({ where: { organizationId: { in: orgs } } }),
      p.chatReport.count({ where: { organizationId: { in: orgs } } }),
      p.chatSticker.count({ where: { organizationId: { in: orgs } } }),
      p.upload.count({ where: { organizationId: { in: orgs } } }),
      p.user.count({ where: { id: { in: this.userIds } } }),
      p.organization.count({ where: { id: { in: orgs } } }),
      p.person.count({ where: { id: { in: this.personIds } } }),
    ]);
    if (left.some((n) => n !== 0)) throw new Error(`limpeza do chat incompleta: ${JSON.stringify(left)}`);
  }
}
