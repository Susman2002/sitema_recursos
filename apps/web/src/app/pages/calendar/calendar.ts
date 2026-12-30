import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type {
  CalendarDay,
  CalendarRangeCheck,
  CalendarRequestType,
  CalendarSettings,
  CreateCalendarYearRequest,
  CreateHolidayRequest,
  Holiday,
  HolidayImportItem,
  HolidayPolicy,
  ImportHolidaysRequest,
  UpdateCalendarYearRequest,
  UpdateHolidayRequest,
  WorkCalendarYear,
} from '@rrhh/contracts';
import { CALENDAR_REQUEST_TYPES } from '@rrhh/contracts';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { ApiClient } from '../../core/api-client';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/http-error';

interface YearForm {
  id: string | null;
  year: number | null;
  name: string;
  notes: string;
  active: boolean;
}

interface HolidayForm {
  id: string | null;
  year: number;
  date: string;
  name: string;
  isOfficial: boolean;
  notes: string;
}

interface ImportForm {
  sourceReference: string;
  replaceExisting: boolean;
  lines: string;
}

interface RangeCheckForm {
  startDate: string;
  endDate: string;
  requestType: CalendarRequestType;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

@Component({
  selector: 'app-calendar-page',
  imports: [FormsModule, ButtonModule, CardModule, DialogModule, InputTextModule, TagModule],
  templateUrl: './calendar.html',
})
export class CalendarPage implements OnInit {
  private readonly api = inject(ApiClient);
  protected readonly auth = inject(AuthService);

  protected readonly requestTypes = CALENDAR_REQUEST_TYPES;

  protected readonly settings = signal<CalendarSettings | null>(null);
  protected readonly policyModel = signal('');
  protected readonly savingPolicy = signal(false);
  protected readonly policyError = signal<string | null>(null);

  protected readonly years = signal<WorkCalendarYear[]>([]);
  protected readonly selectedYear = signal<number | null>(null);
  protected readonly holidays = signal<Holiday[]>([]);
  protected readonly loadingYears = signal(false);
  protected readonly loadingHolidays = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly success = signal<string | null>(null);

  protected readonly yearDialogVisible = signal(false);
  protected readonly yearSubmitting = signal(false);
  protected readonly yearFormError = signal<string | null>(null);
  protected yearForm: YearForm = this.emptyYearForm();

  protected readonly holidayDialogVisible = signal(false);
  protected readonly holidaySubmitting = signal(false);
  protected readonly holidayFormError = signal<string | null>(null);
  protected holidayForm: HolidayForm = this.emptyHolidayForm();

  protected readonly importDialogVisible = signal(false);
  protected readonly importSubmitting = signal(false);
  protected readonly importFormError = signal<string | null>(null);
  protected importForm: ImportForm = { sourceReference: '', replaceExisting: false, lines: '' };

  protected dayDate = todayIso();
  protected readonly dayLoading = signal(false);
  protected readonly dayError = signal<string | null>(null);
  protected readonly dayResult = signal<CalendarDay | null>(null);

  protected rangeForm: RangeCheckForm = {
    startDate: todayIso(),
    endDate: todayIso(),
    requestType: 'PERMISO',
  };
  protected readonly rangeLoading = signal(false);
  protected readonly rangeError = signal<string | null>(null);
  protected readonly rangeResult = signal<CalendarRangeCheck | null>(null);

  ngOnInit(): void {
    this.loadSettings();
    this.loadYears();
  }

  protected canWrite(): boolean {
    return this.auth.hasPermission('calendar.write');
  }

  protected policyLabel(policy: HolidayPolicy | null): string {
    if (policy === 'EXCLUIR') {
      return 'EXCLUIR (no descuenta el feriado)';
    }
    if (policy === 'BLOQUEAR') {
      return 'BLOQUEAR (impide rangos con feriado)';
    }
    return 'Sin definir (bloquea rangos con feriados)';
  }

  protected loadSettings(): void {
    this.api.get<CalendarSettings>('/calendar/settings').subscribe({
      next: (settings) => {
        this.settings.set(settings);
        this.policyModel.set(settings.holidayInVacationRangePolicy ?? '');
      },
      error: (error: unknown) => {
        this.policyError.set(apiErrorMessage(error, 'No se pudo cargar la política de feriados.'));
      },
    });
  }

  protected savePolicy(): void {
    if (this.savingPolicy() || !this.canWrite()) {
      return;
    }
    const current = this.policyModel();
    const policy: HolidayPolicy | null =
      current === 'EXCLUIR' || current === 'BLOQUEAR' ? current : null;
    this.savingPolicy.set(true);
    this.policyError.set(null);
    this.success.set(null);
    this.api
      .patch<CalendarSettings>('/calendar/settings', { holidayInVacationRangePolicy: policy })
      .subscribe({
        next: (settings) => {
          this.settings.set(settings);
          this.policyModel.set(settings.holidayInVacationRangePolicy ?? '');
          this.savingPolicy.set(false);
          this.success.set('Política de feriados actualizada.');
        },
        error: (error: unknown) => {
          this.savingPolicy.set(false);
          this.policyError.set(apiErrorMessage(error, 'No se pudo guardar la política.'));
        },
      });
  }

  protected loadYears(): void {
    this.loadingYears.set(true);
    this.error.set(null);
    this.api.get<WorkCalendarYear[]>('/calendar/years').subscribe({
      next: (years) => {
        this.years.set(years);
        const current = this.selectedYear();
        const keep = current !== null && years.some((item) => item.year === current);
        const nextYear = keep ? current : (years[0]?.year ?? null);
        this.selectedYear.set(nextYear);
        this.loadingYears.set(false);
        if (nextYear !== null) {
          this.loadHolidays(nextYear);
        } else {
          this.holidays.set([]);
        }
      },
      error: (error: unknown) => {
        this.loadingYears.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudieron cargar las gestiones laborales.'));
      },
    });
  }

  protected onYearChange(value: string | number): void {
    const parsed = Number(value);
    const next = Number.isInteger(parsed) ? parsed : null;
    this.selectedYear.set(next);
    this.dayResult.set(null);
    this.rangeResult.set(null);
    if (next !== null) {
      this.loadHolidays(next);
    } else {
      this.holidays.set([]);
    }
  }

  protected loadHolidays(year = this.selectedYear()): void {
    if (year === null) {
      this.holidays.set([]);
      return;
    }
    this.loadingHolidays.set(true);
    this.api.get<Holiday[]>(`/calendar/holidays?year=${year}`).subscribe({
      next: (holidays) => {
        this.holidays.set(holidays);
        this.loadingHolidays.set(false);
      },
      error: (error: unknown) => {
        this.loadingHolidays.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudieron cargar los feriados.'));
      },
    });
  }

  protected emptyYearForm(): YearForm {
    const currentYear = new Date().getFullYear();
    const maxYear = this.years().reduce((max, item) => Math.max(max, item.year), 0);
    const nextYear = Math.min(2200, Math.max(currentYear, maxYear + 1));
    return { id: null, year: nextYear, name: '', notes: '', active: true };
  }

  protected openYearCreate(): void {
    this.yearForm = this.emptyYearForm();
    this.yearFormError.set(null);
    this.yearDialogVisible.set(true);
  }

  protected openYearEdit(year: WorkCalendarYear): void {
    this.yearForm = {
      id: year.id,
      year: year.year,
      name: year.name,
      notes: year.notes ?? '',
      active: year.active,
    };
    this.yearFormError.set(null);
    this.yearDialogVisible.set(true);
  }

  protected saveYear(): void {
    if (this.yearSubmitting()) {
      return;
    }
    const year = this.yearForm.year;
    const name = this.yearForm.name.trim();
    const notes = this.yearForm.notes.trim() || null;
    if (!this.yearForm.id) {
      if (year === null || !Number.isInteger(year) || year < 2000 || year > 2200) {
        this.yearFormError.set('Indique un año laboral entre 2000 y 2200.');
        return;
      }
    }
    if (this.yearForm.id && !name) {
      this.yearFormError.set('El nombre de la gestión laboral es obligatorio.');
      return;
    }
    this.yearSubmitting.set(true);
    this.yearFormError.set(null);
    this.success.set(null);

    const editingId = this.yearForm.id;
    const request$ = editingId
      ? this.api.patch<WorkCalendarYear>(`/calendar/years/${editingId}`, {
          name,
          notes,
          active: this.yearForm.active,
        } satisfies UpdateCalendarYearRequest)
      : this.api.post<WorkCalendarYear>('/calendar/years', {
          year: year as number,
          name: name || undefined,
          notes,
          active: this.yearForm.active,
        } satisfies CreateCalendarYearRequest);

    request$.subscribe({
      next: (saved) => {
        this.yearSubmitting.set(false);
        this.yearDialogVisible.set(false);
        this.success.set(
          editingId ? 'Gestión laboral actualizada.' : 'Gestión laboral creada.',
        );
        this.selectedYear.set(saved.year);
        this.loadYears();
      },
      error: (error: unknown) => {
        this.yearSubmitting.set(false);
        this.yearFormError.set(apiErrorMessage(error, 'No se pudo guardar la gestión laboral.'));
      },
    });
  }

  protected emptyHolidayForm(): HolidayForm {
    const year = this.selectedYear() ?? new Date().getFullYear();
    return { id: null, year, date: '', name: '', isOfficial: true, notes: '' };
  }

  protected openHolidayCreate(): void {
    if (this.selectedYear() === null) {
      this.error.set('Seleccione o cree una gestión laboral antes de registrar feriados.');
      return;
    }
    this.holidayForm = this.emptyHolidayForm();
    this.holidayFormError.set(null);
    this.holidayDialogVisible.set(true);
  }

  protected openHolidayEdit(holiday: Holiday): void {
    this.holidayForm = {
      id: holiday.id,
      year: holiday.year,
      date: holiday.date,
      name: holiday.name,
      isOfficial: holiday.isOfficial,
      notes: holiday.notes ?? '',
    };
    this.holidayFormError.set(null);
    this.holidayDialogVisible.set(true);
  }

  protected saveHoliday(): void {
    if (this.holidaySubmitting()) {
      return;
    }
    const date = this.holidayForm.date;
    const name = this.holidayForm.name.trim();
    if (!date || !name) {
      this.holidayFormError.set('Indique la fecha y el nombre del feriado.');
      return;
    }
    this.holidaySubmitting.set(true);
    this.holidayFormError.set(null);
    this.success.set(null);

    const editingId = this.holidayForm.id;
    const request$ = editingId
      ? this.api.patch<Holiday>(`/calendar/holidays/${editingId}`, {
          date,
          name,
          isOfficial: this.holidayForm.isOfficial,
          notes: this.holidayForm.notes.trim() || null,
        } satisfies UpdateHolidayRequest)
      : this.api.post<Holiday>('/calendar/holidays', {
          year: this.holidayForm.year,
          date,
          name,
          isOfficial: this.holidayForm.isOfficial,
          notes: this.holidayForm.notes.trim() || null,
        } satisfies CreateHolidayRequest);

    request$.subscribe({
      next: () => {
        this.holidaySubmitting.set(false);
        this.holidayDialogVisible.set(false);
        this.success.set(editingId ? 'Feriado actualizado.' : 'Feriado registrado.');
        this.loadYears();
      },
      error: (error: unknown) => {
        this.holidaySubmitting.set(false);
        this.holidayFormError.set(apiErrorMessage(error, 'No se pudo guardar el feriado.'));
      },
    });
  }

  protected deleteHoliday(holiday: Holiday): void {
    this.error.set(null);
    this.success.set(null);
    this.api.delete<null>(`/calendar/holidays/${holiday.id}`).subscribe({
      next: () => {
        this.success.set('Feriado eliminado.');
        this.loadYears();
      },
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error, 'No se pudo eliminar el feriado.'));
      },
    });
  }

  protected openImport(): void {
    if (this.selectedYear() === null) {
      this.error.set('Seleccione o cree una gestión laboral antes de importar feriados.');
      return;
    }
    this.importForm = { sourceReference: '', replaceExisting: false, lines: '' };
    this.importFormError.set(null);
    this.importDialogVisible.set(true);
  }

  protected saveImport(): void {
    if (this.importSubmitting()) {
      return;
    }
    const year = this.selectedYear();
    const sourceReference = this.importForm.sourceReference.trim();
    if (year === null) {
      this.importFormError.set('Seleccione una gestión laboral.');
      return;
    }
    if (!sourceReference) {
      this.importFormError.set('Indique la referencia de la fuente oficial.');
      return;
    }
    const parsed = this.parseImportLines(this.importForm.lines);
    if (parsed.error || parsed.items.length === 0) {
      this.importFormError.set(parsed.error ?? 'Ingrese al menos un feriado.');
      return;
    }
    this.importSubmitting.set(true);
    this.importFormError.set(null);
    this.api
      .post<Holiday[]>('/calendar/holidays/import', {
        year,
        sourceReference,
        replaceExisting: this.importForm.replaceExisting,
        holidays: parsed.items,
      } satisfies ImportHolidaysRequest)
      .subscribe({
        next: (holidays) => {
          this.importSubmitting.set(false);
          this.importDialogVisible.set(false);
          this.success.set(`Se importaron ${holidays.length} feriado(s).`);
          this.loadYears();
        },
        error: (error: unknown) => {
          this.importSubmitting.set(false);
          this.importFormError.set(apiErrorMessage(error, 'No se pudo importar la lista de feriados.'));
        },
      });
  }

  private parseImportLines(text: string): { items: HolidayImportItem[]; error: string | null } {
    const items: HolidayImportItem[] = [];
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const raw = lines[index]?.trim() ?? '';
      if (!raw) {
        continue;
      }
      const parts = raw.split(/[;|]/).map((part) => part.trim());
      const date = parts[0] ?? '';
      const name = parts[1] ?? '';
      const officialRaw = (parts[2] ?? 'si').toLowerCase();
      if (!date || !name) {
        return {
          items: [],
          error: `Línea ${index + 1}: use el formato fecha;nombre;si|no`,
        };
      }
      let isOfficial: boolean;
      if (['si', 'sí', 'true', '1', 's'].includes(officialRaw)) {
        isOfficial = true;
      } else if (['no', 'false', '0', 'n'].includes(officialRaw)) {
        isOfficial = false;
      } else {
        return {
          items: [],
          error: `Línea ${index + 1}: el campo oficial debe ser si o no`,
        };
      }
      items.push({ date, name, isOfficial });
    }
    return { items, error: null };
  }

  protected checkDay(): void {
    if (this.dayLoading()) {
      return;
    }
    if (!this.dayDate) {
      this.dayError.set('Indique una fecha a consultar.');
      return;
    }
    this.dayLoading.set(true);
    this.dayError.set(null);
    this.api
      .get<CalendarDay>(`/calendar/day?date=${encodeURIComponent(this.dayDate)}`)
      .subscribe({
        next: (day) => {
          this.dayResult.set(day);
          this.dayLoading.set(false);
        },
        error: (error: unknown) => {
          this.dayLoading.set(false);
          this.dayError.set(apiErrorMessage(error, 'No se pudo consultar la fecha.'));
        },
      });
  }

  protected checkRange(): void {
    if (this.rangeLoading()) {
      return;
    }
    const { startDate, endDate, requestType } = this.rangeForm;
    if (!startDate || !endDate) {
      this.rangeError.set('Indique la fecha inicial y final del rango.');
      return;
    }
    this.rangeLoading.set(true);
    this.rangeError.set(null);
    const query = new URLSearchParams({
      startDate,
      endDate,
      requestType,
    }).toString();
    this.api.get<CalendarRangeCheck>(`/calendar/range-check?${query}`).subscribe({
      next: (result) => {
        this.rangeResult.set(result);
        this.rangeLoading.set(false);
      },
      error: (error: unknown) => {
        this.rangeLoading.set(false);
        this.rangeError.set(apiErrorMessage(error, 'No se pudo validar el rango.'));
      },
    });
  }

  protected requestTypeLabel(type: CalendarRequestType): string {
    return type === 'PERMISO' ? 'Permiso' : 'Vacaciones';
  }
}
