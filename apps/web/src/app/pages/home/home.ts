import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type {
  HealthResponse,
  RoleCode,
  VacationBalanceSummary,
  VacationRequest,
  VacationRequestUsage,
} from '@rrhh/contracts';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { TagModule } from 'primeng/tag';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { HealthService } from '../../core/health.service';
import { apiErrorMessage } from '../../core/http-error';
import { VacationRequestsApi } from '../../core/vacation-requests.api';
import {
  VACATION_REQUEST_STATUS_LABELS,
  VACATION_REQUEST_STATUS_SEVERITY,
  VACATION_TYPE_LABELS,
  formatMinutesLabel,
  requestDatesLabel,
  requestQuantityLabel,
} from '../requests/request-labels';

type TagSeverity = 'success' | 'warn' | 'danger';

const FUNCIONARIO_ROLES: readonly RoleCode[] = ['FUNCIONARIO'];

@Component({
  selector: 'app-home',
  imports: [RouterLink, ButtonModule, CardModule, TagModule],
  templateUrl: './home.html',
  styleUrl: './home.css',
})
export class Home implements OnInit {
  private readonly healthService = inject(HealthService);
  private readonly requestsApi = inject(VacationRequestsApi);
  protected readonly auth = inject(AuthService);

  protected readonly typeLabels = VACATION_TYPE_LABELS;
  protected readonly statusLabels = VACATION_REQUEST_STATUS_LABELS;
  protected readonly statusSeverity = VACATION_REQUEST_STATUS_SEVERITY;
  protected readonly requestDatesLabel = requestDatesLabel;
  protected readonly requestQuantityLabel = requestQuantityLabel;
  protected readonly formatMinutes = formatMinutesLabel;
  protected readonly year = new Date().getFullYear();

  protected readonly health = signal<HealthResponse | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly employeeLoading = signal(false);
  protected readonly employeeError = signal<string | null>(null);
  protected readonly unlinkedEmployee = signal(false);
  protected readonly balance = signal<VacationBalanceSummary | null>(null);
  protected readonly usage = signal<VacationRequestUsage | null>(null);
  protected readonly employeeRequests = signal<VacationRequest[]>([]);

  protected readonly pendingRequests = signal<VacationRequest[]>([]);
  protected readonly decisionHistory = signal<VacationRequest[]>([]);
  protected readonly approverLoading = signal(false);
  protected readonly approverError = signal<string | null>(null);

  protected readonly latestEmitted = computed<VacationRequest | null>(() => {
    const emitted = this.employeeRequests().filter(
      (request) => request.status !== 'BORRADOR',
    );
    if (emitted.length === 0) {
      return null;
    }
    const active = emitted.filter(
      (request) => request.status === 'ELABORADO' || request.status === 'APROBADO',
    );
    const candidates = active.length > 0 ? active : emitted;
    return (
      [...candidates].sort((a, b) => this.requestTimestamp(b).localeCompare(this.requestTimestamp(a)))[0] ??
      null
    );
  });

  ngOnInit(): void {
    if (this.isFuncionarioHome()) {
      this.loadEmployeeHome();
      return;
    }
    // El panel del aprobador es autocontenido: sin datos de sesión ni estado del sistema.
    if (this.canApprove()) {
      this.loadApproverPanel();
      return;
    }
    this.refresh();
  }

  protected isFuncionarioHome(): boolean {
    const roles = this.auth.user()?.roles ?? [];
    return (
      roles.length > 0 &&
      roles.every((role) => FUNCIONARIO_ROLES.includes(role))
    );
  }

  protected canWrite(): boolean {
    return this.auth.hasPermission('vacation-requests.write');
  }

  protected canApprove(): boolean {
    return this.auth.hasPermission('vacation-requests.approve');
  }

  /**
   * Panel del aprobador: solicitudes de subordinados pendientes de revisión
   * y historial de las últimas boletas que aprobó o rechazó.
   */
  protected loadApproverPanel(): void {
    this.approverLoading.set(true);
    this.approverError.set(null);
    forkJoin({
      pending: this.requestsApi.getApproverInbox(),
      decisions: this.requestsApi.getApproverDecisions(),
    }).subscribe({
      next: ({ pending, decisions }) => {
        this.pendingRequests.set(pending);
        this.decisionHistory.set(decisions);
        this.approverLoading.set(false);
      },
      error: (error: unknown) => {
        this.approverLoading.set(false);
        this.approverError.set(
          apiErrorMessage(error, 'No se pudo cargar tu panel de aprobación.'),
        );
      },
    });
  }

  /** Fecha/hora de la decisión del aprobador para el historial. */
  protected decisionDate(request: VacationRequest): string {
    const value = request.supervisorDecisionAt;
    if (!value) {
      return '—';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return value;
    }
    return new Intl.DateTimeFormat('es-BO', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  }

  protected loadEmployeeHome(): void {
    const employeeId = this.auth.user()?.employeeId ?? null;
    this.employeeError.set(null);
    this.unlinkedEmployee.set(false);
    if (!employeeId) {
      this.balance.set(null);
      this.usage.set(null);
      this.employeeRequests.set([]);
      this.employeeLoading.set(false);
      this.unlinkedEmployee.set(true);
      return;
    }
    this.employeeLoading.set(true);
    const year = this.year;
    forkJoin({
      balance: this.requestsApi.getBalanceSummary(employeeId, year),
      usage: this.requestsApi.getUsage({ employeeId, year }),
      requests: this.requestsApi.list({ year }).pipe(catchError(() => of([]))),
    }).subscribe({
      next: ({ balance, usage, requests }) => {
        this.balance.set(balance);
        this.usage.set(usage);
        this.employeeRequests.set(requests);
        this.employeeLoading.set(false);
      },
      error: (error: unknown) => {
        this.employeeLoading.set(false);
        this.employeeError.set(
          apiErrorMessage(error, 'No se pudieron cargar sus saldos disponibles.'),
        );
      },
    });
  }

  private requestTimestamp(request: VacationRequest): string {
    return request.submittedAt ?? request.updatedAt ?? request.createdAt;
  }

  protected refresh(): void {
    this.loading.set(true);
    this.error.set(null);

    this.healthService.getHealth().subscribe({
      next: (health) => {
        this.health.set(health);
        this.loading.set(false);
      },
      error: () => {
        this.health.set(null);
        this.error.set('No se pudo contactar con la API.');
        this.loading.set(false);
      },
    });
  }

  protected apiLabel(): string {
    const health = this.health();
    if (!health) {
      return 'SIN RESPUESTA';
    }
    return health.status === 'ok' ? 'OK' : 'DEGRADADA';
  }

  protected apiSeverity(): TagSeverity {
    const health = this.health();
    if (!health) {
      return 'danger';
    }
    return health.status === 'ok' ? 'success' : 'warn';
  }

  protected databaseLabel(): string {
    switch (this.health()?.database.status) {
      case 'up':
        return 'CONECTADA';
      case 'down':
        return 'CAÍDA';
      case 'not_configured':
        return 'NO CONFIGURADA';
      default:
        return 'DESCONOCIDA';
    }
  }

  protected databaseSeverity(): TagSeverity {
    switch (this.health()?.database.status) {
      case 'up':
        return 'success';
      case 'not_configured':
        return 'warn';
      default:
        return 'danger';
    }
  }
}
