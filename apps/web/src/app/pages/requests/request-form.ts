import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, type FormControl, type FormGroup } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type {
  CreateVacationRequestInput,
  Employee,
  TwoHoursDayMoment,
  UpdateVacationRequestInput,
  VacationBalanceSummary,
  VacationDayPortion,
  VacationRequest,
  VacationRequestActiveBlock,
  VacationRequestAttachment,
  VacationRequestPreview,
  VacationRequestRules,
  VacationRequestType,
  VacationRequestUsage,
} from '@rrhh/contracts';
import {
  TWO_HOURS_ALLOWED_MINUTES,
  VACATION_DAY_PORTIONS,
  VACATION_REQUEST_TYPES,
} from '@rrhh/contracts';
import { catchError, forkJoin, of, switchMap } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { ApiClient } from '../../core/api-client';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/http-error';
import { triggerBlobDownload } from '../../core/download';
import { laborRelationSummary } from '../../core/labor-relation';
import { VacationRequestsApi } from '../../core/vacation-requests.api';
import {
  REQUEST_ATTACHMENT_MAX_BYTES,
  formatFileSize,
  validateAttachmentSelection,
} from './request-attachments';
import {
  DAY_MOMENT_LABELS,
  DAY_PORTION_LABELS,
  VACATION_REQUEST_STATUS_LABELS,
  VACATION_TYPE_LABELS,
  formatMinutesLabel,
} from './request-labels';

type RequestFormGroup = FormGroup<{
  vacationType: FormControl<VacationRequestType>;
  startDate: FormControl<string>;
  endDate: FormControl<string>;
  portion: FormControl<VacationDayPortion>;
  minutes: FormControl<number>;
  dayMoment: FormControl<TwoHoursDayMoment>;
  firstMarkTime: FormControl<string>;
  secondMarkTime: FormControl<string>;
  justification: FormControl<string>;
  days: FormControl<string>;
}>;

function currentYear(): number {
  return new Date().getFullYear();
}

function isVacationType(type: VacationRequestType): boolean {
  return type === 'VACACION_A_CUENTA' || type === 'VACACION_PROGRAMADA';
}

function clockPattern(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

@Component({
  selector: 'app-request-form',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    ButtonModule,
    CardModule,
    DialogModule,
    InputTextModule,
    TagModule,
  ],
  templateUrl: './request-form.html',
})
export class RequestFormPage implements OnInit {
  private readonly api = inject(VacationRequestsApi);
  private readonly http = inject(ApiClient);
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly auth = inject(AuthService);

  protected readonly typeOptions = VACATION_REQUEST_TYPES;
  protected readonly portionOptions = VACATION_DAY_PORTIONS;
  protected readonly minuteOptions = TWO_HOURS_ALLOWED_MINUTES;
  protected readonly momentOptions: readonly TwoHoursDayMoment[] = [
    'INICIO_JORNADA',
    'MEDIO_JORNADA',
    'FINAL_JORNADA',
  ];
  protected readonly typeLabels = VACATION_TYPE_LABELS;
  protected readonly statusLabels = VACATION_REQUEST_STATUS_LABELS;
  protected readonly portionLabels = DAY_PORTION_LABELS;
  protected readonly momentLabels = DAY_MOMENT_LABELS;
  protected readonly maxAttachmentBytes = REQUEST_ATTACHMENT_MAX_BYTES;
  protected readonly formatFileSize = formatFileSize;
  protected readonly formatMinutes = formatMinutesLabel;
  protected readonly laborRelationSummary = laborRelationSummary;

  protected readonly form: RequestFormGroup = this.buildForm();
  protected readonly vacationType = signal<VacationRequestType>('PERMISO_CON_GOCE');
  protected readonly portion = signal<VacationDayPortion>('DIA_COMPLETO');
  protected readonly dayMoment = signal<TwoHoursDayMoment>('INICIO_JORNADA');
  protected readonly startDate = signal('');
  protected readonly minutes = signal(60);
  protected readonly legacyMode = signal(false);
  protected readonly requestId = signal<string | null>(null);
  protected readonly loadedRequest = signal<VacationRequest | null>(null);
  protected readonly editing = computed(() => this.requestId() !== null);
  protected readonly attachments = signal<VacationRequestAttachment[]>([]);
  protected readonly rules = signal<VacationRequestRules | null>(null);
  protected readonly balance = signal<VacationBalanceSummary | null>(null);
  protected readonly usage = signal<VacationRequestUsage | null>(null);
  protected readonly activeBlocks = signal<VacationRequestActiveBlock[]>([]);
  protected readonly selectedFile = signal<File | null>(null);
  protected readonly preview = signal<VacationRequestPreview | null>(null);
  protected readonly employee = signal<Employee | null>(null);
  protected readonly currentSupervisor = computed(
    () => this.employee()?.currentSupervisor ?? null,
  );
  protected readonly isEventual = computed(
    () => this.employee()?.laborRelationType === 'EVENTUAL',
  );
  protected readonly twoHoursBlocked = computed(
    () => this.isEventual() && this.vacationType() === 'DOS_HORAS_ADMINISTRATIVAS',
  );

  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly previewing = signal(false);
  protected readonly submitting = signal(false);
  protected readonly uploading = signal(false);
  protected readonly deletingAttachmentId = signal<string | null>(null);
  protected readonly confirmVisible = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly success = signal<string | null>(null);
  protected readonly formError = signal<string | null>(null);
  protected readonly attachmentError = signal<string | null>(null);
  protected readonly submitError = signal<string | null>(null);

  ngOnInit(): void {
    this.subscribeToFormChanges();
    this.readNavigationMessage();
    this.loadContext();
    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      this.requestId.set(id);
      this.loadRequest(id);
    } else {
      const queryType = this.route.snapshot.queryParamMap.get('type');
      if (queryType && (VACATION_REQUEST_TYPES as readonly string[]).includes(queryType)) {
        this.setVacationType(queryType as VacationRequestType);
      }
    }
  }

  private buildForm() {
    return this.fb.nonNullable.group({
      vacationType: this.fb.nonNullable.control<VacationRequestType>('PERMISO_CON_GOCE'),
      startDate: this.fb.nonNullable.control(''),
      endDate: this.fb.nonNullable.control(''),
      portion: this.fb.nonNullable.control<VacationDayPortion>('DIA_COMPLETO'),
      minutes: this.fb.nonNullable.control(60),
      dayMoment: this.fb.nonNullable.control<TwoHoursDayMoment>('INICIO_JORNADA'),
      firstMarkTime: this.fb.nonNullable.control(''),
      secondMarkTime: this.fb.nonNullable.control(''),
      justification: this.fb.nonNullable.control(''),
      days: this.fb.nonNullable.control(''),
    });
  }

  private subscribeToFormChanges(): void {
    this.form.controls.vacationType.valueChanges.subscribe((type) => {
      this.setVacationType(type);
      this.preview.set(null);
      this.formError.set(null);
      if (this.legacyMode()) {
        return;
      }
      if (type === 'PERMISO_CON_GOCE' || isVacationType(type)) {
        this.form.controls.portion.setValue('DIA_COMPLETO', { emitEvent: false });
        this.portion.set('DIA_COMPLETO');
      }
    });
    this.form.controls.portion.valueChanges.subscribe((portion) => {
      this.portion.set(portion);
      this.preview.set(null);
    });
    this.form.controls.dayMoment.valueChanges.subscribe((moment) => {
      this.dayMoment.set(moment);
      this.preview.set(null);
    });
    this.form.valueChanges.subscribe(() => {
      this.syncBalanceInputs();
      this.preview.set(null);
      this.formError.set(null);
    });
  }

  private syncBalanceInputs(): void {
    const value = this.form.getRawValue();
    this.startDate.set(value.startDate);
    this.minutes.set(Number(value.minutes));
  }

  private setVacationType(type: VacationRequestType): void {
    this.vacationType.set(type);
    if (this.form.controls.vacationType.value !== type) {
      this.form.controls.vacationType.setValue(type, { emitEvent: false });
    }
  }

  private readNavigationMessage(): void {
    if (typeof window === 'undefined') {
      return;
    }
    const state = window.history.state as { message?: unknown } | null;
    if (state && typeof state.message === 'string' && state.message.trim().length > 0) {
      this.success.set(state.message);
    }
  }

  private loadContext(): void {
    const own = this.auth.user()?.employeeId ?? null;
    const year = currentYear();
    forkJoin({
      rules: this.api.getRules(),
      employee: own
        ? this.http.get<Employee>('/employees/me').pipe(catchError(() => of(null)))
        : of(null),
      activeBlocks: own ? this.api.getActiveBlocks(own) : of([]),
      balance: own
        ? this.api
            .getBalanceSummary(own, year)
            .pipe(catchError(() => of(null)))
        : of(null),
      usage: own
        ? this.api
            .getUsage({ employeeId: own, year })
            .pipe(catchError(() => of(null)))
        : of(null),
    }).subscribe({
      next: ({ rules, employee, activeBlocks, balance, usage }) => {
        this.rules.set(rules);
        this.employee.set(employee);
        this.activeBlocks.set(activeBlocks);
        this.balance.set(balance);
        this.usage.set(usage);
      },
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error, 'No se pudieron cargar las reglas de boletas.'));
      },
    });
  }

  private loadRequest(id: string): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.getById(id).subscribe({
      next: (request) => {
        this.loadedRequest.set(request);
        const own = this.auth.user()?.employeeId ?? null;
        if (request.employeeId !== own) {
          this.loading.set(false);
          this.error.set('Solo puede editar sus propios borradores.');
          return;
        }
        if (request.status !== 'BORRADOR') {
          this.loading.set(false);
          this.error.set(
            `La solicitud está en estado ${this.statusLabels[request.status]}; su edición está bloqueada.`,
          );
          return;
        }
        this.requestId.set(request.id);
        this.attachments.set(request.attachments);
        this.setVacationType(request.vacationType);
        const legacy =
          isVacationType(request.vacationType) && request.startDate === null && request.days !== null;
        this.legacyMode.set(legacy);
        if (legacy) {
          this.form.patchValue(
            {
              days: request.days ?? '',
              justification: request.justification ?? '',
            },
            { emitEvent: false },
          );
          this.startDate.set('');
          this.minutes.set(60);
        } else {
          this.form.patchValue(
            {
              startDate: request.startDate ?? '',
              endDate: request.endDate ?? '',
              portion: request.portion ?? 'DIA_COMPLETO',
              minutes: request.minutes ?? 60,
              dayMoment: request.dayMoment ?? 'INICIO_JORNADA',
              firstMarkTime: request.firstMarkTime ?? '',
              secondMarkTime: request.secondMarkTime ?? '',
              justification: request.justification ?? '',
            },
            { emitEvent: false },
          );
          this.portion.set(request.portion ?? 'DIA_COMPLETO');
          this.dayMoment.set(request.dayMoment ?? 'INICIO_JORNADA');
          this.startDate.set(request.startDate ?? '');
          this.minutes.set(request.minutes ?? 60);
        }
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudo cargar la solicitud.'));
      },
    });
  }

  protected canWrite(): boolean {
    return this.auth.hasPermission('vacation-requests.write');
  }

  protected isVacation(): boolean {
    return isVacationType(this.vacationType());
  }

  protected isPermiso(): boolean {
    return this.vacationType() === 'PERMISO_CON_GOCE';
  }

  protected isTwoHours(): boolean {
    return this.vacationType() === 'DOS_HORAS_ADMINISTRATIVAS';
  }

  protected blockingForCurrentType(): VacationRequestActiveBlock | null {
    const currentId = this.requestId();
    return (
      this.activeBlocks().find(
        (block) => block.vacationType === this.vacationType() && block.requestId !== currentId,
      ) ?? null
    );
  }

  protected needsAttachment(): boolean {
    return this.isPermiso();
  }

  protected hasAttachment(): boolean {
    return this.attachments().length > 0;
  }

  protected typeHelp(): string {
    switch (this.vacationType()) {
      case 'PERMISO_CON_GOCE':
        return 'Un solo día hábil, completo o medio día. Máximo 2 días por gestión anual. Requiere documento de respaldo digitalizado (PDF, PNG o JPEG) antes de enviar.';
      case 'DOS_HORAS_ADMINISTRATIVAS':
        return 'Bloques de 30, 60, 90 o 120 minutos; máximo 120 minutos por mes. Con al menos 24 horas de anticipación la modalidad es NORMAL; con menos, EMERGENCIA con justificación obligatoria. No disponible para funcionarios con relación laboral Eventual.';
      case 'VACACION_A_CUENTA':
        return 'Medio día o día completo dentro de un rango, con saldo disponible (nunca futuro). Máximo 5 días por gestión y al menos 24 horas de anticipación. Requiere justificación y genera una obligación de reprogramación.';
      case 'VACACION_PROGRAMADA':
        return 'Rango o fracción autorizada; se descuentan los días laborables efectivos. Requiere saldo disponible y justificación. La planificación para la gestión siguiente sigue el proceso institucional.';
    }
  }

  protected modalityHint(): string {
    const startDate = this.form.controls.startDate.value;
    if (!startDate) {
      return 'La modalidad se calcula en el servidor al guardar o enviar.';
    }
    const start = new Date(`${startDate}T00:00:00`);
    if (Number.isNaN(start.getTime())) {
      return 'Indique una fecha válida para calcular la modalidad.';
    }
    const hours = (start.getTime() - Date.now()) / 3_600_000;
    return hours >= 24
      ? 'Con la fecha indicada corresponde modalidad NORMAL (al menos 24 horas de anticipación).'
      : 'Con la fecha indicada corresponde modalidad EMERGENCIA (menos de 24 horas): la justificación es obligatoria.';
  }

  protected buildPayload(): CreateVacationRequestInput | null {
    this.formError.set(null);
    const value = this.form.getRawValue();
    const type = value.vacationType;
    const justification = value.justification.trim();

    if (type === 'DOS_HORAS_ADMINISTRATIVAS' && this.isEventual()) {
      this.formError.set(
        'Los funcionarios con relación laboral Eventual no pueden solicitar dos horas administrativas.',
      );
      return null;
    }

    if (this.legacyMode()) {
      const days = value.days.trim();
      const parsedDays = Number(days);
      if (!Number.isFinite(parsedDays) || parsedDays <= 0) {
        this.formError.set('Indique una cantidad de días mayor a cero.');
        return null;
      }
      if (justification.length < 3) {
        this.formError.set('La justificación debe tener al menos 3 caracteres.');
        return null;
      }
      return {
        vacationType: type,
        year: this.loadedRequest()?.year ?? currentYear(),
        days,
        justification,
      };
    }

    const startDate = value.startDate;
    if (!startDate) {
      this.formError.set('Seleccione la fecha de la boleta.');
      return null;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      this.formError.set('La fecha inicial no tiene un formato válido (YYYY-MM-DD).');
      return null;
    }
    const year = Number(startDate.slice(0, 4));
    if (!Number.isInteger(year) || year < 2000 || year > 2200) {
      this.formError.set('La gestión de la fecha debe estar entre 2000 y 2200.');
      return null;
    }

    if (type === 'PERMISO_CON_GOCE') {
      if (justification.length > 0 && justification.length < 3) {
        this.formError.set('La justificación, si se indica, debe tener al menos 3 caracteres.');
        return null;
      }
      return {
        vacationType: type,
        year,
        startDate,
        endDate: startDate,
        portion: value.portion,
        justification: justification.length > 0 ? justification : undefined,
      };
    }

    if (type === 'DOS_HORAS_ADMINISTRATIVAS') {
      if (!(TWO_HOURS_ALLOWED_MINUTES as readonly number[]).includes(Number(value.minutes))) {
        this.formError.set('Seleccione un bloque de 30, 60, 90 o 120 minutos.');
        return null;
      }
      if (!clockPattern(value.firstMarkTime)) {
        this.formError.set('Indique la hora del primer marcado en formato HH:MM.');
        return null;
      }
      if (value.dayMoment === 'MEDIO_JORNADA') {
        if (!clockPattern(value.secondMarkTime)) {
          this.formError.set('Indique la hora del segundo marcado en formato HH:MM.');
          return null;
        }
        if (value.secondMarkTime <= value.firstMarkTime) {
          this.formError.set('El segundo marcado debe ser posterior al primero.');
          return null;
        }
      }
      if (justification.length > 0 && justification.length < 3) {
        this.formError.set('La justificación debe tener al menos 3 caracteres.');
        return null;
      }
      return {
        vacationType: type,
        year,
        startDate,
        endDate: startDate,
        minutes: Number(value.minutes),
        dayMoment: value.dayMoment,
        firstMarkTime: value.firstMarkTime,
        secondMarkTime:
          value.dayMoment === 'MEDIO_JORNADA' ? value.secondMarkTime : undefined,
        justification: justification.length > 0 ? justification : undefined,
      };
    }

    if (justification.length < 3) {
      this.formError.set('La justificación de la vacación debe tener al menos 3 caracteres.');
      return null;
    }
    const endDate = value.portion === 'MEDIO_DIA' ? startDate : value.endDate;
    if (!endDate) {
      this.formError.set('Seleccione la fecha final del rango de vacaciones.');
      return null;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      this.formError.set('La fecha final no tiene un formato válido (YYYY-MM-DD).');
      return null;
    }
    if (endDate < startDate) {
      this.formError.set('La fecha final no puede ser anterior a la fecha inicial.');
      return null;
    }
    if (Number(endDate.slice(0, 4)) !== year) {
      this.formError.set('El rango debe pertenecer a una misma gestión.');
      return null;
    }
    return {
      vacationType: type,
      year,
      startDate,
      endDate,
      portion: value.portion,
      justification,
    };
  }

  protected runPreview(): void {
    if (this.previewing() || this.saving() || this.submitting()) {
      return;
    }
    const payload = this.buildPayload();
    if (!payload) {
      return;
    }
    this.previewing.set(true);
    this.formError.set(null);
    this.api.preview(payload).subscribe({
      next: (preview) => {
        this.previewing.set(false);
        this.preview.set(preview);
      },
      error: (error: unknown) => {
        this.previewing.set(false);
        this.formError.set(apiErrorMessage(error, 'No se pudo previsualizar la solicitud.'));
      },
    });
  }

  protected saveDraft(): void {
    if (this.saving() || this.submitting()) {
      return;
    }
    const payload = this.buildPayload();
    if (!payload) {
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    this.success.set(null);
    const id = this.requestId();
    const request$ = id
      ? this.api.update(id, payload as UpdateVacationRequestInput)
      : this.api.create(payload);
    request$.subscribe({
      next: (request) => {
        this.saving.set(false);
        this.loadedRequest.set(request);
        this.attachments.set(request.attachments);
        if (!id) {
          this.requestId.set(request.id);
          void this.router.navigate(['/solicitudes', request.id, 'editar'], {
            replaceUrl: true,
            state: { message: 'Borrador guardado. Ya puede adjuntar el documento de respaldo.' },
          });
          return;
        }
        this.success.set('Borrador actualizado. No se reservó saldo.');
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudo guardar el borrador.'));
      },
    });
  }

  private balanceErrorFor(
    type: VacationRequestType,
    year: number,
    startDate: string | null,
    minutes: number | null,
  ): string | null {
    const summary = this.balance();
    const current = this.usage();
    if (
      type === 'PERMISO_CON_GOCE' &&
      current &&
      year === current.year &&
      Number(current.permitAvailableDays) <= 0
    ) {
      return `No tiene días disponibles de permiso con goce de haberes en la gestión ${current.year}.`;
    }
    if (
      type === 'DOS_HORAS_ADMINISTRATIVAS' &&
      current &&
      startDate &&
      startDate.slice(0, 7) === current.month
    ) {
      const requested = minutes ?? 0;
      if (requested > current.twoHoursAvailableMinutes) {
        return `No tiene cupo suficiente de dos horas administrativas en ${current.month}: disponible ${formatMinutesLabel(current.twoHoursAvailableMinutes)}, solicitado ${requested} min.`;
      }
    }
    if (isVacationType(type)) {
      if (summary && year === summary.year && Number(summary.availableDays) <= 0) {
        return `No tiene saldo de vacaciones disponible en la gestión ${summary.year}.`;
      }
      if (
        type === 'VACACION_A_CUENTA' &&
        current &&
        year === current.year &&
        Number(current.aCuentaAvailableDays) <= 0
      ) {
        return `No tiene cupo anual disponible de vacación a cuenta en la gestión ${current.year}.`;
      }
    }
    return null;
  }

  protected readonly balanceWarning = computed<string | null>(() => {
    const type = this.vacationType();
    if (this.legacyMode()) {
      return this.balanceErrorFor(type, this.loadedRequest()?.year ?? currentYear(), null, null);
    }
    const startDate = this.startDate();
    const validStart = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : null;
    const year = validStart
      ? Number(validStart.slice(0, 4))
      : (this.loadedRequest()?.year ?? currentYear());
    const currentUsage = this.usage();
    const effectiveStart = validStart ?? (currentUsage ? `${currentUsage.month}-01` : null);
    return this.balanceErrorFor(type, year, effectiveStart, this.minutes());
  });

  private balancePrecheck(payload: CreateVacationRequestInput): string | null {
    return this.balanceErrorFor(
      payload.vacationType,
      payload.year,
      typeof payload.startDate === 'string' ? payload.startDate : null,
      payload.minutes ?? null,
    );
  }

  protected openSend(): void {
    if (this.saving() || this.submitting() || this.previewing()) {
      return;
    }
    const payload = this.buildPayload();
    if (!payload) {
      return;
    }
    if (payload.vacationType === 'PERMISO_CON_GOCE') {
      if (!this.requestId()) {
        this.formError.set(
          'Guarde primero el borrador y adjunte el documento de respaldo digitalizado antes de enviar el permiso.',
        );
        return;
      }
      if (!this.hasAttachment()) {
        this.formError.set(
          'El permiso con goce de haberes requiere al menos un documento de respaldo adjunto antes de enviarse.',
        );
        return;
      }
    }
    const blocking = this.blockingForCurrentType();
    if (blocking) {
      this.formError.set(
        `Ya existe una boleta activa de ${this.typeLabels[blocking.vacationType]} en estado ${this.statusLabels[blocking.status]}; no se puede enviar otra del mismo tipo hasta su resolución.`,
      );
      return;
    }
    const balanceError = this.balancePrecheck(payload);
    if (balanceError) {
      this.formError.set(balanceError);
      return;
    }
    if (!this.currentSupervisor()) {
      this.formError.set(
        'No tiene un superior inmediato vigente asignado por RR. HH. Puede guardar el borrador, pero no enviar la boleta hasta contar con un superior asignado.',
      );
      return;
    }
    this.previewing.set(true);
    this.formError.set(null);
    this.api.preview(payload).subscribe({
      next: (preview) => {
        this.previewing.set(false);
        this.preview.set(preview);
        if (!preview.valid) {
          this.formError.set(
            preview.errors[0]?.message ?? 'La solicitud no es válida; revise los datos.',
          );
          return;
        }
        this.submitError.set(null);
        this.confirmVisible.set(true);
      },
      error: (error: unknown) => {
        this.previewing.set(false);
        this.formError.set(apiErrorMessage(error, 'No se pudo validar la solicitud.'));
      },
    });
  }

  protected confirmSubmit(): void {
    if (this.submitting()) {
      return;
    }
    const payload = this.buildPayload();
    if (!payload) {
      this.confirmVisible.set(false);
      return;
    }
    this.submitting.set(true);
    this.submitError.set(null);
    const id = this.requestId();
    const submitted$ = id
      ? this.api
          .update(id, payload as UpdateVacationRequestInput)
          .pipe(switchMap(() => this.api.submit(id)))
      : this.api.create(payload).pipe(
          switchMap((created) => {
            this.requestId.set(created.id);
            return this.api.submit(created.id);
          }),
        );
    submitted$.subscribe({
      next: (request) => {
        this.submitting.set(false);
        this.confirmVisible.set(false);
        void this.router.navigate(['/solicitudes', request.id], {
          state: {
            message:
              'Boleta enviada. Queda en estado ELABORADO, con edición y eliminación bloqueadas; si consume vacaciones, el saldo quedó reservado.',
          },
        });
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.submitError.set(apiErrorMessage(error, 'No se pudo enviar la boleta.'));
      },
    });
  }

  protected onFileSelected(event: Event): void {
    this.attachmentError.set(null);
    const input = event.target as HTMLInputElement;
    const file = input.files && input.files.length > 0 ? input.files[0] : null;
    if (!file) {
      this.selectedFile.set(null);
      return;
    }
    const validation = validateAttachmentSelection(file);
    if (validation) {
      this.attachmentError.set(validation);
      this.selectedFile.set(null);
      input.value = '';
      return;
    }
    this.selectedFile.set(file);
  }

  protected uploadSelected(): void {
    const file = this.selectedFile();
    const id = this.requestId();
    if (!file) {
      this.attachmentError.set('Seleccione un archivo PDF, PNG o JPEG.');
      return;
    }
    if (!id) {
      this.attachmentError.set('Guarde el borrador antes de adjuntar documentos.');
      return;
    }
    if (this.uploading()) {
      return;
    }
    this.uploading.set(true);
    this.attachmentError.set(null);
    this.api.uploadAttachment(id, file).subscribe({
      next: (attachment) => {
        this.uploading.set(false);
        this.selectedFile.set(null);
        this.attachments.update((current) => [...current, attachment]);
        this.success.set('Documento adjuntado al borrador.');
      },
      error: (error: unknown) => {
        this.uploading.set(false);
        this.attachmentError.set(apiErrorMessage(error, 'No se pudo adjuntar el documento.'));
      },
    });
  }

  protected downloadAttachment(attachment: VacationRequestAttachment): void {
    const id = this.requestId();
    if (!id) {
      return;
    }
    this.attachmentError.set(null);
    this.api.downloadAttachment(id, attachment.id).subscribe({
      next: (blob) => triggerBlobDownload(blob, attachment.fileName),
      error: (error: unknown) => {
        this.attachmentError.set(apiErrorMessage(error, 'No se pudo descargar el adjunto.'));
      },
    });
  }

  protected deleteAttachment(attachment: VacationRequestAttachment): void {
    const id = this.requestId();
    if (!id || this.deletingAttachmentId()) {
      return;
    }
    this.deletingAttachmentId.set(attachment.id);
    this.attachmentError.set(null);
    this.api.deleteAttachment(id, attachment.id).subscribe({
      next: () => {
        this.deletingAttachmentId.set(null);
        this.attachments.update((current) => current.filter((item) => item.id !== attachment.id));
        this.success.set('Adjunto eliminado del borrador.');
      },
      error: (error: unknown) => {
        this.deletingAttachmentId.set(null);
        this.attachmentError.set(apiErrorMessage(error, 'No se pudo eliminar el adjunto.'));
      },
    });
  }

  protected goBack(): string {
    return this.requestId() ? `/solicitudes/${this.requestId()}` : '/solicitudes/lista';
  }
}
