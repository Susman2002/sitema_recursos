import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type {
  CreateScheduleAssignmentRequest,
  CreateScheduleRequest,
  Employee,
  EmployeeScheduleAssignment,
  ScheduleSegmentType,
  ScheduleType,
  UpdateScheduleAssignmentRequest,
  UpdateScheduleRequest,
  WorkSchedule,
} from '@rrhh/contracts';
import { SCHEDULE_SEGMENT_TYPES, SCHEDULE_TYPES } from '@rrhh/contracts';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { ApiClient } from '../../core/api-client';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/http-error';

interface SegmentForm {
  segmentType: ScheduleSegmentType;
  label: string;
  startTime: string;
  endTime: string;
}

interface ScheduleForm {
  id: string | null;
  code: string;
  name: string;
  scheduleType: ScheduleType;
  description: string;
  breakMinutes: number | null;
  classMinutes: number | null;
  replacementMinutes: number | null;
  markToleranceMinutes: number | null;
  active: boolean;
  segments: SegmentForm[];
}

interface AssignmentForm {
  scheduleId: string;
  validFrom: string;
  validTo: string;
  notes: string;
}

interface AssignmentEditForm {
  id: string;
  validTo: string;
  notes: string;
}

const SCHEDULE_TYPE_LABELS: Record<ScheduleType, string> = {
  CONTINUO: 'Continuo',
  DISCONTINUO: 'Discontinuo',
  LACTANCIA: 'Lactancia',
  ESTUDIANTIL_DOCENCIA: 'Estudiantil / docencia',
};

const SEGMENT_TYPE_LABELS: Record<ScheduleSegmentType, string> = {
  JORNADA: 'Jornada',
  CLASES: 'Clases',
  DESCANSO: 'Descanso',
};

function defaultSegments(scheduleType: ScheduleType): SegmentForm[] {
  switch (scheduleType) {
    case 'CONTINUO':
      return [
        { segmentType: 'JORNADA', label: 'Jornada completa', startTime: '08:00', endTime: '16:00' },
      ];
    case 'DISCONTINUO':
      return [
        { segmentType: 'JORNADA', label: 'Turno mañana', startTime: '08:00', endTime: '12:00' },
        { segmentType: 'JORNADA', label: 'Turno tarde', startTime: '14:00', endTime: '18:00' },
      ];
    case 'LACTANCIA':
      return [
        { segmentType: 'JORNADA', label: 'Mañana', startTime: '09:30', endTime: '12:30' },
        { segmentType: 'JORNADA', label: 'Tarde', startTime: '14:30', endTime: '18:30' },
      ];
    case 'ESTUDIANTIL_DOCENCIA':
      return [
        { segmentType: 'CLASES', label: 'Clases', startTime: '08:30', endTime: '10:30' },
        { segmentType: 'JORNADA', label: 'Trabajo mañana', startTime: '10:30', endTime: '12:30' },
        { segmentType: 'JORNADA', label: 'Trabajo tarde', startTime: '14:30', endTime: '19:30' },
      ];
  }
}

function emptyScheduleForm(scheduleType: ScheduleType = 'CONTINUO'): ScheduleForm {
  return {
    id: null,
    code: '',
    name: '',
    scheduleType,
    description: '',
    breakMinutes: scheduleType === 'DISCONTINUO' ? 120 : null,
    classMinutes: scheduleType === 'ESTUDIANTIL_DOCENCIA' ? 120 : null,
    replacementMinutes: scheduleType === 'ESTUDIANTIL_DOCENCIA' ? 60 : null,
    markToleranceMinutes: 5,
    active: true,
    segments: defaultSegments(scheduleType),
  };
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

@Component({
  selector: 'app-schedules-page',
  imports: [FormsModule, ButtonModule, CardModule, DialogModule, InputTextModule, TagModule],
  templateUrl: './schedules.html',
})
export class SchedulesPage implements OnInit {
  private readonly api = inject(ApiClient);
  protected readonly auth = inject(AuthService);

  protected readonly scheduleTypes = SCHEDULE_TYPES;
  protected readonly segmentTypes = SCHEDULE_SEGMENT_TYPES;
  protected readonly typeLabels = SCHEDULE_TYPE_LABELS;
  protected readonly segmentTypeLabels = SEGMENT_TYPE_LABELS;

  protected readonly schedules = signal<WorkSchedule[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly success = signal<string | null>(null);

  protected readonly dialogVisible = signal(false);
  protected readonly submitting = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected form: ScheduleForm = emptyScheduleForm();

  protected readonly employees = signal<Employee[]>([]);
  protected selectedEmployeeId = '';
  protected readonly assignments = signal<EmployeeScheduleAssignment[]>([]);
  protected readonly assignmentsLoading = signal(false);
  protected readonly assignmentsError = signal<string | null>(null);
  protected readonly assignmentsSuccess = signal<string | null>(null);
  protected assignmentForm: AssignmentForm = this.emptyAssignmentForm();
  protected readonly assignmentSubmitting = signal(false);

  protected readonly assignmentEditVisible = signal(false);
  protected assignmentEdit: AssignmentEditForm = { id: '', validTo: '', notes: '' };
  protected readonly assignmentEditError = signal<string | null>(null);
  protected readonly assignmentEditSubmitting = signal(false);

  ngOnInit(): void {
    this.loadSchedules();
    if (this.canWrite()) {
      this.loadEmployees();
    }
  }

  protected canWrite(): boolean {
    return this.auth.hasPermission('schedules.write');
  }

  protected loadSchedules(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.get<WorkSchedule[]>('/schedules').subscribe({
      next: (schedules) => {
        this.schedules.set(schedules);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudieron cargar los horarios.'));
      },
    });
  }

  protected loadEmployees(): void {
    this.api.get<Employee[]>('/employees').subscribe({
      next: (employees) => this.employees.set(employees),
      error: () => this.employees.set([]),
    });
  }

  protected formatMinutes(minutes: number | null): string {
    if (minutes === null) {
      return 'Pendiente';
    }
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    return remainder === 0 ? `${hours} h` : `${hours} h ${remainder} min`;
  }

  protected segmentSummary(schedule: WorkSchedule): string {
    return schedule.segments
      .map(
        (segment) =>
          `${SEGMENT_TYPE_LABELS[segment.segmentType]} ${segment.startTime}–${segment.endTime}`,
      )
      .join(', ');
  }

  protected openCreate(): void {
    this.form = emptyScheduleForm();
    this.formError.set(null);
    this.dialogVisible.set(true);
  }

  protected openEdit(schedule: WorkSchedule): void {
    this.form = {
      id: schedule.id,
      code: schedule.code,
      name: schedule.name,
      scheduleType: schedule.scheduleType,
      description: schedule.description ?? '',
      breakMinutes: schedule.breakMinutes,
      classMinutes: schedule.classMinutes,
      replacementMinutes: schedule.replacementMinutes,
      markToleranceMinutes: schedule.markToleranceMinutes ?? 5,
      active: schedule.active,
      segments: schedule.segments.map((segment) => ({
        segmentType: segment.segmentType,
        label: segment.label,
        startTime: segment.startTime,
        endTime: segment.endTime,
      })),
    };
    this.formError.set(null);
    this.dialogVisible.set(true);
  }

  protected onScheduleTypeChange(): void {
    if (this.form.scheduleType === 'DISCONTINUO') {
      this.form.breakMinutes = this.form.breakMinutes ?? 120;
    }
    if (this.form.scheduleType === 'ESTUDIANTIL_DOCENCIA') {
      this.form.classMinutes = this.form.classMinutes ?? 120;
      this.form.replacementMinutes = this.form.replacementMinutes ?? 60;
    }
    this.form.markToleranceMinutes = this.form.markToleranceMinutes ?? 5;
  }

  protected applyTemplateSegments(): void {
    this.form.segments = defaultSegments(this.form.scheduleType);
  }

  protected addSegment(): void {
    this.form.segments = [
      ...this.form.segments,
      { segmentType: 'JORNADA', label: '', startTime: '08:00', endTime: '12:00' },
    ];
  }

  protected removeSegment(index: number): void {
    this.form.segments = this.form.segments.filter((_, position) => position !== index);
  }

  protected save(): void {
    if (this.submitting()) {
      return;
    }
    const name = this.form.name.trim();
    const code = this.form.code.trim().toUpperCase();
    const scheduleType = this.form.scheduleType;
    if ((!this.form.id && !code) || !name || this.form.segments.length === 0) {
      this.formError.set('Complete el nombre y al menos un segmento del horario.');
      return;
    }
    if (this.form.segments.some((segment) => !segment.startTime || !segment.endTime)) {
      this.formError.set('Cada segmento debe indicar hora de inicio y fin.');
      return;
    }
    const tolerance = this.form.markToleranceMinutes;
    if (tolerance === null || !Number.isInteger(tolerance) || tolerance < 0 || tolerance > 120) {
      this.formError.set('La tolerancia de marcado debe ser un número entero entre 0 y 120 minutos.');
      return;
    }

    const config: UpdateScheduleRequest = {
      name,
      scheduleType,
      description: this.form.description.trim() || null,
      breakMinutes: scheduleType === 'DISCONTINUO' ? (this.form.breakMinutes ?? 120) : null,
      classMinutes: scheduleType === 'ESTUDIANTIL_DOCENCIA' ? this.form.classMinutes : null,
      replacementMinutes:
        scheduleType === 'ESTUDIANTIL_DOCENCIA' ? this.form.replacementMinutes : null,
      markToleranceMinutes: tolerance,
      active: this.form.active,
      segments: this.form.segments.map((segment) => ({
        segmentType: segment.segmentType,
        label: segment.label.trim() || undefined,
        startTime: segment.startTime,
        endTime: segment.endTime,
      })),
    };

    const editingId = this.form.id;
    this.submitting.set(true);
    this.formError.set(null);
    this.success.set(null);

    const request$ = editingId
      ? this.api.patch<WorkSchedule>(`/schedules/${editingId}`, config)
      : this.api.post<WorkSchedule>('/schedules', {
          code,
          name,
          scheduleType,
          description: config.description,
          breakMinutes: config.breakMinutes,
          classMinutes: config.classMinutes,
          replacementMinutes: config.replacementMinutes,
          markToleranceMinutes: config.markToleranceMinutes,
          active: config.active,
          segments: config.segments ?? [],
        } satisfies CreateScheduleRequest);

    request$.subscribe({
      next: () => {
        this.submitting.set(false);
        this.dialogVisible.set(false);
        this.success.set('Horario guardado correctamente.');
        this.loadSchedules();
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.formError.set(apiErrorMessage(error, 'No se pudo guardar el horario.'));
      },
    });
  }

  protected deleteSchedule(schedule: WorkSchedule): void {
    this.error.set(null);
    this.success.set(null);
    this.api.delete<null>(`/schedules/${schedule.id}`).subscribe({
      next: () => {
        this.success.set('Horario eliminado.');
        this.loadSchedules();
      },
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error, 'No se pudo eliminar el horario.'));
      },
    });
  }

  protected emptyAssignmentForm(): AssignmentForm {
    return { scheduleId: '', validFrom: todayIso(), validTo: '', notes: '' };
  }

  protected selectEmployee(): void {
    this.assignmentsError.set(null);
    this.assignmentsSuccess.set(null);
    this.assignmentForm = this.emptyAssignmentForm();
    if (!this.selectedEmployeeId) {
      this.assignments.set([]);
      return;
    }
    this.loadAssignments();
  }

  protected loadAssignments(): void {
    if (!this.selectedEmployeeId) {
      return;
    }
    this.assignmentsLoading.set(true);
    this.assignmentsError.set(null);
    this.api
      .get<EmployeeScheduleAssignment[]>(`/employees/${this.selectedEmployeeId}/schedules`)
      .subscribe({
        next: (assignments) => {
          this.assignments.set(assignments);
          this.assignmentsLoading.set(false);
        },
        error: (error: unknown) => {
          this.assignmentsLoading.set(false);
          this.assignmentsError.set(
            apiErrorMessage(error, 'No se pudo cargar el historial de horarios.'),
          );
        },
      });
  }

  protected activeScheduleOptions(): WorkSchedule[] {
    return this.schedules().filter(
      (schedule) => schedule.active || schedule.id === this.assignmentForm.scheduleId,
    );
  }

  protected assignSchedule(): void {
    if (this.assignmentSubmitting() || !this.selectedEmployeeId) {
      return;
    }
    const scheduleId = this.assignmentForm.scheduleId;
    const validFrom = this.assignmentForm.validFrom;
    if (!scheduleId || !validFrom) {
      this.assignmentsError.set('Seleccione un horario y la fecha de inicio de vigencia.');
      return;
    }
    this.assignmentSubmitting.set(true);
    this.assignmentsError.set(null);
    this.assignmentsSuccess.set(null);
    this.api
      .post<EmployeeScheduleAssignment>(`/employees/${this.selectedEmployeeId}/schedules`, {
        scheduleId,
        validFrom,
        validTo: this.assignmentForm.validTo || null,
        notes: this.assignmentForm.notes.trim() || null,
      } satisfies CreateScheduleAssignmentRequest)
      .subscribe({
        next: () => {
          this.assignmentSubmitting.set(false);
          this.assignmentForm = this.emptyAssignmentForm();
          this.assignmentsSuccess.set('Asignación de horario registrada.');
          this.loadAssignments();
        },
        error: (error: unknown) => {
          this.assignmentSubmitting.set(false);
          this.assignmentsError.set(
            apiErrorMessage(error, 'No se pudo registrar la asignación de horario.'),
          );
        },
      });
  }

  protected openAssignmentEdit(assignment: EmployeeScheduleAssignment): void {
    this.assignmentEdit = {
      id: assignment.id,
      validTo: assignment.validTo ?? '',
      notes: assignment.notes ?? '',
    };
    this.assignmentEditError.set(null);
    this.assignmentEditVisible.set(true);
  }

  protected saveAssignmentEdit(): void {
    if (this.assignmentEditSubmitting() || !this.selectedEmployeeId) {
      return;
    }
    this.assignmentEditSubmitting.set(true);
    this.assignmentEditError.set(null);
    this.api
      .patch<EmployeeScheduleAssignment>(
        `/employees/${this.selectedEmployeeId}/schedules/${this.assignmentEdit.id}`,
        {
          validTo: this.assignmentEdit.validTo || null,
          notes: this.assignmentEdit.notes.trim() || null,
        } satisfies UpdateScheduleAssignmentRequest,
      )
      .subscribe({
        next: () => {
          this.assignmentEditSubmitting.set(false);
          this.assignmentEditVisible.set(false);
          this.assignmentsSuccess.set('Vigencia del horario actualizada.');
          this.loadAssignments();
        },
        error: (error: unknown) => {
          this.assignmentEditSubmitting.set(false);
          this.assignmentEditError.set(
            apiErrorMessage(error, 'No se pudo actualizar la asignación de horario.'),
          );
        },
      });
  }
}
