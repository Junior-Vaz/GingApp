import { ExecutionContext } from '@nestjs/common';

/** Limite lido a cada pedido (os e2e trocam a env). Valor ausente/invalido/<= 0 = padrao. */
export const envNumber = (name: string, fallback: number): number => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * Limite por USUÁRIO (UserThrottlerGuard, depois do login) e um teto mais alto por IP no guard global (antes do login: a equipe atrás do
 * mesmo Wi-Fi não se bloqueia). `ctx.user` só existe no guard por usuário. Uso: `@Throttle(perUserOrIp(...))` + `@UseGuards(UserThrottlerGuard)`.
 */
export const perUserOrIp = (userEnv: string, userDefault: number, ipEnv: string, ipDefault: number) => ({
  default: {
    ttl: 60_000,
    limit: (ctx: ExecutionContext): number =>
      ctx.switchToHttp().getRequest<{ user?: unknown }>().user ? envNumber(userEnv, userDefault) : envNumber(ipEnv, ipDefault),
  },
});
