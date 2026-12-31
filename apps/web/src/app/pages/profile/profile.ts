import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Employee, EmploymentStatus } from '@rrhh/contracts';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { TagModule } from 'primeng/tag';
import { ApiClient } from '../../core/api-client';
import { apiErrorMessage } from '../../core/http-error';
import { laborRelationSummary } from '../../core/labor-relation';

@Component({
  selector: 'app-profile-page',
  imports: [RouterLink, ButtonModule, CardModule, TagModule],
  templateUrl: './profile.html',
})
export class ProfilePage implements OnInit {
  private readonly api = inject(ApiClient);

  protected readonly laborRelationSummary = laborRelationSummary;
  protected readonly employee = signal<Employee | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notLinked = signal(false);

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.notLinked.set(false);
    this.employee.set(null);
    this.api.get<Employee>('/employees/me').subscribe({
      next: (employee) => {
        this.employee.set(employee);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        if (this.isEmployeeNotLinked(error)) {
          this.notLinked.set(true);
        } else {
          this.error.set(apiErrorMessage(error, 'No se pudo cargar su perfil.'));
        }
      },
    });
  }

  protected statusLabel(status: EmploymentStatus): string {
    return status === 'ACTIVO' ? 'Activo' : 'Inactivo';
  }

  private isEmployeeNotLinked(error: unknown): boolean {
    if (typeof error !== 'object' || error === null || !('error' in error)) {
      return false;
    }
    const payload = (error as { error?: unknown }).error;
    if (typeof payload !== 'object' || payload === null || !('error' in payload)) {
      return false;
    }
    const nested = (payload as { error?: unknown }).error;
    return (
      typeof nested === 'object' &&
      nested !== null &&
      'code' in nested &&
      (nested as { code?: unknown }).code === 'EMPLOYEE_NOT_LINKED'
    );
  }
}
