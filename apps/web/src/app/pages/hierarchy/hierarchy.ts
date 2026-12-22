import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { CreateSupervisorAssignmentRequest, Employee, SupervisorAssignment } from '@rrhh/contracts';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { ApiClient } from '../../core/api-client';
import { apiErrorMessage } from '../../core/http-error';

@Component({
  selector: 'app-hierarchy-page',
  imports: [FormsModule, ButtonModule, CardModule, InputTextModule, TagModule],
  templateUrl: './hierarchy.html',
})
export class HierarchyPage implements OnInit {
  private readonly api = inject(ApiClient);

  protected readonly employees = signal<Employee[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  protected selectedEmployeeId = '';
  protected readonly assignments = signal<SupervisorAssignment[]>([]);
  protected readonly assignmentsLoading = signal(false);
  protected readonly assignmentsError = signal<string | null>(null);
  protected readonly successMessage = signal<string | null>(null);

  protected newAssignment = {
    supervisorId: '',
    validFrom: '',
    validTo: '',
    notes: '',
  };
  protected readonly submitting = signal(false);
  protected readonly assignmentFormError = signal<string | null>(null);

  protected closingAssignmentId: string | null = null;
  protected closingValidTo = '';
  protected readonly closing = signal(false);

  ngOnInit(): void {
    this.loadEmployees();
  }

  protected loadEmployees(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.get<Employee[]>('/employees').subscribe({
      next: (employees) => {
        this.employees.set(employees);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudieron cargar los funcionarios.'));
      },
    });
  }

  protected selectEmployee(): void {
    this.successMessage.set(null);
    this.assignmentsError.set(null);
    this.assignmentFormError.set(null);
    this.closingAssignmentId = null;
    this.newAssignment = { supervisorId: '', validFrom: '', validTo: '', notes: '' };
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
      .get<SupervisorAssignment[]>(`/employees/${this.selectedEmployeeId}/supervisors`)
      .subscribe({
        next: (assignments) => {
          this.assignments.set(assignments);
          this.assignmentsLoading.set(false);
        },
        error: (error: unknown) => {
          this.assignmentsLoading.set(false);
          this.assignmentsError.set(apiErrorMessage(error, 'No se pudo cargar la jerarquía.'));
        },
      });
  }

  protected supervisorOptions(): Employee[] {
    return this.employees().filter(
      (employee) => employee.id !== this.selectedEmployeeId && employee.employmentStatus === 'ACTIVO',
    );
  }

  protected addAssignment(): void {
    if (this.submitting() || !this.selectedEmployeeId) {
      return;
    }
    const supervisorId = this.newAssignment.supervisorId;
    const validFrom = this.newAssignment.validFrom;
    if (!supervisorId || !validFrom) {
      this.assignmentFormError.set('Seleccione el superior y la fecha de inicio de vigencia.');
      return;
    }
    this.submitting.set(true);
    this.assignmentFormError.set(null);
    this.successMessage.set(null);

    this.api
      .post<SupervisorAssignment>(`/employees/${this.selectedEmployeeId}/supervisors`, {
        supervisorId,
        validFrom,
        validTo: this.newAssignment.validTo || null,
        notes: this.newAssignment.notes.trim() || null,
      } satisfies CreateSupervisorAssignmentRequest)
      .subscribe({
        next: () => {
          this.submitting.set(false);
          this.newAssignment = { supervisorId: '', validFrom: '', validTo: '', notes: '' };
          this.successMessage.set('Asignación de superior registrada.');
          this.loadAssignments();
        },
        error: (error: unknown) => {
          this.submitting.set(false);
          this.assignmentFormError.set(
            apiErrorMessage(error, 'No se pudo registrar la asignación.'),
          );
        },
      });
  }

  protected startClosing(assignment: SupervisorAssignment): void {
    this.closingAssignmentId = assignment.id;
    this.closingValidTo = new Date().toISOString().slice(0, 10);
    this.assignmentsError.set(null);
    this.successMessage.set(null);
  }

  protected cancelClosing(): void {
    this.closingAssignmentId = null;
    this.closingValidTo = '';
  }

  protected saveClosing(): void {
    if (this.closing() || !this.selectedEmployeeId || !this.closingAssignmentId) {
      return;
    }
    if (!this.closingValidTo) {
      this.assignmentsError.set('Indique la fecha final de vigencia.');
      return;
    }
    this.closing.set(true);
    this.assignmentsError.set(null);
    this.api
      .patch<SupervisorAssignment>(
        `/employees/${this.selectedEmployeeId}/supervisors/${this.closingAssignmentId}`,
        { validTo: this.closingValidTo },
      )
      .subscribe({
        next: () => {
          this.closing.set(false);
          this.closingAssignmentId = null;
          this.closingValidTo = '';
          this.successMessage.set('Vigencia de la asignación actualizada.');
          this.loadAssignments();
        },
        error: (error: unknown) => {
          this.closing.set(false);
          this.assignmentsError.set(
            apiErrorMessage(error, 'No se pudo actualizar la vigencia.'),
          );
        },
      });
  }
}
