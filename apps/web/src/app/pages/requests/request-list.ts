import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { VacationRequest, VacationRequestActiveBlock } from '@rrhh/contracts';
import { forkJoin, of } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { DialogModule } from 'primeng/dialog';
import { TagModule } from 'primeng/tag';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/http-error';
import { VacationRequestsApi } from '../../core/vacation-requests.api';
import {
  DAY_MOMENT_LABELS,
  DAY_PORTION_LABELS,
  VACATION_REQUEST_STATUS_LABELS,
  VACATION_REQUEST_STATUS_SEVERITY,
  VACATION_TYPE_LABELS,
  requestDatesLabel,
  requestQuantityLabel,
} from './request-labels';

type RequestTabId = 'borradores' | 'enviadas' | 'historial' | 'aprobar' | 'rrhh';

interface RequestTab {
  id: RequestTabId;
  label: string;
}

@Component({
  selector: 'app-request-list',
  imports: [RouterLink, ButtonModule, CardModule, DialogModule, TagModule],
  templateUrl: './request-list.html',
})
export class RequestListPage implements OnInit {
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

  protected readonly requests = signal<VacationRequest[]>([]);
  protected readonly approverInbox = signal<VacationRequest[]>([]);
  protected readonly rrhhInbox = signal<VacationRequest[]>([]);
  protected readonly activeBlocks = signal<VacationRequestActiveBlock[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly success = signal<string | null>(null);

  protected readonly pendingDelete = signal<VacationRequest | null>(null);
  protected readonly deleteDialogVisible = signal(false);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal<string | null>(null);

  protected readonly tabs = computed<RequestTab[]>(() => {
    const list: RequestTab[] = [
      { id: 'borradores', label: 'Borradores' },
      { id: 'enviadas', label: 'Enviadas' },
      { id: 'historial', label: 'Historial' },
    ];
    if (this.auth.hasPermission('vacation-requests.approve')) {
      list.push({ id: 'aprobar', label: 'Por aprobar' });
    }
    if (this.auth.hasPermission('vacation-requests.consolidate')) {
      list.push({ id: 'rrhh', label: 'Revisión RR. HH.' });
    }
    return list;
  });

  protected readonly activeTab = signal<RequestTabId>('borradores');

  protected readonly visibleRequests = computed<VacationRequest[]>(() =>
    this.filterRequests(this.activeTab()),
  );

  ngOnInit(): void {
    const state = typeof window !== 'undefined' ? (window.history.state as { message?: string } | null) : null;
    if (state && typeof state.message === 'string' && state.message.length > 0) {
      this.success.set(state.message);
    }
    // Enlace profundo (?tab=aprobar) usado desde el inicio del aprobador.
    const requestedTab = this.route.snapshot.queryParamMap.get('tab') as RequestTabId | null;
    if (requestedTab && this.tabs().some((tab) => tab.id === requestedTab)) {
      this.activeTab.set(requestedTab);
    }
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    const own = this.auth.user()?.employeeId ?? null;
    const activeBlocks$ = own ? this.api.getActiveBlocks(own) : of([]);
    const approverInbox$ = this.auth.hasPermission('vacation-requests.approve')
      ? this.api.getApproverInbox()
      : of([]);
    const rrhhInbox$ = this.auth.hasPermission('vacation-requests.consolidate')
      ? this.api.getRrhhInbox()
      : of([]);
    forkJoin({
      requests: this.api.list(),
      activeBlocks: activeBlocks$,
      approverInbox: approverInbox$,
      rrhhInbox: rrhhInbox$,
    }).subscribe({
      next: ({ requests, activeBlocks, approverInbox, rrhhInbox }) => {
        this.requests.set(requests);
        this.activeBlocks.set(activeBlocks);
        this.approverInbox.set(approverInbox);
        this.rrhhInbox.set(rrhhInbox);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudieron cargar las solicitudes.'));
      },
    });
  }

  protected ownEmployeeId(): string | null {
    return this.auth.user()?.employeeId ?? null;
  }

  protected isOwn(request: VacationRequest): boolean {
    return request.employeeId === this.ownEmployeeId();
  }

  protected canWrite(): boolean {
    return this.auth.hasPermission('vacation-requests.write');
  }

  protected canEditDraft(request: VacationRequest): boolean {
    return request.status === 'BORRADOR' && this.isOwn(request) && this.canWrite();
  }

  protected showEmployeeColumn(): boolean {
    const tab = this.activeTab();
    return tab === 'aprobar' || tab === 'rrhh';
  }

  protected filterRequests(tab: RequestTabId): VacationRequest[] {
    const own = this.ownEmployeeId();
    switch (tab) {
      case 'borradores':
        return this.requests().filter(
          (request) => request.status === 'BORRADOR' && request.employeeId === own,
        );
      case 'enviadas':
        return this.requests().filter(
          (request) =>
            request.employeeId === own &&
            (request.status === 'ELABORADO' || request.status === 'APROBADO'),
        );
      case 'historial':
        return this.requests().filter(
          (request) =>
            request.employeeId === own &&
            (request.status === 'RECHAZADO' ||
              request.status === 'CONSOLIDADO' ||
              request.status === 'RECHAZADO_RRHH'),
        );
      case 'aprobar':
        return this.approverInbox().filter((request) => request.employeeId !== own);
      case 'rrhh':
        return this.rrhhInbox();
      default:
        return [];
    }
  }

  protected tabCount(tab: RequestTabId): number {
    return this.filterRequests(tab).length;
  }

  protected blockFor(type: VacationRequest['vacationType']): VacationRequestActiveBlock | null {
    return this.activeBlocks().find((block) => block.vacationType === type) ?? null;
  }

  protected openDelete(request: VacationRequest): void {
    this.deleteError.set(null);
    this.pendingDelete.set(request);
    this.deleteDialogVisible.set(true);
  }

  protected confirmDelete(): void {
    const target = this.pendingDelete();
    if (!target || this.deleting()) {
      return;
    }
    this.deleting.set(true);
    this.deleteError.set(null);
    this.api.deleteDraft(target.id).subscribe({
      next: () => {
        this.deleting.set(false);
        this.deleteDialogVisible.set(false);
        this.pendingDelete.set(null);
        this.success.set('Borrador eliminado. No consumía saldo ni generaba reserva.');
        this.load();
      },
      error: (error: unknown) => {
        this.deleting.set(false);
        this.deleteError.set(apiErrorMessage(error, 'No se pudo eliminar el borrador.'));
      },
    });
  }
}
