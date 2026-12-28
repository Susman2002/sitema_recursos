import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  INITIAL_BALANCE_CSV_MIME_TYPE,
  INITIAL_BALANCE_FILE_MAX_BYTES,
  INITIAL_BALANCE_XLSX_MIME_TYPE,
  type InitialBalanceCommitResult,
  type InitialBalanceOverview,
  type InitialBalancePreview,
  type InitialBalanceReconciliation,
} from '@rrhh/contracts';
import { forkJoin } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { ApiClient } from '../../core/api-client';
import { AuthService } from '../../core/auth.service';
import { triggerBlobDownload } from '../../core/download';
import { apiErrorMessage } from '../../core/http-error';

interface ImportForm {
  year: number | null;
  sourceReference: string;
  authorizationReference: string;
  notes: string;
}

type TemplateFormat = 'xlsx' | 'csv';

function currentYear(): number {
  return new Date().getFullYear();
}

function fileContentType(file: File): string {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    return INITIAL_BALANCE_XLSX_MIME_TYPE;
  }
  if (lower.endsWith('.csv')) {
    return INITIAL_BALANCE_CSV_MIME_TYPE;
  }
  return file.type || 'application/octet-stream';
}

function validateBalanceFile(file: File): string | null {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv')) {
    return 'Seleccione un archivo Excel (.xlsx) o CSV (.csv).';
  }
  if (file.size === 0) {
    return 'El archivo está vacío.';
  }
  if (file.size > INITIAL_BALANCE_FILE_MAX_BYTES) {
    return `El archivo supera el tamaño máximo permitido (${INITIAL_BALANCE_FILE_MAX_BYTES / (1024 * 1024)} MB).`;
  }
  return null;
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
  protected readonly downloadingTemplate = signal<TemplateFormat | null>(null);
  protected readonly formError = signal<string | null>(null);
  protected readonly preview = signal<InitialBalancePreview | null>(null);
  protected readonly selectedFile = signal<File | null>(null);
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
    this.selectedFile.set(null);
    this.dialogVisible.set(true);
  }

  protected onFileSelected(event: Event): void {
    this.formError.set(null);
    this.preview.set(null);
    const input = event.target as HTMLInputElement;
    const file = input.files && input.files.length > 0 ? input.files[0] : null;
    if (!file) {
      this.selectedFile.set(null);
      return;
    }
    const validation = validateBalanceFile(file);
    if (validation) {
      this.formError.set(validation);
      this.selectedFile.set(null);
      input.value = '';
      return;
    }
    this.selectedFile.set(file);
    if (!this.form.sourceReference.trim()) {
      this.form.sourceReference = file.name;
    }
  }

  protected buildFilePath(action: 'preview' | 'commit', includeAuthorization: boolean): string | null {
    const year = this.form.year;
    const sourceReference = this.form.sourceReference.trim();
    const file = this.selectedFile();
    if (year === null || !Number.isInteger(year) || year < 2000 || year > 2200) {
      this.formError.set('Indique una gestión válida entre 2000 y 2200.');
      return null;
    }
    if (!sourceReference) {
      this.formError.set('Indique la referencia de la fuente o planilla.');
      return null;
    }
    if (!file) {
      this.formError.set('Seleccione un archivo Excel (.xlsx) o CSV (.csv).');
      return null;
    }
    const authorizationReference = this.form.authorizationReference.trim();
    if (includeAuthorization && authorizationReference.length < 3) {
      this.formError.set('Indique la referencia de autorización (mínimo 3 caracteres) para confirmar.');
      return null;
    }
    const params = new URLSearchParams();
    params.set('year', String(year));
    params.set('sourceReference', sourceReference);
    if (authorizationReference) {
      params.set('authorizationReference', authorizationReference);
    }
    const notes = this.form.notes.trim();
    if (notes) {
      params.set('notes', notes);
    }
    params.set('filename', file.name);
    return `/initial-balances/file/${action}?${params.toString()}`;
  }

  protected runPreview(): void {
    if (this.previewing() || this.committing()) {
      return;
    }
    this.formError.set(null);
    const file = this.selectedFile();
    const path = this.buildFilePath('preview', false);
    if (!file || !path) {
      return;
    }
    this.previewing.set(true);
    this.api.postBinary<InitialBalancePreview>(path, file, fileContentType(file)).subscribe({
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
    const file = this.selectedFile();
    const path = this.buildFilePath('commit', true);
    if (!file || !path) {
      return;
    }
    this.committing.set(true);
    this.api.postBinary<InitialBalanceCommitResult>(path, file, fileContentType(file)).subscribe({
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

  protected downloadTemplate(format: TemplateFormat): void {
    if (this.downloadingTemplate()) {
      return;
    }
    this.formError.set(null);
    this.downloadingTemplate.set(format);
    this.api.getBlob(`/initial-balances/template?format=${format}`).subscribe({
      next: (blob) => {
        this.downloadingTemplate.set(null);
        triggerBlobDownload(blob, `plantilla-saldos-iniciales.${format}`);
      },
      error: (error: unknown) => {
        this.downloadingTemplate.set(null);
        this.formError.set(
          apiErrorMessage(error, 'No se pudo descargar la plantilla de saldos iniciales.'),
        );
      },
    });
  }

  protected issueLabel(rowIndex: number | null): string {
    return rowIndex === null ? 'General' : `Fila de datos ${rowIndex + 1}`;
  }

  protected formatDateTime(value: string): string {
    return new Date(value).toLocaleString('es-BO');
  }
}
