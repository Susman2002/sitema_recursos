import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type {
  InitialBalanceCommitResult,
  InitialBalanceImportRequest,
  InitialBalanceOverview,
  InitialBalancePreview,
  InitialBalanceReconciliation,
  InitialBalanceRowInput,
} from '@rrhh/contracts';
import { forkJoin } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { ApiClient } from '../../core/api-client';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/http-error';

interface ImportForm {
  year: number | null;
  sourceReference: string;
  authorizationReference: string;
  notes: string;
  rowsText: string;
}

function currentYear(): number {
  return new Date().getFullYear();
}

@Component({
  selector: 'app-initial-balances-page',
  imports: [FormsModule, ButtonModule, CardModule, DialogModule, InputTextModule, TagModule],
  templateUrl: './initial-balances.html',
})
export class InitialBalancesPage implements OnInit {
  private readonly api = inject(ApiClient);
  protected readonly auth = inject(AuthService);

  protected yearInput: number | null = currentYear();
  protected readonly selectedYear = signal<number | null>(currentYear());

  protected readonly overview = signal<InitialBalanceOverview | null>(null);
  protected readonly reconciliation = signal<InitialBalanceReconciliation | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly success = signal<string | null>(null);

  protected readonly dialogVisible = signal(false);
  protected readonly previewing = signal(false);
  protected readonly committing = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected readonly preview = signal<InitialBalancePreview | null>(null);
  protected readonly lastCommit = signal<InitialBalanceCommitResult | null>(null);

  protected form: ImportForm = this.emptyForm();

  ngOnInit(): void {
    this.load();
  }

  protected canWrite(): boolean {
    return this.auth.hasPermission('initial-balances.write');
  }

  protected emptyForm(): ImportForm {
    return {
      year: this.selectedYear() ?? currentYear(),
      sourceReference: '',
      authorizationReference: '',
      notes: '',
      rowsText: '[\n  {"institutionalId": "DIR-001", "balanceDays": "15", "carriedOverDays": "0", "evidenceReference": "ACTA-001"}\n]',
    };
  }

  protected load(): void {
    const year = this.yearInput;
    if (year === null || !Number.isInteger(year) || year < 2000 || year > 2200) {
      this.error.set('Indique una gestión válida entre 2000 y 2200.');
      return;
    }
    this.selectedYear.set(year);
    this.loading.set(true);
    this.error.set(null);
    forkJoin({
      overview: this.api.get<InitialBalanceOverview>(`/initial-balances?year=${year}`),
      reconciliation: this.api.get<InitialBalanceReconciliation>(
        `/initial-balances/reconciliation?year=${year}`,
      ),
    }).subscribe({
      next: ({ overview, reconciliation }) => {
        this.overview.set(overview);
        this.reconciliation.set(reconciliation);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(
          apiErrorMessage(error, 'No se pudieron cargar los saldos iniciales de la gestión.'),
        );
      },
    });
  }

  protected openImport(): void {
    this.form = this.emptyForm();
    this.formError.set(null);
    this.preview.set(null);
    this.dialogVisible.set(true);
  }

  protected parseRows(): { rows: InitialBalanceRowInput[]; error: string | null } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.form.rowsText);
    } catch {
      return { rows: [], error: 'Las filas deben ser un arreglo JSON válido.' };
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return { rows: [], error: 'Ingrese al menos una fila en el arreglo JSON.' };
    }
    return { rows: parsed as InitialBalanceRowInput[], error: null };
  }

  protected buildPayload(includeAuthorization: boolean): InitialBalanceImportRequest | null {
    const year = this.form.year;
    const sourceReference = this.form.sourceReference.trim();
    if (year === null || !Number.isInteger(year) || year < 2000 || year > 2200) {
      this.formError.set('Indique una gestión válida entre 2000 y 2200.');
      return null;
    }
    if (!sourceReference) {
      this.formError.set('Indique la referencia de la fuente o planilla.');
      return null;
    }
    const parsed = this.parseRows();
    if (parsed.error) {
      this.formError.set(parsed.error);
      return null;
    }
    const authorizationReference = this.form.authorizationReference.trim();
    if (includeAuthorization && authorizationReference.length < 3) {
      this.formError.set('Indique la referencia de autorización (mínimo 3 caracteres) para confirmar.');
      return null;
    }
    return {
      year,
      sourceReference,
      authorizationReference: authorizationReference || undefined,
      notes: this.form.notes.trim() || null,
      rows: parsed.rows,
    };
  }

  protected runPreview(): void {
    if (this.previewing() || this.committing()) {
      return;
    }
    this.formError.set(null);
    const payload = this.buildPayload(false);
    if (!payload) {
      return;
    }
    this.previewing.set(true);
    this.api.post<InitialBalancePreview>('/initial-balances/preview', payload).subscribe({
      next: (preview) => {
        this.preview.set(preview);
        this.previewing.set(false);
      },
      error: (error: unknown) => {
        this.previewing.set(false);
        this.preview.set(null);
        this.formError.set(
          apiErrorMessage(error, 'No se pudo previsualizar la importación de saldos iniciales.'),
        );
      },
    });
  }

  protected commit(): void {
    if (this.committing() || this.previewing()) {
      return;
    }
    this.formError.set(null);
    const payload = this.buildPayload(true);
    if (!payload) {
      return;
    }
    this.committing.set(true);
    this.api.post<InitialBalanceCommitResult>('/initial-balances/commit', payload).subscribe({
      next: (result) => {
        this.committing.set(false);
        this.dialogVisible.set(false);
        this.lastCommit.set(result);
        this.success.set(
          `Importación confirmada: ${result.rowCount} funcionario(s) con saldo inicial en la gestión ${result.year}.`,
        );
        this.yearInput = result.year;
        this.load();
      },
      error: (error: unknown) => {
        this.committing.set(false);
        this.formError.set(
          apiErrorMessage(error, 'No se pudo confirmar la importación; no se modificó ningún saldo.'),
        );
      },
    });
  }

  protected issueLabel(rowIndex: number | null): string {
    return rowIndex === null ? 'General' : `Fila ${rowIndex + 1}`;
  }

  protected formatDateTime(value: string): string {
    return new Date(value).toLocaleString('es-BO');
  }
}


