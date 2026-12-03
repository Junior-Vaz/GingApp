import { useCallback, useMemo, useState } from "react";
import type { Certificate } from "../certificate-utils";
import { summarizeSelection, toSelected, type SelectedCertificate, type SelectionSummary } from "./edicao-utils";

export interface CertificateSelection {
  /** Quem está marcado (por id), para o resultado citar nomes. */
  map: ReadonlyMap<number, SelectedCertificate>;
  summary: SelectionSummary;
  has: (id: number) => boolean;
  toggle: (certificate: Certificate, checked: boolean) => void;
  /** Marca/desmarca de uma vez as linhas da página. */
  setMany: (rows: readonly Certificate[], checked: boolean) => void;
  /** Atualiza a situação dos marcados que aparecem em `rows` (ex.: acabou de ser liberado na linha). */
  refresh: (rows: readonly Certificate[]) => void;
  clear: () => void;
}

/** Seleção de certificados da lista; vale entre páginas e filtros até limpar (ou até uma ação em lote terminar). */
export function useCertificateSelection(): CertificateSelection {
  const [map, setMap] = useState<ReadonlyMap<number, SelectedCertificate>>(() => new Map());

  const toggle = useCallback((certificate: Certificate, checked: boolean) => {
    setMap((prev) => {
      if (checked === prev.has(certificate.id)) return prev;
      const next = new Map(prev);
      if (checked) next.set(certificate.id, toSelected(certificate));
      else next.delete(certificate.id);
      return next;
    });
  }, []);

  const setMany = useCallback((rows: readonly Certificate[], checked: boolean) => {
    setMap((prev) => {
      const next = new Map(prev);
      for (const row of rows) {
        if (checked) next.set(row.id, toSelected(row));
        else next.delete(row.id);
      }
      return next;
    });
  }, []);

  const refresh = useCallback((rows: readonly Certificate[]) => {
    setMap((prev) => {
      let changed = false;
      const next = new Map(prev);
      for (const row of rows) {
        const current = prev.get(row.id);
        if (!current) continue;
        const fresh = toSelected(row);
        if (fresh.status !== current.status || fresh.title !== current.title || fresh.studentName !== current.studentName) {
          next.set(row.id, fresh);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const clear = useCallback(() => setMap((prev) => (prev.size === 0 ? prev : new Map())), []);
  const has = useCallback((id: number) => map.has(id), [map]);
  const summary = useMemo(() => summarizeSelection(map.values()), [map]);

  return useMemo(() => ({ map, summary, has, toggle, setMany, refresh, clear }), [map, summary, has, toggle, setMany, refresh, clear]);
}
