import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { CreateUserRequest, RoleCode, RoleSummary, UpdateUserRequest, UserSummary } from '@rrhh/contracts';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { ApiClient } from '../../core/api-client';
import { apiErrorMessage } from '../../core/http-error';

interface UserForm {
  id: string | null;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  password: string;
  roles: RoleCode[];
  active: boolean;
}

function emptyForm(): UserForm {
  return {
    id: null,
    username: '',
    email: '',
    firstName: '',
    lastName: '',
    password: '',
    roles: ['FUNCIONARIO'],
    active: true,
  };
}

@Component({
  selector: 'app-users-page',
  imports: [FormsModule, ButtonModule, CardModule, DialogModule, InputTextModule, TagModule],
  templateUrl: './users.html',
})
export class UsersPage implements OnInit {
  private readonly api = inject(ApiClient);

  protected readonly users = signal<UserSummary[]>([]);
  protected readonly roles = signal<RoleSummary[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly dialogVisible = signal(false);
  protected readonly submitting = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected form: UserForm = emptyForm();

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.get<UserSummary[]>('/users').subscribe({
      next: (users) => {
        this.users.set(users);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudo cargar la lista de usuarios.'));
      },
    });
    this.api.get<RoleSummary[]>('/users/roles').subscribe({
      next: (roles) => this.roles.set(roles),
      error: () => this.roles.set([]),
    });
  }

  protected openCreate(): void {
    this.form = emptyForm();
    this.formError.set(null);
    this.dialogVisible.set(true);
  }

  protected openEdit(user: UserSummary): void {
    this.form = {
      id: user.id,
      username: user.username,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      password: '',
      roles: [...user.roles],
      active: user.active,
    };
    this.formError.set(null);
    this.dialogVisible.set(true);
  }

  protected toggleRole(role: RoleCode, checked: boolean): void {
    if (checked) {
      if (!this.form.roles.includes(role)) {
        this.form.roles = [...this.form.roles, role];
      }
    } else {
      this.form.roles = this.form.roles.filter((item) => item !== role);
    }
  }

  protected save(): void {
    if (this.submitting()) {
      return;
    }
    const username = this.form.username.trim();
    const firstName = this.form.firstName.trim();
    const lastName = this.form.lastName.trim();
    const email = this.form.email.trim();
    if (!firstName || !lastName || !email) {
      this.formError.set('Complete nombres, apellidos y correo electrónico.');
      return;
    }
    const editingId = this.form.id;
    if (editingId && !username) {
      this.formError.set('Ingrese el nombre de usuario.');
      return;
    }
    if (this.form.roles.length === 0) {
      this.formError.set('Seleccione al menos un rol.');
      return;
    }
    if (!editingId && this.form.password.length < 8) {
      this.formError.set('La contraseña inicial debe tener al menos 8 caracteres.');
      return;
    }

    this.submitting.set(true);
    this.formError.set(null);

    const request$ = editingId
      ? this.api.patch<UserSummary>(`/users/${editingId}`, {
          username,
          firstName,
          lastName,
          roles: this.form.roles,
          active: this.form.active,
        } satisfies UpdateUserRequest)
      : this.api.post<UserSummary>('/users', {
          email,
          firstName,
          lastName,
          password: this.form.password,
          roles: this.form.roles,
        } satisfies CreateUserRequest);

    request$.subscribe({
      next: () => {
        this.submitting.set(false);
        this.dialogVisible.set(false);
        this.load();
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.formError.set(apiErrorMessage(error, 'No se pudo guardar el usuario.'));
      },
    });
  }

  protected formatDate(value: string | null): string {
    if (!value) {
      return 'Nunca';
    }
    return new Date(value).toLocaleString('es-BO');
  }
}
