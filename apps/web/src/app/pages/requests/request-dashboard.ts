import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type {
  VacationBalanceSummary,
  VacationRequest,
  VacationRequestActiveBlock,
  VacationRequestType,
  VacationRequestUsage,
} from '@rrhh/contracts';
import { VACATION_REQUEST_TYPES } from '@rrhh/contracts';
import { forkJoin } from 'rxjs';
import { CardModule } from 'primeng/card';
import { TagModule } from 'primeng/tag';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/http-error';
import { VacationRequestsApi } from '../../core/vacation-requests.api';
import {
  VACATION_REQUEST_STATUS_LABELS,
  VACATION_REQUEST_STATUS_SEVERITY,
  VACATION_TYPE_LABELS,
  formatMinutesLabel,
  requestDatesLabel,
  requestQuantityLabel,
} from './request-labels';

const MONTH_NAMES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

function currentYear(): number {
  return new Date().getFullYear();
}

function formatMonthLabel(month: string): string {
  const [year, monthNumber] = month.split('-');
  const name = MONTH_NAMES[Number(monthNumber) - 1];
  if (!name || !year) {
    return month;
  }
  return `${name} de ${year}`;
}

function isPositiveDecimal(value: string | null | undefined): boolean {
  if (value === null || value === undefined) {
    return false;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0;
}

@Component({
  selector: 'app-request-dashboard',
  imports: [RouterLink, CardModule, TagModule],
  templateUrl: './request-dashboard.html',
  styles: [
    `
      .balance-figure {
        font-size: 1.8rem;
        line-height: 1.1;
      }
    `,
  ],
})
export class RequestDashboardPage implements OnInit {
  private readonly api = inject(VacationRequestsApi);
  protected readonly auth = inject(AuthService);

  protected readonly typeOptions = VACATION_REQUEST_TYPES;
  protected readonly typeLabels = VACATION_TYPE_LABELS;
  protected readonly statusLabels = VACATION_REQUEST_STATUS_LABELS;
  protected readonly statusSeverity = VACATION_REQUEST_STATUS_SEVERITY;
  protected readonly requestDatesLabel = requestDatesLabel;
  protected readonly requestQuantityLabel = requestQuantityLabel;
  protected readonly formatMinutes = formatMinutesLabel;
  protected readonly formatMonth = formatMonthLabel;

  protected readonly year = signal(currentYear());
  protected readonly yearOptions = computed(() => {
    const base = currentYear();
    return [base - 1, base, base + 1, base + 2];
  });
  protected readonly employeeId = signal<string | null>(null);
  protected readonly balance = signal<VacationBalanceSummary | null>(null);
  protected readonly usage = signal<VacationRequestUsage | null>(null);
  protected readonly activeBlocks = signal<VacationRequestActiveBlock[]>([]);
  protected readonly requests = signal<VacationRequest[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly recentRequests = computed(() => this.requests().slice(0, 5));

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
    const requests$ = this.api.list({ year });
    if (!employeeId) {
      this.balance.set(null);
      this.usage.set(null);
      this.activeBlocks.set([]);
      requests$.subscribe({
        next: (requests) => {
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
      balance: this.api.getBalanceSummary(employeeId, year),
      usage: this.api.getUsage({ employeeId, year }),
      activeBlocks: this.api.getActiveBlocks(employeeId),
      requests: requests$,
    }).subscribe({
      next: ({ balance, usage, activeBlocks, requests }) => {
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

  protected hasVacationBalance(): boolean {
    const summary = this.balance();
    // Mientras no haya datos del saldo no se asume falta de saldo; el backend validará.
    return summary ? isPositiveDecimal(summary.availableDays) : true;
  }

  protected hasTwoHoursQuota(): boolean {
    const current = this.usage();
    return current ? current.twoHoursAvailableMinutes > 0 : true;
  }

  protected canRequestType(type: VacationRequestType): boolean {
    switch (type) {
      case 'PERMISO_CON_GOCE': {
        const current = this.usage();
        return current ? isPositiveDecimal(current.permitAvailableDays) : true;
      }
      case 'DOS_HORAS_ADMINISTRATIVAS':
        return this.hasTwoHoursQuota();
      case 'VACACION_A_CUENTA': {
        const current = this.usage();
        return (
          this.hasVacationBalance() &&
          (current ? isPositiveDecimal(current.aCuentaAvailableDays) : true)
        );
      }
      case 'VACACION_PROGRAMADA':
        return this.hasVacationBalance();
    }
  }
}
