import { Component, OnInit, inject, signal } from '@angular/core';
import type { HealthResponse } from '@rrhh/contracts';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { TagModule } from 'primeng/tag';
import { AuthService } from '../../core/auth.service';
import { HealthService } from '../../core/health.service';

type TagSeverity = 'success' | 'warn' | 'danger';

@Component({
  selector: 'app-home',
  imports: [ButtonModule, CardModule, TagModule],
  templateUrl: './home.html',
  styleUrl: './home.css',
})
export class Home implements OnInit {
  private readonly healthService = inject(HealthService);
  protected readonly auth = inject(AuthService);

  protected readonly health = signal<HealthResponse | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    this.refresh();
  }

  protected refresh(): void {
    this.loading.set(true);
    this.error.set(null);

    this.healthService.getHealth().subscribe({
      next: (health) => {
        this.health.set(health);
        this.loading.set(false);
      },
      error: () => {
        this.health.set(null);
        this.error.set('No se pudo contactar con la API.');
        this.loading.set(false);
      },
    });
  }

  protected apiLabel(): string {
    const health = this.health();
    if (!health) {
      return 'SIN RESPUESTA';
    }
    return health.status === 'ok' ? 'OK' : 'DEGRADADA';
  }

  protected apiSeverity(): TagSeverity {
    const health = this.health();
    if (!health) {
      return 'danger';
    }
    return health.status === 'ok' ? 'success' : 'warn';
  }

  protected databaseLabel(): string {
    switch (this.health()?.database.status) {
      case 'up':
        return 'CONECTADA';
      case 'down':
        return 'CAÍDA';
      case 'not_configured':
        return 'NO CONFIGURADA';
      default:
        return 'DESCONOCIDA';
    }
  }

  protected databaseSeverity(): TagSeverity {
    switch (this.health()?.database.status) {
      case 'up':
        return 'success';
      case 'not_configured':
        return 'warn';
      default:
        return 'danger';
    }
  }
}
