import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type {
  CreateDepartmentRequest,
  Department,
  UpdateDepartmentRequest,
} from '@rrhh/contracts';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { ApiClient } from '../../core/api-client';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/http-error';

interface DepartmentForm {
  id: string | null;
  code: string;
  name: string;
  parentId: string | null;
  active: boolean;
}

function emptyForm(): DepartmentForm {
  return { id: null, code: '', name: '', parentId: null, active: true };
}

@Component({
  selector: 'app-departments-page',
  imports: [FormsModule, ButtonModule, CardModule, DialogModule, InputTextModule, TagModule],
  templateUrl: './departments.html',
})
export class DepartmentsPage implements OnInit {
  private readonly api = inject(ApiClient);
  protected readonly auth = inject(AuthService);

  protected readonly departments = signal<Department[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly dialogVisible = signal(false);
  protected readonly submitting = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected form: DepartmentForm = emptyForm();

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.get<Department[]>('/departments').subscribe({
      next: (departments) => {
        this.departments.set(departments);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudieron cargar las unidades.'));
      },
    });
  }

  protected parentName(parentId: string | null): string {
    if (!parentId) {
      return '—';
    }
    const parent = this.departments().find((department) => department.id === parentId);
    return parent ? `${parent.code} · ${parent.name}` : parentId;
  }

  protected parentOptions(): Department[] {
    return this.departments().filter((department) => department.id !== this.form.id);
  }

  protected openCreate(): void {
    this.form = emptyForm();
    this.formError.set(null);
    this.dialogVisible.set(true);
  }

  protected openEdit(department: Department): void {
    this.form = {
      id: department.id,
      code: department.code,
      name: department.name,
      parentId: department.parentId,
      active: department.active,
    };
    this.formError.set(null);
    this.dialogVisible.set(true);
  }

  protected save(): void {
    if (this.submitting()) {
      return;
    }
    const code = this.form.code.trim().toUpperCase();
    const name = this.form.name.trim();
    if (!code || !name) {
      this.formError.set('Complete el código y el nombre de la unidad.');
      return;
    }

    this.submitting.set(true);
    this.formError.set(null);

    const editingId = this.form.id;
    const request$ = editingId
      ? this.api.patch<Department>(`/departments/${editingId}`, {
          code,
          name,
          parentId: this.form.parentId,
          active: this.form.active,
        } satisfies UpdateDepartmentRequest)
      : this.api.post<Department>('/departments', {
          code,
          name,
          parentId: this.form.parentId,
        } satisfies CreateDepartmentRequest);

    request$.subscribe({
      next: () => {
        this.submitting.set(false);
        this.dialogVisible.set(false);
        this.load();
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.formError.set(apiErrorMessage(error, 'No se pudo guardar la unidad.'));
      },
    });
  }
}
