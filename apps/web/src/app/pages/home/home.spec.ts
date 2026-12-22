import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Home } from './home';

describe('Home', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Home],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('muestra API y base de datos conectadas cuando el health es ok', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();

    const request = httpMock.expectOne('/api/health');
    request.flush({
      status: 'ok',
      service: 'rrhh-api',
      timestamp: '2026-12-21T00:00:00.000Z',
      database: { status: 'up' },
    });

    await fixture.whenStable();
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('OK');
    expect(text).toContain('CONECTADA');
  });

  it('muestra error cuando no se puede contactar con la API', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();

    const request = httpMock.expectOne('/api/health');
    request.flush(
      { error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' } },
      { status: 500, statusText: 'Server Error' },
    );

    await fixture.whenStable();
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('No se pudo contactar con la API.');
  });
});
