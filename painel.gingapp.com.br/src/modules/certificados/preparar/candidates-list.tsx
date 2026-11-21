import { useId } from "react";
import { StudentAvatar } from "@/components/painel/student-avatar";
import { RopeSwatch } from "@/components/painel/rope-swatch";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ropeOf } from "@/lib/rope";
import { cn } from "@/lib/utils";
import { NativeSelect } from "@/modules/aulas/native-select";
import type { Candidate, PrepareLevel } from "../api";
import { RopeChip } from "../rope-chip";
import { rowStateOf, selectableItems, sortLevels, type RowOverrides } from "./prepare-utils";

interface CandidatesListProps {
  items: Candidate[];
  levels: PrepareLevel[];
  overrides: RowOverrides;
  /** Celular: cartões (uma coluna) em vez de tabela. */
  mobile: boolean;
  disabled?: boolean;
  onSelect: (studentId: number, selected: boolean) => void;
  onSelectAll: (selected: boolean) => void;
  onLevel: (studentId: number, levelId: number | null) => void;
}

/** Nome do aluno + apelido e nome completo (só quando existem e diferem), com a foto. */
function StudentCell({ item }: { item: Candidate }) {
  const fullName = item.fullName && item.fullName !== item.name ? item.fullName : null;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <StudentAvatar name={item.name} photo={item.photo} className="size-9" />
      <span className="min-w-0">
        <span className="block break-words font-medium leading-tight">{item.name}</span>
        {item.nickname && (
          <span className="block break-words text-xs text-muted-foreground" data-testid="candidate-nickname">
            Apelido: {item.nickname}
          </span>
        )}
        {fullName && (
          <span className="block break-words text-xs text-muted-foreground" data-testid="candidate-fullname">
            {fullName}
          </span>
        )}
      </span>
    </span>
  );
}

/** Corda escolhida desenhada ao lado do select (as opções nativas não desenham). */
function LevelSelect({
  item,
  levels,
  value,
  disabled,
  onChange,
}: {
  item: Candidate;
  levels: PrepareLevel[];
  value: number | null;
  disabled: boolean;
  onChange: (levelId: number | null) => void;
}) {
  const uid = useId();
  const chosen = value === null ? null : levels.find((l) => l.id === value);
  const spec = chosen ? ropeOf(chosen) : null;
  return (
    <div className="flex items-center gap-2">
      <span className="grid w-10 shrink-0 place-items-center" aria-hidden>
        {spec ? (
          <RopeSwatch style={spec.style} colors={spec.colors} tipStart={spec.tipStart} tipEnd={spec.tipEnd} orientation="horizontal" size="sm" decorative />
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </span>
      <NativeSelect
        id={uid}
        aria-label={`Corda que vai receber: ${item.name}`}
        className="h-11 min-w-0 flex-1 md:h-9 md:min-w-48"
        value={value === null ? "" : String(value)}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
      >
        <option value="">Sem corda</option>
        {levels.map((level) => (
          <option key={level.id} value={String(level.id)}>
            {level.name}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

function RowCheckbox({
  item,
  selected,
  selectable,
  disabled,
  onChange,
}: {
  item: Candidate;
  selected: boolean;
  selectable: boolean;
  disabled: boolean;
  onChange: (selected: boolean) => void;
}) {
  return (
    <span className="grid size-11 shrink-0 place-items-center md:size-8">
      <Checkbox
        aria-label={`Selecionar ${item.name}`}
        checked={selected}
        disabled={!selectable || disabled}
        onCheckedChange={(next) => onChange(next === true)}
        className="size-5 md:size-4"
      />
    </span>
  );
}

const ExistsBadge = () => (
  <Badge variant="secondary" className="whitespace-nowrap" data-testid="exists-badge">
    Já existe
  </Badge>
);

/** Candidatos à preparação: tabela no desktop, cartões no celular (alvos de 44 px, sem rolagem horizontal). */
export function CandidatesList({ items, levels, overrides, mobile, disabled = false, onSelect, onSelectAll, onLevel }: CandidatesListProps) {
  const sortedLevels = sortLevels(levels);
  const selectable = selectableItems(items);
  const selectedCount = selectable.filter((i) => rowStateOf(i, overrides).selected).length;
  const allSelected = selectable.length > 0 && selectedCount === selectable.length;
  const someSelected = selectedCount > 0 && !allSelected;
  const allCheckbox = (
    <Checkbox
      aria-label="Marcar todos"
      checked={allSelected ? true : someSelected ? "indeterminate" : false}
      disabled={selectable.length === 0 || disabled}
      onCheckedChange={(next) => onSelectAll(next === true)}
      className={cn("size-5 md:size-4")}
    />
  );

  if (mobile) {
    return (
      <div className="space-y-3">
        <label className="flex min-h-11 items-center gap-3 rounded-lg border bg-card px-3 text-sm font-medium">
          {allCheckbox}
          Marcar todos ({selectable.length})
        </label>
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-3" data-testid="candidate-cards">
          {items.map((item) => {
            const state = rowStateOf(item, overrides);
            return (
              <li
                key={item.studentId}
                data-testid="candidate-card"
                className={cn("space-y-3 rounded-lg border bg-card p-3", !state.selectable && "opacity-70")}
              >
                <div className="flex items-start gap-1">
                  <RowCheckbox item={item} selected={state.selected} selectable={state.selectable} disabled={disabled} onChange={(v) => onSelect(item.studentId, v)} />
                  <div className="min-w-0 flex-1 pt-0.5">
                    <StudentCell item={item} />
                    {!state.selectable && (
                      <div className="mt-1.5">
                        <ExistsBadge />
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="shrink-0 text-xs text-muted-foreground">Corda atual</span>
                  <RopeChip rope={item.currentLevel} empty="Sem corda" className="justify-end" />
                </div>
                <div className="space-y-1">
                  <span className="text-xs text-muted-foreground">Corda que vai receber</span>
                  <LevelSelect item={item} levels={sortedLevels} value={state.toLevelId} disabled={!state.selectable || disabled} onChange={(id) => onLevel(item.studentId, id)} />
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <span className="grid size-8 place-items-center">{allCheckbox}</span>
            </TableHead>
            <TableHead>Aluno</TableHead>
            <TableHead>Corda atual</TableHead>
            <TableHead>Corda que vai receber</TableHead>
            <TableHead className="w-24 text-right">Situação</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => {
            const state = rowStateOf(item, overrides);
            return (
              <TableRow key={item.studentId} data-testid="candidate-row" className={cn(!state.selectable && "opacity-70")}>
                <TableCell className="w-10">
                  <RowCheckbox item={item} selected={state.selected} selectable={state.selectable} disabled={disabled} onChange={(v) => onSelect(item.studentId, v)} />
                </TableCell>
                <TableCell>
                  <StudentCell item={item} />
                </TableCell>
                <TableCell>
                  <RopeChip rope={item.currentLevel} empty="Sem corda" />
                </TableCell>
                <TableCell>
                  <LevelSelect item={item} levels={sortedLevels} value={state.toLevelId} disabled={!state.selectable || disabled} onChange={(id) => onLevel(item.studentId, id)} />
                </TableCell>
                <TableCell className="text-right">{!state.selectable && <ExistsBadge />}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
