import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import type { RoleCode } from '@rrhh/contracts';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/http-error';

const ROLE_LABELS: Record<RoleCode, string> = {
  ADMIN: 'Administrador',
  RRHH: 'RR. HH.',
  APROBADOR: 'Aprobador',
  FUNCIONARIO: 'Funcionario',
};

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    FormsModule,
    ButtonModule,
    DialogModule,
    InputTextModule,
    TagModule,
  ],
  templateUrl: './shell.html',
  styleUrl: './shell.css',
})
export class Shell {
  protected readonly auth = inject(AuthService);
  protected readonly roleLabels = ROLE_LABELS;

  protected readonly passwordDialogVisible = signal(false);
  protected readonly currentPassword = signal('');
  protected readonly newPassword = signal('');
  protected readonly passwordSubmitting = signal(false);
  protected readonly passwordError = signal<string | null>(null);

  /**
   * Unidades organizacionales: solo ADMIN/RR. HH. La consulta también existe para el
   * aprobador (departments.read), pero no le sirve y se oculta de su menú.
   */
  protected showUnidades(): boolean {
    if (!this.auth.hasPermission('departments.read')) {
      return false;
    }
    const roles = this.auth.user()?.roles ?? [];
    const isAdminOrRrhh = roles.includes('ADMIN') || roles.includes('RRHH');
    return isAdminOrRrhh || !roles.includes('APROBADOR');
  }

  protected openPasswordDialog(): void {
    this.currentPassword.set('');
    this.newPassword.set('');
    this.passwordError.set(null);
    this.passwordDialogVisible.set(true);
  }

  protected changePassword(): void {
    if (this.passwordSubmitting()) {
      return;
    }
    const currentPassword = this.currentPassword();
    const newPassword = this.newPassword();
    if (!currentPassword) {
      this.passwordError.set('Ingrese su contraseña actual.');
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      this.passwordError.set('La nueva contraseña debe tener entre 8 y 128 caracteres.');
      return;
    }
    if (newPassword === currentPassword) {
      this.passwordError.set('La nueva contraseña debe ser distinta de la actual.');
      return;
    }
    this.passwordSubmitting.set(true);
    this.passwordError.set(null);
    this.auth.changePassword({ currentPassword, newPassword }).subscribe({
      next: () => {
        this.passwordSubmitting.set(false);
        this.passwordDialogVisible.set(false);
      },
      error: (error: unknown) => {
        this.passwordSubmitting.set(false);
        this.passwordError.set(apiErrorMessage(error, 'No se pudo cambiar la contraseña.'));
      },
    });
  }

  protected logout(): void {
    this.auth.logout().subscribe();
  }
}
