import type { AuditLogEntry, AuditOutcome } from '@rrhh/contracts';
import type { Db } from '../../database/pool.js';

export interface AuditInput {
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  outcome: AuditOutcome;
  detail?: Record<string, unknown> | null;
}

/**
 * Registra una acción sensible. El detalle debe contener solo metadatos
 * (campos modificados, motivos); nunca contraseñas, tokens ni CI completos.
 */
export async function recordAudit(db: Db, input: AuditInput): Promise<void> {
  try {
    await db.query(
      `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, outcome, detail)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        input.actorUserId ?? null,
        input.action,
        input.entityType,
        input.entityId ?? null,
        input.outcome,
        input.detail ? JSON.stringify(input.detail) : null,
      ],
    );
  } catch (error) {
    console.error(
      '[audit] No se pudo registrar la acción:',
      error instanceof Error ? error.message : 'error desconocido',
    );
  }
}

interface AuditRow {
  id: string;
  actor_user_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  outcome: AuditOutcome;
  detail: Record<string, unknown> | null;
  created_at: Date;
}

export async function listAuditLogs(db: Db, limit: number): Promise<AuditLogEntry[]> {
  const result = await db.query<AuditRow>(
    `SELECT id, actor_user_id, action, entity_type, entity_id, outcome, detail, created_at
     FROM audit_logs
     ORDER BY created_at DESC, id DESC
     LIMIT $1`,
    [limit],
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    actorUserId: row.actor_user_id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    outcome: row.outcome,
    detail: row.detail,
    createdAt: row.created_at.toISOString(),
  }));
}
