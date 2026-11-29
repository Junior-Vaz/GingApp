import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDLE_AFTER_MS, POLL_BACKOFF_MAX_MS, Poller, failureDelay, type PollOutcome } from "@/lib/chat/polling";

/**
 * Polling do chat (contrato seção 6) com timers falsos: intervalo, modo ocioso após 60 s, aba oculta/offline,
 * backoff de falha e ausência de timers vazando.
 */

const OPEN = 4000;
const IDLE = 8000;

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}
function setOnline(online: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  window.dispatchEvent(new Event(online ? "online" : "offline"));
}

let pollers: Poller[] = [];
function make(task: (signal: AbortSignal) => Promise<PollOutcome>, extra: { onFailing?: (failing: boolean) => void; idle?: boolean } = {}) {
  const poller = new Poller({
    task,
    intervalMs: OPEN,
    ...(extra.idle === false ? {} : { idleMs: IDLE }),
    ...(extra.onFailing ? { onFailing: extra.onFailing } : {}),
  });
  pollers.push(poller);
  return poller;
}

/** Deixa as promessas pendentes resolverem sem avançar o relógio. */
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 28, 21, 0, 0));
  setVisibility("visible");
  setOnline(true);
});

afterEach(() => {
  pollers.forEach((poller) => poller.stop());
  pollers = [];
  vi.useRealTimers();
  setVisibility("visible");
  setOnline(true);
});

describe("failureDelay", () => {
  it("sem falhas = intervalo; depois dobra até o teto de 30 s", () => {
    expect(failureDelay(4000, 0)).toBe(4000);
    expect(failureDelay(4000, 1)).toBe(8000);
    expect(failureDelay(4000, 2)).toBe(16000);
    expect(failureDelay(4000, 3)).toBe(POLL_BACKOFF_MAX_MS);
    expect(failureDelay(4000, 50)).toBe(POLL_BACKOFF_MAX_MS);
  });
});

describe("Poller: intervalo e modo ocioso", () => {
  it("consulta já ao iniciar e depois a cada 4 s", async () => {
    const task = vi.fn(async () => "unchanged" as PollOutcome);
    make(task).start();
    await flush();
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3999);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(OPEN);
    expect(task).toHaveBeenCalledTimes(3);
  });

  it("60 s sem novidade passa a 8 s; uma novidade volta a 4 s", async () => {
    let outcome: PollOutcome = "unchanged";
    const task = vi.fn(async () => outcome);
    make(task).start();
    await flush();
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS); // consultas em 0, 4, ..., 60 s
    expect(task).toHaveBeenCalledTimes(16);
    await vi.advanceTimersByTimeAsync(OPEN); // t = 64 s: já no ritmo de 8 s, ainda não consultou
    expect(task).toHaveBeenCalledTimes(16);
    await vi.advanceTimersByTimeAsync(OPEN); // t = 68 s
    expect(task).toHaveBeenCalledTimes(17);
    await vi.advanceTimersByTimeAsync(IDLE); // t = 76 s
    expect(task).toHaveBeenCalledTimes(18);

    outcome = "changed"; // a consulta de t = 84 s traz novidade
    await vi.advanceTimersByTimeAsync(IDLE);
    expect(task).toHaveBeenCalledTimes(19);
    outcome = "unchanged";
    await vi.advanceTimersByTimeAsync(OPEN); // voltou ao ritmo de 4 s
    expect(task).toHaveBeenCalledTimes(20);
    await vi.advanceTimersByTimeAsync(OPEN);
    expect(task).toHaveBeenCalledTimes(21);
  });

  it("sem modo ocioso (contador de não lidas) o intervalo nunca muda", async () => {
    const task = vi.fn(async () => "unchanged" as PollOutcome);
    make(task, { idle: false }).start();
    await flush();
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS + 40_000); // 100 s
    expect(task).toHaveBeenCalledTimes(26); // 0, 4, ..., 100
  });

  it("kick (acabei de enviar) consulta já e volta ao ritmo de 4 s", async () => {
    const task = vi.fn(async () => "unchanged" as PollOutcome);
    const poller = make(task);
    poller.start();
    await flush();
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS + OPEN * 2 + 1000); // já ocioso
    const before = task.mock.calls.length;
    poller.kick();
    await flush();
    expect(task).toHaveBeenCalledTimes(before + 1);
    await vi.advanceTimersByTimeAsync(OPEN);
    expect(task).toHaveBeenCalledTimes(before + 2);
  });

  it("kick durante uma consulta em voo agenda UMA repetição, sem consultas em paralelo", async () => {
    let resolve: (value: PollOutcome) => void = () => {};
    let running = 0;
    let maxParallel = 0;
    const task = vi.fn(
      () =>
        new Promise<PollOutcome>((done) => {
          running += 1;
          maxParallel = Math.max(maxParallel, running);
          resolve = (value) => {
            running -= 1;
            done(value);
          };
        }),
    );
    const poller = make(task);
    poller.start();
    await flush();
    poller.kick();
    poller.kick();
    poller.kick();
    expect(task).toHaveBeenCalledTimes(1);
    resolve("unchanged");
    await flush();
    expect(task).toHaveBeenCalledTimes(2);
    resolve("unchanged");
    await flush();
    expect(maxParallel).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
  });
});

describe("Poller: aba oculta e offline", () => {
  it("aba oculta PARA tudo (sem timer e sem rede); ao voltar consulta na hora", async () => {
    const task = vi.fn(async () => "unchanged" as PollOutcome);
    make(task).start();
    await flush();
    await vi.advanceTimersByTimeAsync(OPEN);
    expect(task).toHaveBeenCalledTimes(2);

    setVisibility("hidden");
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(task).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);

    setVisibility("visible");
    await flush();
    expect(task).toHaveBeenCalledTimes(3); // imediata
    await vi.advanceTimersByTimeAsync(OPEN);
    expect(task).toHaveBeenCalledTimes(4);
  });

  it("iniciar com a aba oculta não consulta até ela ficar visível", async () => {
    setVisibility("hidden");
    const task = vi.fn(async () => "unchanged" as PollOutcome);
    make(task).start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(task).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    setVisibility("visible");
    await flush();
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("ocultar durante uma consulta em voo aborta o sinal e o resultado tardio não agenda nada", async () => {
    let signal: AbortSignal | undefined;
    let resolve: (value: PollOutcome) => void = () => {};
    const task = vi.fn((s: AbortSignal) => {
      signal = s;
      return new Promise<PollOutcome>((done) => {
        resolve = done;
      });
    });
    make(task).start();
    await flush();
    setVisibility("hidden");
    expect(signal?.aborted).toBe(true);
    resolve("changed");
    await flush();
    expect(vi.getTimerCount()).toBe(0);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("offline para; ao voltar a rede consulta na hora", async () => {
    const task = vi.fn(async () => "unchanged" as PollOutcome);
    const onFailing = vi.fn();
    make(task, { onFailing }).start();
    await flush();
    setOnline(false);
    expect(onFailing).toHaveBeenLastCalledWith(true);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(task).toHaveBeenCalledTimes(1);
    setOnline(true);
    await flush();
    expect(task).toHaveBeenCalledTimes(2);
    expect(onFailing).toHaveBeenLastCalledWith(false);
  });

  it("oculto-visível rápido: a consulta aborta e a nova não é atrapalhada pela antiga", async () => {
    const resolvers: Array<(value: PollOutcome) => void> = [];
    const task = vi.fn(
      () =>
        new Promise<PollOutcome>((done) => {
          resolvers.push(done);
        }),
    );
    make(task).start();
    await flush();
    setVisibility("hidden");
    setVisibility("visible");
    await flush();
    expect(task).toHaveBeenCalledTimes(2);
    resolvers[0]!("changed"); // a antiga (abortada) termina tarde
    await flush();
    resolvers[1]!("unchanged");
    await flush();
    expect(vi.getTimerCount()).toBe(1); // exatamente um timer agendado
    await vi.advanceTimersByTimeAsync(OPEN);
    expect(task).toHaveBeenCalledTimes(3);
  });
});

describe("Poller: falhas e limpeza", () => {
  it("falha recua 8 s, 16 s, 30 s (teto) e volta a 4 s no primeiro sucesso", async () => {
    let fail = true;
    const task = vi.fn(async (): Promise<PollOutcome> => {
      if (fail) throw new Error("sem rede");
      return "unchanged";
    });
    const onFailing = vi.fn();
    make(task, { onFailing }).start();
    await flush();
    expect(onFailing).toHaveBeenLastCalledWith(true);
    await vi.advanceTimersByTimeAsync(7999);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); // 8 s
    expect(task).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(15_999);
    expect(task).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1); // +16 s
    expect(task).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(task).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1); // +30 s (teto)
    expect(task).toHaveBeenCalledTimes(4);

    fail = false;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(task).toHaveBeenCalledTimes(5);
    expect(onFailing).toHaveBeenLastCalledWith(false);
    // O backoff acabou; como já faz mais de 60 s sem novidade, segue no ritmo ocioso (8 s), não no de 4 s.
    await vi.advanceTimersByTimeAsync(OPEN);
    expect(task).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(OPEN);
    expect(task).toHaveBeenCalledTimes(6);
  });

  it("stop limpa o timer, aborta a consulta e nada mais acontece", async () => {
    let signal: AbortSignal | undefined;
    const task = vi.fn(async (s: AbortSignal): Promise<PollOutcome> => {
      signal = s;
      return "unchanged";
    });
    const poller = make(task);
    poller.start();
    await flush();
    expect(vi.getTimerCount()).toBe(1);
    poller.stop();
    expect(vi.getTimerCount()).toBe(0);
    expect(signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(task).toHaveBeenCalledTimes(1);
    poller.kick(); // depois de parado não faz nada
    await flush();
    expect(task).toHaveBeenCalledTimes(1);
    setVisibility("hidden");
    setVisibility("visible");
    await flush();
    expect(task).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("parar com a consulta em voo: o resultado tardio não agenda timer", async () => {
    let resolve: (value: PollOutcome) => void = () => {};
    const task = vi.fn(() => new Promise<PollOutcome>((done) => (resolve = done)));
    const poller = make(task);
    poller.start();
    await flush();
    poller.stop();
    resolve("changed");
    await flush();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("não acumula timers: start repetido, kicks e visibilidade mantêm no máximo 1", async () => {
    const task = vi.fn(async () => "unchanged" as PollOutcome);
    const poller = make(task);
    poller.start();
    poller.start();
    await flush();
    for (let i = 0; i < 20; i += 1) {
      poller.kick();
      await flush();
      expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
    }
    for (let i = 0; i < 5; i += 1) {
      setVisibility("hidden");
      setVisibility("visible");
      await flush();
      expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
    }
    poller.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reiniciar depois de parar funciona (modal reaberto)", async () => {
    const task = vi.fn(async () => "unchanged" as PollOutcome);
    const poller = make(task);
    poller.start();
    await flush();
    poller.stop();
    poller.start();
    await flush();
    expect(task).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(OPEN);
    expect(task).toHaveBeenCalledTimes(3);
  });
});
