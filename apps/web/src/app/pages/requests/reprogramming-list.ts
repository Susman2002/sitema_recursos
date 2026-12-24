import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type {
  VacationProgrammingOverview,
  VacationReprogrammingRequest,
  VacationRequest,
} from '@rrhh/contracts';
import { forkJoin, of } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/http-error';
import { VacationReprogrammingApi } from '../../core/vacation-reprogramming.api';
import { VacationRequestsApi } from '../../core/vacation-requests.api';
import { VACATION_TYPE_LABELS } from './request-labels';

type ReprogrammingDecisionAction = 'approve' | 'reject';

const STATUS_LABELS: Record<VacationReprogrammingRequest['status'], string> = {
  PENDIENTE: 'Pendiente',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
};

const STATUS_SEVERITY: Record<
  VacationReprogrammingRequest['status'],
  'success' | 'info' | 'danger'
> = {
  PENDIENTE: 'info',
  APROBADA: 'success',
  RECHAZADA: 'danger',
};

@Component({
  selector: 'app-reprogramming-list',
  imports: [
    RouterLink,
    ButtonModule,
    CardModule,
    DialogModule,
    InputTextModule,
    TagModule,
  ],
  templateUrl: './reprogramming-list.html',
})
export class ReprogrammingListPage implements OnInit {
  private readonly reprogrammingApi = inject(VacationReprogrammingApi);
  private readonly requestsApi = inject(VacationRequestsApi);
  protected readonly auth = inject(AuthService);

  protected readonly statusLabels = STATUS_LABELS;
  protected readonly statusSeverity = STATUS_SEVERITY;
  protected readonly typeLabels = VACATION_TYPE_LABELS;

  protected readonly reprogrammings = signal<VacationReprogrammingRequest[]>([]);
  protected readonly programming = signal<VacationProgrammingOverview | null>(null);
  protected readonly ownACuentaRequests = signal<VacationRequest[]>([]);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly success = signal<string | null>(null);
  protected readonly formError = signal<string | null>(null);

  protected readonly year = signal(new Date().getFullYear());
  protected readonly currentStartDate = signal('');
  protected readonly currentEndDate = signal('');
  protected readonly newStartDate = signal('');
  protected readonly newEndDate = signal('');
  protected readonly reason = signal('');
  protected readonly relatedRequestId = signal('');

  protected readonly decisionVisible = signal(false);
  protected readonly decisionTarget = signal<VacationReprogrammingRequest | null>(null);
  protected readonly decisionAction = signal<ReprogrammingDecisionAction | null>(null);
  protected readonly decisionReason = signal('');
  protected readonly decisionSubmitting = signal(false);
  protected readonly decisionError = signal<string | null>(null);

  protected readonly pending = computed(() =>
    this.reprogrammings().filter((item) => item.status === 'PENDIENTE'),
  );

  protected readonly canWrite = computed(
    () =>
      this.auth.hasPermission('vacation-requests.write') &&
      Boolean(this.auth.user()?.employeeId),
  );
  protected readonly canReview = computed(() =>
    this.auth.hasPermission('vacation-requests.consolidate'),
  );

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    const own = this.auth.user()?.employeeId ?? null;
    const programming$ = own
      ? this.reprogrammingApi.getProgramming(own, this.year())
      : of(null);
    const aCuenta$ = own
      ? this.requestsApi.list({ employeeId: own, vacationType: 'VACACION_A_CUENTA' })
      : of([]);
    forkJoin({
      reprogrammings: this.reprogrammingApi.list(),
      programming: programming$,
      aCuenta: aCuenta$,
    }).subscribe({
      next: ({ reprogrammings, programming, aCuenta }) => {
        this.reprogrammings.set(reprogrammings);
        this.programming.set(programming);
        this.ownACuentaRequests.set(
          aCuenta.filter((request) => request.reprogrammingObligation?.status === 'PENDIENTE'),
        );
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(
          apiErrorMessage(error, 'No se pudieron cargar las reprogramaciones.'),
        );
      },
    });
  }

  protected pendingObligationRequests(): VacationRequest[] {
    return this.ownACuentaRequests();
  }

  protected onYearInput(event: Event): void {
    const parsed = Number((event.target as HTMLInputElement).value);
    this.year.set(Number.isInteger(parsed) ? parsed : 0);
  }

  protected onYearChange(): void {
    const value = this.year();
    if (Number.isInteger(value) && value >= 2000 && value <= 2200) {
      this.load();
    }
  }

  protected submitCreate(): void {
    if (this.saving()) {
      return;
    }
    this.formError.set(null);
    this.success.set(null);
    const year = Number(this.year());
    const currentStartDate = this.currentStartDate().trim();
    const currentEndDate = this.currentEndDate().trim();
    const newStartDate = this.newStartDate().trim();
    const newEndDate = this.newEndDate().trim();
    const reason = this.reason().trim();
    if (!Number.isInteger(year) || year < 2000 || year > 2200) {
      this.formError.set('Indique una gestión válida entre 2000 y 2200.');
      return;
    }
    if (!currentStartDate || !currentEndDate || !newStartDate || !newEndDate) {
      this.formError.set('Complete las fechas de la programación actual y la propuesta nueva.');
      return;
    }
    if (reason.length < 3) {
      this.formError.set('El motivo es obligatorio (mínimo 3 caracteres).');
      return;
    }
    this.saving.set(true);
    this.reprogrammingApi
      .create({
        year,
        currentStartDate,
        currentEndDate,
        newStartDate,
        newEndDate,
        reason,
        relatedRequestId: this.relatedRequestId().trim() || null,
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.success.set(
            'Solicitud de reprogramación enviada directamente a RR. HH. La programación vigente no cambia hasta su aprobación.',
          );
          this.currentStartDate.set('');
          this.currentEndDate.set('');
          this.newStartDate.set('');
          this.newEndDate.set('');
          this.reason.set('');
          this.relatedRequestId.set('');
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.formError.set(
            apiErrorMessage(error, 'No se pudo registrar la solicitud de reprogramación.'),
          );
        },
      });
  }

  protected openDecision(
    item: VacationReprogrammingRequest,
    action: ReprogrammingDecisionAction,
  ): void {
    this.decisionTarget.set(item);
    this.decisionAction.set(action);
    this.decisionReason.set('');
    this.decisionError.set(null);
    this.decisionVisible.set(true);
  }

  protected decisionTitle(): string {
    return this.decisionAction() === 'approve'
      ? 'Aprobar reprogramación'
      : 'Rechazar reprogramación';
  }

  protected onDecisionReasonInput(event: Event): void {
    this.decisionReason.set((event.target as HTMLTextAreaElement).value);
  }

  protected confirmDecision(): void {
    const target = this.decisionTarget();
    const action = this.decisionAction();
    if (!target || !action || this.decisionSubmitting()) {
      return;
    }
    const reason = this.decisionReason().trim();
    if (action === 'reject' && reason.length === 0) {
      this.decisionError.set('El rechazo de la reprogramación exige un motivo obligatorio.');
      return;
    }
    this.decisionSubmitting.set(true);
    this.decisionError.set(null);
    const request$ =
      action === 'approve'
        ? this.reprogrammingApi.approve(target.id, reason.length > 0 ? reason : null)
        : this.reprogrammingApi.reject(target.id, reason);
    request$.subscribe({
      next: () => {
        this.decisionSubmitting.set(false);
        this.decisionVisible.set(false);
        this.decisionTarget.set(null);
        this.success.set(
          action === 'approve'
            ? 'Reprogramación aprobada. Se creó una versión nueva sin borrar la programación anterior.'
            : 'Reprogramación rechazada. Se conserva la programación anterior.',
        );
        this.load();
      },
      error: (error: unknown) => {
        this.decisionSubmitting.set(false);
        this.decisionError.set(apiErrorMessage(error, 'No se pudo completar la acción.'));
      },
    });
  }
}
