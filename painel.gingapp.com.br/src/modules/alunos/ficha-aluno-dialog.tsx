import { plural } from "@/lib/plural";
import type { ReactNode } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { RoleBadge, RoleBadges } from "@/components/painel/role-badges";
import { RopeSwatch } from "@/components/painel/rope-swatch";
import { StudentAvatar } from "@/components/painel/student-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api";
import { dayOnly, fmt } from "@/lib/format";
import { ropeOf } from "@/lib/rope";
import { useSessionUser } from "@/lib/session";
import { DOCUMENT_KIND_LABEL, useStudentFicha, type SharedFromOtherGroup } from "./ficha";
import { OCCURRENCE_KIND_LABEL } from "./ocorrencias";
import { OcorrenciasSection, OccurrenceStatusBadge } from "./ocorrencias-section";
import { ReconhecerCorda } from "./reconhecer-corda";
import { STUDENT_STATUS_LABEL, type Student } from "./schema";

const date = (iso: string) => fmt(dayOnly(iso), "dd/MM/yyyy");

function Section({ title, empty, children }: { title: string; empty?: string | undefined; children?: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children ? children : <p className="text-sm text-muted-foreground">{empty}</p>}
    </section>
  );
}

/**
 * "Histórico de outros grupos (compartilhado após transferência)": o que o grupo anterior tinha da pessoa e passou a
 * ser visível aqui depois que ela aprovou a transferência. Somente leitura; some quando não há nada compartilhado.
 */
function SharedHistory({ shared, studentId, isMestre }: { shared: SharedFromOtherGroup[]; studentId: number | undefined; isMestre: boolean }) {
  return (
    <section className="grid gap-2" data-testid="ficha-shared">
      <h3 className="text-sm font-semibold">Histórico de outros grupos (compartilhado após transferência)</h3>
      <p className="text-xs text-muted-foreground">Somente leitura: dados da matrícula anterior, liberados pela transferência.</p>
      <div className="grid gap-3">
        {shared.map((s) => (
          <div key={s.shareId} className="grid gap-2 rounded-lg border bg-card p-3" data-testid="ficha-shared-item">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="font-semibold">{s.organization.name}</span>
              <span className="text-xs text-muted-foreground">
                de {date(s.since)} {s.until ? `até ${date(s.until)}` : "até hoje"}
                {s.leftReason ? ` · saída: ${s.leftReason}` : ""}
              </span>
            </div>

            {s.graduations.length > 0 && (
              <ul className="grid gap-1" aria-label={`Graduações em ${s.organization.name}`}>
                {s.graduations.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <RopeSwatch {...ropeOf(g.level)} size="sm" orientation="horizontal" />
                    <span className="font-medium">{g.level.name}</span>
                    <span className="text-muted-foreground">
                      {g.system.name} · {date(g.graduatedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {s.attendanceByClass.length > 0 && (
              <ul className="grid gap-1" aria-label={`Frequência em ${s.organization.name}`}>
                {s.attendanceByClass.map((a) => (
                  <li key={a.class.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-medium">{a.class.name}</span>
                    <span className="text-muted-foreground">
                      {plural(a.present, "presença")} · {plural(a.absent, "falta")} · {a.total} no total
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {s.certificates.length > 0 && (
              <ul className="grid gap-1" aria-label={`Certificados em ${s.organization.name}`}>
                {s.certificates.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-medium">{c.title}</span>
                    <span className="text-xs text-muted-foreground">{date(c.issuedAt)}</span>
                  </li>
                ))}
              </ul>
            )}

            {s.occurrences !== undefined && (
              <div className="grid gap-1.5 rounded-md border border-dashed p-2" data-testid="ficha-shared-ocorrencias">
                <h4 className="text-sm font-semibold">Ocorrências em outros grupos</h4>
                <p className="text-xs text-muted-foreground">
                  Informação confidencial, visível só ao Mestre; registrada pelo grupo de origem; pode ter sido contestada.
                </p>
                {s.occurrences.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nenhuma ocorrência registrada em {s.organization.name}.</p>
                ) : (
                  <ul className="grid gap-1" aria-label={`Ocorrências em ${s.organization.name}`}>
                    {s.occurrences.map((o) => (
                      <li key={o.id} className="grid gap-0.5 text-sm" data-testid="ficha-shared-ocorrencia">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <Badge variant="default">{OCCURRENCE_KIND_LABEL[o.kind]}</Badge>
                          <span className="text-muted-foreground">
                            {date(o.occurredAt)}
                            {o.kind === "SUSPENSAO" && o.endsAt ? ` até ${date(o.endsAt)}` : ""}
                          </span>
                          <OccurrenceStatusBadge status={o.status} />
                        </div>
                        <p>{o.reason}</p>
                        {o.status === "CONTESTED" && o.contestNote && (
                          <p className="text-xs text-muted-foreground">Contestação da pessoa: {o.contestNote}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {isMestre && studentId !== undefined && <ReconhecerCorda studentId={studentId} />}
    </section>
  );
}

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    toast.success("Código GingApp copiado.");
  } catch {
    toast.error("Não foi possível copiar. Selecione o código e copie manualmente.");
  }
}

/**
 * Ficha única do capoeirista (GET /students/:id/ficha): código GingApp (com botão copiar), CPF mascarado,
 * matrículas em cada grupo, graduações com a corda, presença por grupo e certificados. Se a rota falhar, mostra a
 * mensagem de erro dentro do diálogo, sem quebrar a página.
 */
export function FichaAlunoDialog({ student, onClose }: { student: Student | null; onClose: () => void }) {
  const ficha = useStudentFicha(student?.id);
  const data = ficha.data;
  const studentId = student?.id;
  // Ocorrências e equivalência de cordas são do Mestre (o backend responde 403 aos demais papéis).
  const isMestre = useSessionUser()?.role === "MESTRE";
  // Apelido e nome completo do aluno NESTE grupo (cadastro do aluno); o apelido da ficha única vale se o grupo não definiu.
  const nickname = student?.nickname?.trim() || data?.person.nickname || null;
  const fullName = student?.fullName?.trim() && student.fullName.trim() !== data?.person.name ? student.fullName.trim() : null;

  return (
    <Dialog open={student !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Ficha{student ? ` de ${student.name}` : ""}</DialogTitle>
          <DialogDescription>Ficha única do capoeirista: dados, matrículas, graduações, presença e certificados.</DialogDescription>
        </DialogHeader>

        {ficha.isLoading && <p className="text-sm text-muted-foreground">Carregando a ficha…</p>}
        {ficha.error && (
          <p role="alert" data-testid="ficha-error" className="text-sm text-destructive">
            {errorMessage(ficha.error, "Não foi possível carregar a ficha deste aluno.")}
          </p>
        )}

        {data && (
          <div className="grid gap-5" data-testid="ficha-content">
            <div className="flex items-center gap-3">
              <StudentAvatar name={data.person.name} photo={data.person.photo} className="size-14 text-base" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold leading-tight">
                  {data.person.name}
                  {nickname && <span className="ml-1.5 font-normal text-muted-foreground">({nickname})</span>}
                </p>
                {fullName && (
                  <p className="text-sm" data-testid="ficha-fullname">
                    <span className="text-muted-foreground">Nome completo: </span>
                    {fullName}
                  </p>
                )}
                <p className="text-sm text-muted-foreground">
                  {data.person.birthDate ? `Nascimento: ${date(data.person.birthDate)}` : "Nascimento não informado"}
                </p>
              </div>
            </div>

            <div className="grid gap-3 rounded-lg border bg-card p-3 sm:grid-cols-2">
              <div>
                <p className="text-xs text-muted-foreground">Código GingApp</p>
                <div className="flex items-center gap-2">
                  <code data-testid="ficha-code" className="font-mono text-base font-semibold tracking-wide">
                    {data.person.gingappCode}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label="Copiar código GingApp"
                    onClick={() => void copyCode(data.person.gingappCode)}
                  >
                    <Copy /> Copiar
                  </Button>
                </div>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">
                  {data.person.documentKind ? DOCUMENT_KIND_LABEL[data.person.documentKind] : "CPF"}
                </p>
                <p data-testid="ficha-document" className="font-mono text-base">
                  {data.person.documentMasked ?? "Não informado"}
                </p>
              </div>
            </div>

            <Section title="Matrículas" empty="Nenhuma matrícula registrada.">
              {data.enrollments.length > 0 && (
                <ul className="grid gap-1.5">
                  {data.enrollments.map((e) => (
                    <li key={e.studentId} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border p-2 text-sm">
                      <span className="font-medium">{e.organization.name}</span>
                      {e.unit && <span className="text-muted-foreground">{e.unit.name}</span>}
                      <Badge variant={e.isCurrent ? "default" : "secondary"}>{STUDENT_STATUS_LABEL[e.status]}</Badge>
                      <RoleBadges roles={e.roles} />
                      <span className="text-xs text-muted-foreground">
                        desde {date(e.since)}
                        {e.until ? ` até ${date(e.until)}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Cargos" empty="Nenhum cargo registrado.">
              {(data.roles ?? []).length > 0 && (
                <ul className="grid gap-1.5" data-testid="ficha-roles">
                  {(data.roles ?? []).map((r) => (
                    <li key={`${r.organization.id}-${r.groupRole.id}`} className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
                      <RoleBadge badge={r.groupRole} />
                      <span className="font-medium">{r.organization.name}</span>
                      <span className="text-xs text-muted-foreground">desde {date(r.grantedAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Graduações" empty="Nenhuma graduação registrada.">
              {data.graduations.length > 0 && (
                <ul className="grid gap-1.5">
                  {data.graduations.map((g) => (
                    <li key={g.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
                      <RopeSwatch {...ropeOf(g.level)} size="sm" orientation="horizontal" />
                      <span className="font-medium">{g.level.name}</span>
                      <span className="text-muted-foreground">
                        {g.system.name} · {g.organization.name} · {date(g.graduatedAt)}
                      </span>
                      {g.recognizedFromLevelId != null && <Badge variant="outline">Reconhecida</Badge>}
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Presença por grupo" empty="Nenhuma presença registrada.">
              {data.attendanceByGroup.length > 0 && (
                <ul className="grid gap-1.5">
                  {data.attendanceByGroup.map((a) => (
                    <li key={a.organization.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm">
                      <span className="font-medium">{a.organization.name}</span>
                      <span className="text-muted-foreground">
                        {plural(a.present, "presença")} · {plural(a.absent, "falta")} · {a.total} no total
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Certificados" empty="Nenhum certificado emitido.">
              {data.certificates.length > 0 && (
                <ul className="grid gap-1.5">
                  {data.certificates.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm">
                      <span className="font-medium">{c.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {c.organization.name} · {date(c.issuedAt)} · {c.verificationCode}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            {isMestre && studentId !== undefined && <OcorrenciasSection studentId={studentId} />}

            {(data.sharedFromOtherGroups ?? []).length > 0 && (
              <SharedHistory shared={data.sharedFromOtherGroups} studentId={studentId} isMestre={isMestre} />
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
