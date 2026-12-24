import { Injectable, inject } from '@angular/core';
import type {
  CreateVacationReprogrammingInput,
  VacationProgrammingOverview,
  VacationReprogrammingRequest,
} from '@rrhh/contracts';
import type { Observable } from 'rxjs';
import { ApiClient } from './api-client';

export interface VacationReprogrammingFilters {
  employeeId?: string;
  year?: number;
  status?: string;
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
export class VacationReprogrammingApi {
  private readonly api = inject(ApiClient);

  list(filters: VacationReprogrammingFilters = {}): Observable<VacationReprogrammingRequest[]> {
    return this.api.get<VacationReprogrammingRequest[]>(
      `/vacation-reprogrammings${queryString({
        employeeId: filters.employeeId,
        year: filters.year,
        status: filters.status,
      })}`,
    );
  }

  getById(id: string): Observable<VacationReprogrammingRequest> {
    return this.api.get<VacationReprogrammingRequest>(
      `/vacation-reprogrammings/${encodeURIComponent(id)}`,
    );
  }

  create(input: CreateVacationReprogrammingInput): Observable<VacationReprogrammingRequest> {
    return this.api.post<VacationReprogrammingRequest>('/vacation-reprogrammings', input);
  }

  approve(id: string, reason?: string | null): Observable<VacationReprogrammingRequest> {
    return this.api.post<VacationReprogrammingRequest>(
      `/vacation-reprogrammings/${encodeURIComponent(id)}/approve`,
      { reason: reason ?? null },
    );
  }

  reject(id: string, reason: string): Observable<VacationReprogrammingRequest> {
    return this.api.post<VacationReprogrammingRequest>(
      `/vacation-reprogrammings/${encodeURIComponent(id)}/reject`,
      { reason },
    );
  }

  getProgramming(
    employeeId?: string,
    year?: number,
  ): Observable<VacationProgrammingOverview> {
    return this.api.get<VacationProgrammingOverview>(
      `/vacation-reprogrammings/programming${queryString({ employeeId, year })}`,
    );
  }
}
