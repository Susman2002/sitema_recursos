import { Injectable, inject } from '@angular/core';
import type { HealthResponse } from '@rrhh/contracts';
import type { Observable } from 'rxjs';
import { ApiClient } from './api-client';

@Injectable({ providedIn: 'root' })
export class HealthService {
  private readonly api = inject(ApiClient);

  getHealth(): Observable<HealthResponse> {
    return this.api.get<HealthResponse>('/health');
  }
}
