import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type {
  VacationBalanceSummary,
  VacationRequest,
  VacationRequestActiveBlock,
  VacationRequestRules,
  VacationRequestType,
  VacationRequestUsage,
} from '@rrhh/contracts';
import { VACATION_REQUEST_TYPES } from '@rrhh/contracts';
import { forkJoin } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { TagModule } from 'primeng/tag';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/http-error';
import { VacationRequestsApi } from '../../core/vacation-requests.api';
import {
  DAY_MOMENT_LABELS,
  DAY_PORTION_LABELS,
  VACATION_REQUEST_STATUS_LABELS,
  VACATION_REQUEST_STATUS_SEVERITY,
  VACATION_TYPE_LABELS,
  requestDatesLabel,
  requestQuantityLabel,
} from './request-labels';

function currentYear(): number {
  return new Date().getFullYear();
}

@Component({
  selector: 'app-request-dashboard',
  imports: [RouterLink, ButtonModule, CardModule, TagModule],
  templateUrl: './request-dashboard.html',
})
export class RequestDashboardPage implements OnInit {
  private readonly api = inject(VacationRequestsApi);
  protected readonly auth = inject(AuthService);

  protected readonly typeOptions = VACATION_REQUEST_TYPES;
  protected readonly typeLabels = VACATION_TYPE_LABELS;
  protected readonly statusLabels = VACATION_REQUEST_STATUS_LABELS;
  protected readonly statusSeverity = VACATION_REQUEST_STATUS_SEVERITY;
  protected readonly portionLabels = DAY_PORTION_LABELS;
  protected readonly momentLabels = DAY_MOMENT_LABELS;
  protected readonly requestDatesLabel = requestDatesLabel;
  protected readonly requestQuantityLabel = requestQuantityLabel;

  protected readonly year = signal(currentYear());
  protected readonly yearOptions = computed(() => {
    const base = currentYear();
    return [base - 1, base, base + 1, base + 2];
  });
  protected readonly employeeId = signal<string | null>(null);
  protected readonly balance = signal<VacationBalanceSummary | null>(null);
  protected readonly usage = signal<VacationRequestUsage | null>(null);
  protected readonly rules = signal<VacationRequestRules | null>(null);
  protected readonly activeBlocks = signal<VacationRequestActiveBlock[]>([]);
  protected readonly requests = signal<VacationRequest[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly recentRequests = computed(() => this.requests().slice(0, 6));

  ngOnInit(): void {
    this.load();
  }

  protected canWrite(): boolean {
    return this.auth.hasPermission('vacation-requests.write');
  }

  protected changeYear(event: Event): void {
    const value = Number((event.target as HTMLSelectElement).value);
    if (!Number.isInteger(value) || value < 2000 || value > 2200) {
      return;
    }
    this.year.set(value);
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    const employeeId = this.auth.user()?.employeeId ?? null;
    this.employeeId.set(employeeId);
    const year = this.year();
    const rules$ = this.api.getRules();
    if (!employeeId) {
      this.balance.set(null);
      this.usage.set(null);
      this.activeBlocks.set([]);
      forkJoin({ rules: rules$, requests: this.api.list({ year }) }).subscribe({
        next: ({ rules, requests }) => {
          this.rules.set(rules);
          this.requests.set(requests);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.loading.set(false);
          this.error.set(apiErrorMessage(error, 'No se pudo cargar la información de boletas.'));
        },
      });
      return;
    }
    forkJoin({
      rules: rules$,
      balance: this.api.getBalanceSummary(employeeId, year),
      usage: this.api.getUsage({ employeeId, year }),
      activeBlocks: this.api.getActiveBlocks(employeeId),
      requests: this.api.list({ employeeId, year }),
    }).subscribe({
      next: ({ rules, balance, usage, activeBlocks, requests }) => {
        this.rules.set(rules);
        this.balance.set(balance);
        this.usage.set(usage);
        this.activeBlocks.set(activeBlocks);
        this.requests.set(requests);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudo cargar la información de boletas.'));
      },
    });
  }

  protected blockFor(type: VacationRequestType): VacationRequestActiveBlock | null {
    return this.activeBlocks().find((block) => block.vacationType === type) ?? null;
  }

  protected policyLabel(policy: string | null | undefined): string {
    if (policy === 'EXCLUIR') {
      return 'EXCLUIR (el feriado no descuenta saldo)';
    }
    if (policy === 'BLOQUEAR') {
      return 'BLOQUEAR (impide rangos con feriados hábiles)';
    }
    return 'Sin definir (pendiente #1: los rangos con feriados hábiles se bloquean)';
  }
}
