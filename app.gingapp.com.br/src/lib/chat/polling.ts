import { isOffline, isPageHidden } from "@/lib/chaveamento/page-state";

/* ---------------------------------------------------------------------------------------------
 * Polling leve do chat (contrato §6), sem React e testável com timers falsos.
 *   - modal aberto, aba visível: a cada `intervalMs` (4 s); 60 s sem novidade -> `idleMs` (8 s); algo novo/envio -> 4 s;
 *   - aba oculta ou aparelho offline: PARA (sem timer e sem rede); ao voltar faz uma busca imediata;
 *   - modal fechado: outra instância só com o contador de não lidas, a cada `badgeMs` (45 s);
 *   - nunca acumula timers (um único `setTimeout` por vez) e `stop()` limpa tudo.
 * Uma falha de rede recua de forma exponencial (até 30 s) e volta ao normal no primeiro sucesso.
 * ------------------------------------------------------------------------------------------- */

export type PollOutcome = "changed" | "unchanged" | "error";

export const IDLE_AFTER_MS = 60_000;
export const POLL_BACKOFF_MAX_MS = 30_000;

/** Espera depois de `failures` falhas seguidas (0 = intervalo normal): base, 2x, 4x... até o teto. */
export function failureDelay(baseMs: number, failures: number, maxMs: number = POLL_BACKOFF_MAX_MS): number {
  if (failures <= 0) return baseMs;
  return Math.min(Math.max(maxMs, baseMs), baseMs * 2 ** Math.min(failures, 10));
}

export interface PollerOptions {
  /** Uma consulta. Recebe um `AbortSignal` (abortado ao parar/ocultar). Rejeição conta como `error`. */
  task: (signal: AbortSignal) => Promise<PollOutcome>;
  /** Intervalo normal. */
  intervalMs: number;
  /** Intervalo depois de `idleAfterMs` sem novidade (omitido = sem modo ocioso, como o contador de não lidas). */
  idleMs?: number;
  idleAfterMs?: number;
  /** Chamado quando passa a falhar/voltar (para a faixa "Sem conexão"). */
  onFailing?: (failing: boolean) => void;
  now?: () => number;
}

export class Poller {
  private stopped = true;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private controller: AbortController | null = null;
  private running = false;
  private rerun = false;
  private failures = 0;
  private lastChangeAt = 0;
  private hidden = false;
  private offline = false;
  private listening = false;
  private failing = false;

  constructor(private readonly options: PollerOptions) {}

  private now(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  private get idle(): boolean {
    return this.hidden || this.offline;
  }

  /** Liga e consulta já (se a aba está visível e há rede). */
  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.running = false;
    this.failures = 0;
    this.lastChangeAt = this.now();
    this.hidden = isPageHidden();
    this.offline = isOffline();
    this.listen();
    if (!this.idle) void this.run();
  }

  stop(): void {
    this.stopped = true;
    this.unlisten();
    this.clearTimer();
    this.controller?.abort();
    this.controller = null;
    this.rerun = false;
  }

  /** Algo aconteceu agora (ex.: acabei de enviar): volta ao intervalo curto e consulta já. */
  kick(): void {
    if (this.stopped) return;
    this.lastChangeAt = this.now();
    if (this.idle) return;
    if (this.running) {
      this.rerun = true;
      return;
    }
    void this.run();
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.clearTimer();
    if (this.stopped || this.idle) return;
    const { intervalMs, idleMs, idleAfterMs = IDLE_AFTER_MS } = this.options;
    let delay = intervalMs;
    if (this.failures > 0) delay = failureDelay(intervalMs, this.failures);
    else if (idleMs !== undefined && this.now() - this.lastChangeAt >= idleAfterMs) delay = idleMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delay);
  }

  private setFailing(failing: boolean): void {
    if (this.failing === failing) return;
    this.failing = failing;
    this.options.onFailing?.(failing);
  }

  private async run(): Promise<void> {
    if (this.stopped || this.idle || this.running) return;
    this.clearTimer();
    this.running = true;
    const controller = new AbortController();
    this.controller = controller;
    let outcome: PollOutcome;
    try {
      outcome = await this.options.task(controller.signal);
    } catch {
      outcome = "error";
    }
    // Consulta abortada (parou/aba oculta): quem abortou já cuidou do estado; não pode mexer no de uma consulta NOVA.
    if (controller.signal.aborted || this.stopped) return;
    this.running = false;
    if (outcome === "error") {
      this.failures += 1;
      this.setFailing(true);
    } else {
      this.failures = 0;
      this.setFailing(false);
      if (outcome === "changed") this.lastChangeAt = this.now();
    }
    if (this.rerun) {
      this.rerun = false;
      void this.run();
      return;
    }
    this.schedule();
  }

  /* ---------- aba oculta e rede ---------- */

  private readonly onVisibility = (): void => {
    if (this.stopped) return;
    if (isPageHidden()) {
      if (this.hidden) return;
      this.hidden = true;
      this.pause();
      return;
    }
    if (!this.hidden) return;
    this.hidden = false;
    this.resume();
  };

  private readonly onOffline = (): void => {
    if (this.stopped || this.offline) return;
    this.offline = true;
    this.setFailing(true);
    this.pause();
  };

  private readonly onOnline = (): void => {
    if (this.stopped || !this.offline) return;
    this.offline = false;
    this.resume();
  };

  /** Para tudo: sem timer e sem requisição em voo. */
  private pause(): void {
    this.clearTimer();
    this.controller?.abort();
    this.controller = null;
    this.running = false;
    this.rerun = false;
  }

  /** Voltou ao primeiro plano/rede: uma busca imediata (304 se nada mudou). */
  private resume(): void {
    if (this.stopped || this.idle) return;
    this.failures = 0;
    this.lastChangeAt = this.now(); // a pessoa voltou: ritmo normal (4 s), não o ocioso
    this.pause();
    void this.run();
  }

  private listen(): void {
    if (this.listening || typeof document === "undefined" || typeof window === "undefined") return;
    this.listening = true;
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("offline", this.onOffline);
    window.addEventListener("online", this.onOnline);
  }

  private unlisten(): void {
    if (!this.listening) return;
    this.listening = false;
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("offline", this.onOffline);
    window.removeEventListener("online", this.onOnline);
  }
}
