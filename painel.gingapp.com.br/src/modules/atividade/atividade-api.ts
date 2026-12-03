import { createCrud } from "@/lib/crud";

/** Contrato de GET /audit-logs/me-group (backend: AuditQueryService; só o MESTRE, só o próprio grupo). */
export interface ActivityLog {
  id: number;
  createdAt: string;
  action: string;
  entity: string;
  entityId: string | null;
  userId: number | null;
  /** "Equipe GingApp" quando a ação foi da equipe da plataforma (a identidade dela não é exposta ao grupo). */
  userName: string | null;
  userEmail: string | null;
  ip: string | null;
  meta: Record<string, unknown> | null;
}

/** Rótulos em português dos códigos de ação (catálogo do backend: shared/audit/audit-actions.ts). */
export const ACTION_LABELS: Record<string, string> = {
  LOGIN_SUCCESS: "Login realizado",
  LOGIN_FAILURE: "Falha de login",
  PASSWORD_CHANGE: "Troca de senha",
  PASSWORD_RESET: "Redefinição de senha",
  ACCEPT_TERMS: "Aceite dos termos",
  REQUEST_DATA_DELETION: "Pedido de exclusão de dados",
  ORGANIZATION_UPDATE: "Dados do grupo editados",
  ORGANIZATION_DEACTIVATE: "Grupo desativado",
  ORGANIZATION_REACTIVATE: "Grupo reativado",
  UNIT_CREATE: "Unidade criada",
  UNIT_UPDATE: "Unidade editada",
  UNIT_INACTIVATE: "Unidade inativada",
  STUDENT_ACCOUNT_CREATE: "Acesso de aluno criado",
  GUARDIAN_CREATE: "Responsável cadastrado",
  GUARDIAN_ACCOUNT_CREATE: "Acesso de responsável criado",
  MEMBER_PASSWORD_RESET: "Senha de membro redefinida",
  TEACHER_CREATE: "Professor cadastrado",
  TEACHER_UPDATE: "Professor editado",
  TEACHER_INACTIVATE: "Professor inativado",
  TEACHER_UNITS_UPDATE: "Unidades do professor alteradas",
  SUBSCRIPTION_CREATE: "Assinatura criada",
  SUBSCRIPTION_UPDATE: "Assinatura alterada",
  SUBSCRIPTION_CANCEL: "Assinatura cancelada",
  FEATURE_OVERRIDE_SET: "Recurso do plano alterado",
  FEATURE_OVERRIDE_REMOVE: "Exceção de recurso removida",
  STUDENT_INACTIVATE: "Aluno inativado",
  STUDENT_DELETE: "Aluno excluído",
  STUDENT_IMPORT: "Alunos importados",
  STUDENT_EXPORT: "Alunos exportados",
  STUDENT_ROSTER_PDF: "Relação de alunos impressa em PDF",
  REPORT_EXPORT: "Relatório exportado",
  FINANCE_PAY: "Baixa financeira",
  FINANCE_REFUND: "Estorno financeiro",
  FINANCE_CANCEL: "Cancelamento financeiro",
  FINANCE_UPDATE: "Lançamento editado",
  FINANCE_DELETE: "Lançamento excluído",
  FINANCE_GENERATE_MONTHLY: "Mensalidades geradas",
  FINANCE_EXPORT: "Financeiro exportado",
  CLASS_CREATE: "Turma criada",
  CLASS_UPDATE: "Turma editada",
  CLASS_INACTIVATE: "Turma inativada",
  CLASS_DELETE: "Turma apagada",
  LESSON_DELETE: "Aula apagada",
  LESSON_DELETE_BULK: "Aulas canceladas apagadas",
  GRADUATION_SYSTEM_CREATE: "Sistema de graduação criado",
  GRADUATION_SYSTEM_UPDATE: "Sistema de graduação editado",
  GRADUATION_SYSTEM_DELETE: "Sistema de graduação removido",
  GRADUATION_LEVEL_CREATE: "Nível de graduação criado",
  GRADUATION_LEVEL_UPDATE: "Nível de graduação editado",
  GRADUATION_LEVEL_DELETE: "Nível de graduação removido",
  STUDENT_GRADUATION_CREATE: "Graduação de aluno registrada",
  STUDENT_GRADUATION_UPDATE: "Graduação de aluno editada",
  STUDENT_GRADUATION_DELETE: "Graduação de aluno removida",
  CERTIFICATE_ISSUE: "Certificado emitido",
  CERTIFICATE_DOWNLOAD: "Certificado baixado",
  CERTIFICATE_BULK_CREATE: "Certificados criados em lote",
  CERTIFICATE_RELEASE: "Certificado liberado",
  CERTIFICATE_UNRELEASE: "Liberação do certificado retirada",
  CERTIFICATE_SIGNED_UPLOAD: "Certificado assinado enviado",
  CERTIFICATE_SIGNED_DELETE: "Certificado assinado removido",
  CERTIFICATE_EXPORT: "Certificados exportados (ZIP)",
  CERTIFICATE_BULK_UPDATE: "Certificados editados em lote",
  CERTIFICATE_BULK_DELETE: "Rascunhos de certificado excluídos em lote",
  CERTIFICATE_REGENERATE: "Rascunhos de certificado regenerados",
  ANNOUNCEMENT_CREATE: "Comunicado criado",
  ANNOUNCEMENT_UPDATE: "Comunicado editado",
  UPLOAD_CREATE: "Imagem enviada",
  STUDENT_ACCOUNT_LINK: "Conta de aluno vinculada",
  TWO_FACTOR_ENABLE: "Verificação em duas etapas ativada",
  TWO_FACTOR_DISABLE: "Verificação em duas etapas desativada",
  TWO_FACTOR_RECOVERY_USED: "Código de recuperação usado",
  TWO_FACTOR_FAILURE: "Código de duas etapas incorreto",
  AUDIT_PURGE: "Limpeza automática da auditoria",
  CHAT_SETTINGS_UPDATE: "Configurações do chat alteradas",
  CHAT_MESSAGE_HIDE: "Mensagem do chat ocultada",
  CHAT_MESSAGE_RESTORE: "Mensagem do chat restaurada",
  CHAT_MESSAGE_REPORT: "Mensagem do chat denunciada",
  CHAT_REPORT_RESOLVE: "Denúncia do chat tratada",
  CHAT_USER_MUTE: "Aluno silenciado no chat",
  CHAT_USER_UNMUTE: "Silêncio no chat removido",
  CHAT_STICKER_CREATE: "Figurinha do chat criada",
  CHAT_STICKER_DELETE: "Figurinha do chat excluída",
  CHAT_PURGE: "Limpeza automática do chat",
};

export const actionLabel = (action: string): string => ACTION_LABELS[action] ?? action;

export const ACTION_OPTIONS = Object.entries(ACTION_LABELS)
  .map(([value, label]) => ({ value, label }))
  .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));

/** Somente leitura: só `usePage` é usado. */
export const activity = createCrud<ActivityLog>("/audit-logs/me-group");

export const metaText = (meta: ActivityLog["meta"]): string =>
  meta && Object.keys(meta).length > 0 ? JSON.stringify(meta) : "";
