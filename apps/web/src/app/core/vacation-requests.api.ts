import { Injectable, inject } from '@angular/core';
import type {
  AutoRejectRunResult,
  CreateVacationRequestInput,
  UpdateVacationRequestInput,
  VacationBalanceSummary,
  VacationRequest,
  VacationRequestActiveBlock,
  VacationRequestAttachment,
  VacationRequestHistory,
  VacationRequestPreview,
  VacationRequestRules,
  VacationRequestUsage,
  VacationRequestVerification,
} from '@rrhh/contracts';
import type { Observable } from 'rxjs';
import { ApiClient } from './api-client';

export interface VacationRequestFilters {
  employeeId?: string;
  year?: number;
  status?: string;
  vacationType?: string;
}

export interface VacationRequestUsageFilters {
  employeeId?: string;
  year?: number;
  month?: string;
}

function queryString(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

@Injectable({ providedIn: 'root' })
export class VacationRequestsApi {
  private readonly api = inject(ApiClient);

  getRules(): Observable<VacationRequestRules> {
    return this.api.get<VacationRequestRules>('/vacation-requests/rules');
  }

  getUsage(filters: VacationRequestUsageFilters = {}): Observable<VacationRequestUsage> {
    return this.api.get<VacationRequestUsage>(
      `/vacation-requests/usage${queryString({
        employeeId: filters.employeeId,
        year: filters.year,
        month: filters.month,
      })}`,
    );
  }

  getBalanceSummary(employeeId: string, year: number): Observable<VacationBalanceSummary> {
    return this.api.get<VacationBalanceSummary>(
      `/vacation-balances/employees/${encodeURIComponent(employeeId)}/summary${queryString({ year })}`,
    );
  }

  getActiveBlocks(employeeId?: string): Observable<VacationRequestActiveBlock[]> {
    return this.api.get<VacationRequestActiveBlock[]>(
      `/vacation-requests/active-blocks${queryString({ employeeId })}`,
    );
  }

  list(filters: VacationRequestFilters = {}): Observable<VacationRequest[]> {
    return this.api.get<VacationRequest[]>(
      `/vacation-requests${queryString({
        employeeId: filters.employeeId,
        year: filters.year,
        status: filters.status,
        vacationType: filters.vacationType,
      })}`,
    );
  }

  getById(id: string): Observable<VacationRequest> {
    return this.api.get<VacationRequest>(`/vacation-requests/${encodeURIComponent(id)}`);
  }

  /** Verificación pública de una boleta por token de QR (sin sesión requerida). */
  verify(token: string): Observable<VacationRequestVerification> {
    return this.api.get<VacationRequestVerification>(
      `/vacation-requests/verify/${encodeURIComponent(token)}`,
    );
  }

  getHistory(id: string): Observable<VacationRequestHistory> {
    return this.api.get<VacationRequestHistory>(
      `/vacation-requests/${encodeURIComponent(id)}/history`,
    );
  }

  getApproverInbox(filters: VacationRequestFilters = {}): Observable<VacationRequest[]> {
    return this.api.get<VacationRequest[]>(
      `/vacation-requests/approver-inbox${queryString({
        year: filters.year,
        vacationType: filters.vacationType,
      })}`,
    );
  }

  /** Últimas boletas aprobadas o rechazadas por el aprobador autenticado. */
  getApproverDecisions(): Observable<VacationRequest[]> {
    return this.api.get<VacationRequest[]>('/vacation-requests/approver-decisions');
  }

  getRrhhInbox(filters: VacationRequestFilters = {}): Observable<VacationRequest[]> {
    return this.api.get<VacationRequest[]>(
      `/vacation-requests/rrhh-inbox${queryString({
        year: filters.year,
        vacationType: filters.vacationType,
      })}`,
    );
  }

  runAutoReject(): Observable<AutoRejectRunResult> {
    return this.api.post<AutoRejectRunResult>('/vacation-requests/auto-reject', {});
  }

  create(input: CreateVacationRequestInput): Observable<VacationRequest> {
    return this.api.post<VacationRequest>('/vacation-requests', input);
  }

  update(id: string, input: UpdateVacationRequestInput): Observable<VacationRequest> {
    return this.api.patch<VacationRequest>(
      `/vacation-requests/${encodeURIComponent(id)}`,
      input,
    );
  }

  deleteDraft(id: string): Observable<void> {
    return this.api.delete<void>(`/vacation-requests/${encodeURIComponent(id)}`);
  }

  submit(id: string): Observable<VacationRequest> {
    return this.api.post<VacationRequest>(
      `/vacation-requests/${encodeURIComponent(id)}/submit`,
    );
  }

  approve(id: string, reason?: string | null): Observable<VacationRequest> {
    return this.api.post<VacationRequest>(
      `/vacation-requests/${encodeURIComponent(id)}/approve`,
      { reason: reason ?? null },
    );
  }

  reject(id: string, reason?: string | null): Observable<VacationRequest> {
    return this.api.post<VacationRequest>(
      `/vacation-requests/${encodeURIComponent(id)}/reject`,
      { reason: reason ?? null },
    );
  }

  consolidate(id: string): Observable<VacationRequest> {
    return this.api.post<VacationRequest>(
      `/vacation-requests/${encodeURIComponent(id)}/consolidate`,
      {},
    );
  }

  rejectRrhh(id: string, reason: string): Observable<VacationRequest> {
    return this.api.post<VacationRequest>(
      `/vacation-requests/${encodeURIComponent(id)}/reject-rrhh`,
      { reason },
    );
  }

  preview(input: CreateVacationRequestInput): Observable<VacationRequestPreview> {
    return this.api.post<VacationRequestPreview>('/vacation-requests/preview', input);
  }

  uploadAttachment(id: string, file: File): Observable<VacationRequestAttachment> {
    const path = `/vacation-requests/${encodeURIComponent(id)}/attachments?filename=${encodeURIComponent(file.name)}`;
    return this.api.postBinary<VacationRequestAttachment>(path, file, file.type);
  }

  deleteAttachment(id: string, attachmentId: string): Observable<void> {
    return this.api.delete<void>(
      `/vacation-requests/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`,
    );
  }

  downloadAttachment(id: string, attachmentId: string): Observable<Blob> {
    return this.api.getBlob(
      `/vacation-requests/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`,
    );
  }
}
