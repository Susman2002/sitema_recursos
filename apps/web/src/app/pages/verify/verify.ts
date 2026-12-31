import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { VacationRequestVerification } from '@rrhh/contracts';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { TagModule } from 'primeng/tag';
import { apiErrorMessage } from '../../core/http-error';
import { VacationRequestsApi } from '../../core/vacation-requests.api';
import {
  DAY_PORTION_LABELS,
  VACATION_REQUEST_STATUS_LABELS,
  VACATION_REQUEST_STATUS_SEVERITY,
  VACATION_TYPE_LABELS,
  formatMinutesLabel,
  requestDatesLabel,
  requestQuantityLabel,
} from '../requests/request-labels';

/**
 * Página pública de verificación de una boleta al escanear su QR.
 * Muestra solo los datos mínimos de trazabilidad: funcionario, unidad,
 * envío al superior y decisiones (pendiente institucional #9).
 */
@Component({
  selector: 'app-verify-page',
  imports: [RouterLink, ButtonModule, CardModule, TagModule],
  templateUrl: './verify.html',
})
export class VerifyPage implements OnInit {
  private readonly api = inject(VacationRequestsApi);
  private readonly route = inject(ActivatedRoute);

  protected readonly typeLabels = VACATION_TYPE_LABELS;
  protected readonly statusLabels = VACATION_REQUEST_STATUS_LABELS;
  protected readonly statusSeverity = VACATION_REQUEST_STATUS_SEVERITY;
  protected readonly portionLabels = DAY_PORTION_LABELS;
  protected readonly requestDatesLabel = requestDatesLabel;
  protected readonly requestQuantityLabel = requestQuantityLabel;
  protected readonly formatMinutes = formatMinutesLabel;

  protected readonly verification = signal<VacationRequestVerification | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    const token = this.route.snapshot.paramMap.get('token');
    if (!token) {
      this.error.set('El código de verificación no es válido.');
      return;
    }
    this.loading.set(true);
    this.api.verify(token).subscribe({
      next: (verification) => {
        this.verification.set(verification);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(
          apiErrorMessage(
            error,
            'El código de verificación no es válido o la boleta no existe.',
          ),
        );
      },
    });
  }

  protected formatDateTime(value: string | null): string {
    if (!value) {
      return '—';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return value;
    }
    return new Intl.DateTimeFormat('es-BO', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  }
}
