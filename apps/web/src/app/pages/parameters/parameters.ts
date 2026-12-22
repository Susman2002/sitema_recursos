import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type {
  AccrualRulesOverview,
  AccrualSimulation,
  CreateAccrualVersionRequest,
  CreateEntitlementVersionRequest,
  EntitlementEvaluation,
  VacationAccrualVersion,
  VacationEntitlementVersion,
} from '@rrhh/contracts';
import { forkJoin } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { ApiClient } from '../../core/api-client';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/http-error';

type ParametersTab = 'entitlements' | 'accrual' | 'simulator';

interface RangeForm {
  minYears: number | null;
  maxYears: number | null;
  annualDays: string;
}

interface EntitlementForm {
  effectiveFrom: string;
  sourceReference: string;
  notes: string;
  ranges: RangeForm[];
}

interface RateForm {
  annualEntitlementDays: string;
  dailyRate: string;
}

interface AccrualForm {
  effectiveFrom: string;
  sourceReference: string;
  notes: string;
  rates: RateForm[];
}

interface EvaluationForm {
  recognizedSeniorityDate: string;
  asOfDate: string;
}

interface SimulationForm {
  recognizedSeniorityDate: string;
  fromDate: string;
  toDate: string;
  versionId: string;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultRanges(): RangeForm[] {
  return [
    { minYears: 1, maxYears: 2, annualDays: '15' },
    { minYears: 2, maxYears: 5, annualDays: '20' },
    { minYears: 5, maxYears: 10, annualDays: '30' },
    { minYears: 10, maxYears: null, annualDays: '30' },
  ];
}

function defaultRates(): RateForm[] {
  return [
    { annualEntitlementDays: '15', dailyRate: '0.0625' },
    { annualEntitlementDays: '20', dailyRate: '0.0835' },
    { annualEntitlementDays: '30', dailyRate: '0.125' },
  ];
}

function emptyEntitlementForm(): EntitlementForm {
  return { effectiveFrom: '', sourceReference: '', notes: '', ranges: defaultRanges() };
}

function emptyAccrualForm(): AccrualForm {
  return { effectiveFrom: '', sourceReference: '', notes: '', rates: defaultRates() };
}

@Component({
  selector: 'app-parameters-page',
  imports: [FormsModule, ButtonModule, CardModule, DialogModule, InputTextModule, TagModule],
  templateUrl: './parameters.html',
})
export class ParametersPage implements OnInit {
  private readonly api = inject(ApiClient);
  protected readonly auth = inject(AuthService);

  protected readonly activeTab = signal<ParametersTab>('entitlements');
  protected readonly entitlements = signal<VacationEntitlementVersion[]>([]);
  protected readonly accrual = signal<AccrualRulesOverview | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly success = signal<string | null>(null);

  protected readonly evaluation = signal<EntitlementEvaluation | null>(null);
  protected readonly evaluationError = signal<string | null>(null);
  protected readonly evaluationLoading = signal(false);
  protected evaluationForm: EvaluationForm = { recognizedSeniorityDate: '', asOfDate: todayIso() };

  protected readonly simulation = signal<AccrualSimulation | null>(null);
  protected readonly simulationError = signal<string | null>(null);
  protected readonly simulationLoading = signal(false);
  protected simulationForm: SimulationForm = {
    recognizedSeniorityDate: '',
    fromDate: '',
    toDate: '',
    versionId: '',
  };

  protected readonly entitlementDialogVisible = signal(false);
  protected readonly entitlementFormError = signal<string | null>(null);
  protected readonly entitlementSubmitting = signal(false);
  protected entitlementForm: EntitlementForm = emptyEntitlementForm();

  protected readonly accrualDialogVisible = signal(false);
  protected readonly accrualFormError = signal<string | null>(null);
  protected readonly accrualSubmitting = signal(false);
  protected accrualForm: AccrualForm = emptyAccrualForm();

  ngOnInit(): void {
    this.load();
  }

  protected canWrite(): boolean {
    return this.auth.hasPermission('vacation-rules.write');
  }

  protected setTab(tab: ParametersTab): void {
    this.activeTab.set(tab);
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    forkJoin({
      entitlements: this.api.get<VacationEntitlementVersion[]>('/vacation-rules/entitlements'),
      accrual: this.api.get<AccrualRulesOverview>('/vacation-rules/accrual'),
    }).subscribe({
      next: ({ entitlements, accrual }) => {
        this.entitlements.set(entitlements);
        this.accrual.set(accrual);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudieron cargar los parámetros de vacaciones.'));
      },
    });
  }

  protected versionStatusLabel(status: string): string {
    return status === 'PENDING_RRHH' ? 'Pendiente RR. HH.' : 'Confirmada';
  }

  protected evaluate(): void {
    if (this.evaluationLoading()) {
      return;
    }
    if (!this.evaluationForm.recognizedSeniorityDate) {
      this.evaluationError.set('Indique la fecha reconocida de antigüedad.');
      return;
    }
    this.evaluationLoading.set(true);
    this.evaluationError.set(null);
    this.api
      .post<EntitlementEvaluation>('/vacation-rules/entitlements/evaluate', {
        recognizedSeniorityDate: this.evaluationForm.recognizedSeniorityDate,
        asOfDate: this.evaluationForm.asOfDate || undefined,
      })
      .subscribe({
        next: (result) => {
          this.evaluation.set(result);
          this.evaluationLoading.set(false);
        },
        error: (error: unknown) => {
          this.evaluationLoading.set(false);
          this.evaluationError.set(
            apiErrorMessage(error, 'No se pudo evaluar el derecho de vacaciones.'),
          );
        },
      });
  }

  protected openEntitlementCreate(): void {
    const baseVersion = this.entitlements()[this.entitlements().length - 1];
    this.entitlementForm = {
      effectiveFrom: '',
      sourceReference: '',
      notes: '',
      ranges: baseVersion
        ? baseVersion.ranges.map((range) => ({
            minYears: range.minYears,
            maxYears: range.maxYears,
            annualDays: range.annualDays,
          }))
        : defaultRanges(),
    };
    this.entitlementFormError.set(null);
    this.entitlementDialogVisible.set(true);
  }

  protected addRange(): void {
    this.entitlementForm.ranges = [
      ...this.entitlementForm.ranges,
      { minYears: null, maxYears: null, annualDays: '' },
    ];
  }

  protected removeRange(index: number): void {
    this.entitlementForm.ranges = this.entitlementForm.ranges.filter(
      (_, position) => position !== index,
    );
  }

  protected saveEntitlementVersion(): void {
    if (this.entitlementSubmitting()) {
      return;
    }
    const effectiveFrom = this.entitlementForm.effectiveFrom;
    const sourceReference = this.entitlementForm.sourceReference.trim();
    if (!effectiveFrom || !sourceReference) {
      this.entitlementFormError.set('Indique la vigencia y la referencia de respaldo.');
      return;
    }
    if (this.entitlementForm.ranges.length === 0) {
      this.entitlementFormError.set('Agregue al menos un tramo de antigüedad.');
      return;
    }
    if (
      this.entitlementForm.ranges.some(
        (range) =>
          range.minYears === null ||
          range.minYears < 0 ||
          !range.annualDays.trim() ||
          (range.maxYears !== null && range.maxYears <= range.minYears),
      )
    ) {
      this.entitlementFormError.set(
        'Revise los tramos: antigüedad mínima, máxima mayor que la mínima y días anuales.',
      );
      return;
    }

    this.entitlementSubmitting.set(true);
    this.entitlementFormError.set(null);
    this.api
      .post<VacationEntitlementVersion>(
        '/vacation-rules/entitlements',
        {
          effectiveFrom,
          sourceReference,
          notes: this.entitlementForm.notes.trim() || null,
          ranges: this.entitlementForm.ranges.map((range) => ({
            minYears: range.minYears as number,
            maxYears: range.maxYears,
            annualDays: range.annualDays.trim(),
          })),
        } satisfies CreateEntitlementVersionRequest,
      )
      .subscribe({
        next: () => {
          this.entitlementSubmitting.set(false);
          this.entitlementDialogVisible.set(false);
          this.success.set('Versión de escala de derechos registrada como PENDING_RRHH.');
          this.load();
        },
        error: (error: unknown) => {
          this.entitlementSubmitting.set(false);
          this.entitlementFormError.set(
            apiErrorMessage(error, 'No se pudo registrar la versión de escala.'),
          );
        },
      });
  }

  protected openAccrualCreate(): void {
    const overview = this.accrual();
    const baseVersion = overview?.versions[overview.versions.length - 1] as
      | VacationAccrualVersion
      | undefined;
    this.accrualForm = {
      effectiveFrom: '',
      sourceReference: '',
      notes: '',
      rates: baseVersion
        ? baseVersion.rates.map((rate) => ({
            annualEntitlementDays: rate.annualEntitlementDays,
            dailyRate: rate.dailyRate,
          }))
        : defaultRates(),
    };
    this.accrualFormError.set(null);
    this.accrualDialogVisible.set(true);
  }

  protected addRate(): void {
    this.accrualForm.rates = [
      ...this.accrualForm.rates,
      { annualEntitlementDays: '', dailyRate: '' },
    ];
  }

  protected removeRate(index: number): void {
    this.accrualForm.rates = this.accrualForm.rates.filter(
      (_, position) => position !== index,
    );
  }

  protected saveAccrualVersion(): void {
    if (this.accrualSubmitting()) {
      return;
    }
    const effectiveFrom = this.accrualForm.effectiveFrom;
    const sourceReference = this.accrualForm.sourceReference.trim();
    if (!effectiveFrom || !sourceReference) {
      this.accrualFormError.set('Indique la vigencia y la referencia de respaldo.');
      return;
    }
    if (
      this.accrualForm.rates.length === 0 ||
      this.accrualForm.rates.some(
        (rate) => !rate.annualEntitlementDays.trim() || !rate.dailyRate.trim(),
      )
    ) {
      this.accrualFormError.set('Complete el derecho anual y la tasa diaria de cada fila.');
      return;
    }

    this.accrualSubmitting.set(true);
    this.accrualFormError.set(null);
    this.api
      .post<VacationAccrualVersion>(
        '/vacation-rules/accrual',
        {
          effectiveFrom,
          sourceReference,
          notes: this.accrualForm.notes.trim() || null,
          rates: this.accrualForm.rates.map((rate) => ({
            annualEntitlementDays: rate.annualEntitlementDays.trim(),
            dailyRate: rate.dailyRate.trim(),
          })),
        } satisfies CreateAccrualVersionRequest,
      )
      .subscribe({
        next: () => {
          this.accrualSubmitting.set(false);
          this.accrualDialogVisible.set(false);
          this.success.set('Versión de tasas registrada como PENDING_RRHH.');
          this.load();
        },
        error: (error: unknown) => {
          this.accrualSubmitting.set(false);
          this.accrualFormError.set(
            apiErrorMessage(error, 'No se pudo registrar la versión de tasas.'),
          );
        },
      });
  }

  protected simulate(): void {
    if (this.simulationLoading()) {
      return;
    }
    const { recognizedSeniorityDate, fromDate, toDate, versionId } = this.simulationForm;
    if (!recognizedSeniorityDate || !fromDate || !toDate) {
      this.simulationError.set('Complete la antigüedad reconocida y el rango de simulación.');
      return;
    }
    this.simulationLoading.set(true);
    this.simulationError.set(null);
    this.api
      .post<AccrualSimulation>('/vacation-rules/accrual/simulate', {
        recognizedSeniorityDate,
        fromDate,
        toDate,
        versionId: versionId || undefined,
      })
      .subscribe({
        next: (result) => {
          this.simulation.set(result);
          this.simulationLoading.set(false);
        },
        error: (error: unknown) => {
          this.simulationLoading.set(false);
          this.simulationError.set(
            apiErrorMessage(error, 'No se pudo ejecutar la simulación de devengamiento.'),
          );
        },
      });
  }
}
