import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type {
  VacationLedgerMovementType,
  VacationRequest,
  VacationRequestActiveBlock,
  VacationRequestAttachment,
  VacationRequestHistory,
  VacationRequestRules,
} from '@rrhh/contracts';
import { forkJoin, of } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { DialogModule } from 'primeng/dialog';
import { TagModule } from 'primeng/tag';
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
  VACATION_REQUEST_STATUS_SEVERITY,
  VACATION_TYPE_LABELS,
  formatMinutesLabel,
  requestDatesLabel,
  requestQuantityLabel,
} from './request-labels';

type DecisionAction = 'approve' | 'reject' | 'consolidate' | 'reject-rrhh';

const MOVEMENT_TYPE_LABELS: Record<VacationLedgerMovementType, string> = {
  SALDO_INICIAL: 'Saldo inicial',
  ARRASTRE_INICIAL: 'Arrastre inicial',
  DEVENGAMIENTO: 'Devengamiento',
  AJUSTE: 'Ajuste',
  RESERVA: 'Reserva',
  LIBERACION_RESERVA: 'Liberación de reserva',
  CONSOLIDACION: 'Consolidación',
  ARRASTRE: 'Arrastre',
};

@Component({
  selector: 'app-request-detail',
  imports: [RouterLink, ButtonModule, CardModule, DialogModule, TagModule],
  templateUrl: './request-detail.html',
})
export class RequestDetailPage implements OnInit {
  private readonly api = inject(VacationRequestsApi);
  private readonly route = inject(ActivatedRoute);
  protected readonly auth = inject(AuthService);

  protected readonly typeLabels = VACATION_TYPE_LABELS;
  protected readonly statusLabels = VACATION_REQUEST_STATUS_LABELS;
  protected readonly statusSeverity = VACATION_REQUEST_STATUS_SEVERITY;
  protected readonly portionLabels = DAY_PORTION_LABELS;
  protected readonly momentLabels = DAY_MOMENT_LABELS;
  protected readonly requestDatesLabel = requestDatesLabel;
  protected readonly requestQuantityLabel = requestQuantityLabel;
  protected readonly maxAttachmentBytes = REQUEST_ATTACHMENT_MAX_BYTES;
  protected readonly formatFileSize = formatFileSize;
  protected readonly formatMinutes = formatMinutesLabel;
  protected readonly laborRelationSummary = laborRelationSummary;

  protected readonly movementTypeLabels = MOVEMENT_TYPE_LABELS;
  protected readonly requestId = signal<string | null>(null);
  protected readonly request = signal<VacationRequest | null>(null);
  protected readonly history = signal<VacationRequestHistory | null>(null);
  protected readonly rules = signal<VacationRequestRules | null>(null);
  protected readonly activeBlocks = signal<VacationRequestActiveBlock[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly success = signal<string | null>(null);

  protected readonly selectedFile = signal<File | null>(null);
  protected readonly uploading = signal(false);
  protected readonly attachmentError = signal<string | null>(null);
  protected readonly deletingAttachmentId = signal<string | null>(null);

  protected readonly previewVisible = signal(false);
  protected readonly actionVisible = signal(false);
  protected readonly action = signal<DecisionAction | null>(null);
  protected readonly actionReason = signal('');
  protected readonly actionSubmitting = signal(false);
  protected readonly actionError = signal<string | null>(null);

  ngOnInit(): void {
    this.readNavigationMessage();
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.error.set('No se indicó la solicitud.');
      return;
    }
    this.requestId.set(id);
    this.load();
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

  protected load(showLoading = true): void {
    const id = this.requestId();
    if (!id) {
      return;
    }
    if (showLoading) {
      this.loading.set(true);
    }
    this.error.set(null);
    const own = this.auth.user()?.employeeId ?? null;
    const blocks$ = own ? this.api.getActiveBlocks(own) : of([]);
    forkJoin({
      request: this.api.getById(id),
      history: this.api.getHistory(id),
      rules: this.api.getRules(),
      activeBlocks: blocks$,
    }).subscribe({
      next: ({ request, history, rules, activeBlocks }) => {
        this.request.set(request);
        this.history.set(history);
        this.rules.set(rules);
        this.activeBlocks.set(activeBlocks);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudo cargar la solicitud.'));
      },
    });
  }

  protected isOwn(): boolean {
    return this.request()?.employeeId === (this.auth.user()?.employeeId ?? null);
  }

  protected canEdit(): boolean {
    return (
      this.isOwn() &&
      this.request()?.status === 'BORRADOR' &&
      this.auth.hasPermission('vacation-requests.write')
    );
  }

  protected canApprove(): boolean {
    return (
      this.request()?.status === 'ELABORADO' &&
      !this.isOwn() &&
      this.auth.hasPermission('vacation-requests.approve')
    );
  }

  protected canConsolidate(): boolean {
    return (
      this.request()?.status === 'APROBADO' &&
      this.auth.hasPermission('vacation-requests.consolidate')
    );
  }

  protected isActive(): boolean {
    const status = this.request()?.status;
    return status === 'ELABORADO' || status === 'APROBADO';
  }

  protected openAction(action: DecisionAction): void {
    this.action.set(action);
    this.actionReason.set('');
    this.actionError.set(null);
    this.actionVisible.set(true);
  }

  protected actionTitle(): string {
    switch (this.action()) {
      case 'approve':
        return 'Aprobar boleta';
      case 'reject':
        return 'Rechazar boleta';
      case 'consolidate':
        return 'Consolidar boleta';
      case 'reject-rrhh':
        return 'Rechazar desde RR. HH.';
      default:
        return 'Acción sobre la boleta';
    }
  }

  protected actionConfirmLabel(): string {
    switch (this.action()) {
      case 'approve':
        return 'Aprobar';
      case 'reject':
        return 'Rechazar';
      case 'consolidate':
        return 'Consolidar';
      case 'reject-rrhh':
        return 'Rechazar con motivo';
      default:
        return 'Confirmar';
    }
  }

  protected actionNeedsReason(): boolean {
    return this.action() === 'reject' || this.action() === 'reject-rrhh';
  }

  protected actionReasonRequired(): boolean {
    return this.action() === 'reject' || this.action() === 'reject-rrhh';
  }

  protected historyActorName(actorName: string | null, actorKind: string): string {
    return actorKind === 'SISTEMA' ? 'SISTEMA' : (actorName ?? 'Usuario');
  }

  protected onReasonInput(event: Event): void {
    this.actionReason.set((event.target as HTMLTextAreaElement).value);
  }

  protected confirmAction(): void {
    const action = this.action();
    const id = this.requestId();
    if (!action || !id || this.actionSubmitting()) {
      return;
    }
    const reason = this.actionReason().trim();
    if ((action === 'reject' || action === 'reject-rrhh') && reason.length === 0) {
      this.actionError.set(
        action === 'reject'
          ? 'El rechazo del jefe inmediato exige un motivo obligatorio.'
          : 'El rechazo de RR. HH. exige un motivo obligatorio.',
      );
      return;
    }
    this.actionSubmitting.set(true);
    this.actionError.set(null);
    const request$ =
      action === 'approve'
        ? this.api.approve(id, reason.length > 0 ? reason : null)
        : action === 'reject'
          ? this.api.reject(id, reason.length > 0 ? reason : null)
          : action === 'consolidate'
            ? this.api.consolidate(id)
            : this.api.rejectRrhh(id, reason);
    request$.subscribe({
      next: (updated) => {
        this.actionSubmitting.set(false);
        this.actionVisible.set(false);
        this.request.set(updated);
        this.success.set(
          action === 'approve'
            ? 'Boleta aprobada y derivada a RR. HH. La reserva de saldo continúa activa.'
            : action === 'reject'
              ? 'Boleta rechazada. Se liberó la reserva, si existía, sin consumir saldo.'
              : action === 'consolidate'
                ? 'Boleta consolidada. La reserva se convirtió en consumo definitivo sin doble descuento.'
                : 'Boleta rechazada por RR. HH. Se liberó la reserva, si existía, sin consumir saldo.',
        );
        this.refreshActiveBlocks();
        this.refreshHistory();
      },
      error: (error: unknown) => {
        this.actionSubmitting.set(false);
        this.actionError.set(apiErrorMessage(error, 'No se pudo completar la acción.'));
      },
    });
  }

  private refreshHistory(): void {
    const id = this.requestId();
    if (!id) {
      return;
    }
    this.api.getHistory(id).subscribe({
      next: (history) => this.history.set(history),
      error: () => undefined,
    });
  }

  private refreshActiveBlocks(): void {
    const own = this.auth.user()?.employeeId ?? null;
    if (!own) {
      this.activeBlocks.set([]);
      return;
    }
    this.api.getActiveBlocks(own).subscribe({
      next: (blocks) => this.activeBlocks.set(blocks),
      error: () => this.activeBlocks.set([]),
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
    if (!file || !id || this.uploading()) {
      if (!file) {
        this.attachmentError.set('Seleccione un archivo PDF, PNG o JPEG.');
      }
      return;
    }
    this.uploading.set(true);
    this.attachmentError.set(null);
    this.api.uploadAttachment(id, file).subscribe({
      next: (attachment) => {
        this.uploading.set(false);
        this.selectedFile.set(null);
        this.request.update((current) =>
          current ? { ...current, attachments: [...current.attachments, attachment] } : current,
        );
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
        this.request.update((current) =>
          current
            ? {
                ...current,
                attachments: current.attachments.filter((item) => item.id !== attachment.id),
              }
            : current
        );
        this.success.set('Adjunto eliminado del borrador.');
      },
      error: (error: unknown) => {
        this.deletingAttachmentId.set(null);
        this.attachmentError.set(apiErrorMessage(error, 'No se pudo eliminar el adjunto.'));
      },
    });
  }

  protected snapshotValue(key: string): string {
    const snapshot = this.request()?.ruleSnapshot;
    if (!snapshot || !(key in snapshot)) {
      return '—';
    }
    const value = snapshot[key];
    if (value === null || value === undefined) {
      return '—';
    }
    if (typeof value === 'object') {
      return JSON.stringify(value);
    }
    return String(value);
  }

  protected goBackLink(): string {
    return '/solicitudes/lista';
  }
}
