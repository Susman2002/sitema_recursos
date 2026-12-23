import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';

/**
 * Cliente HTTP tipado. Todas las llamadas usan el prefijo /api, que en
 * desarrollo se redirige a la API Express mediante proxy.conf.json.
 * El interceptor de autenticación agrega el token y las credenciales.
 */
@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);

  get<T>(path: string): Observable<T> {
    return this.http.get<T>(`/api${path}`);
  }

  post<T>(path: string, body: unknown = {}): Observable<T> {
    return this.http.post<T>(`/api${path}`, body);
  }

  patch<T>(path: string, body: unknown): Observable<T> {
    return this.http.patch<T>(`/api${path}`, body);
  }

  delete<T>(path: string): Observable<T> {
    return this.http.delete<T>(`/api${path}`);
  }

  /** Sube contenido binario sin JSON (adjuntos) y devuelve la respuesta JSON tipada. */
  postBinary<T>(path: string, body: Blob, contentType: string): Observable<T> {
    return this.http.post<T>(`/api${path}`, body, {
      headers: { 'Content-Type': contentType },
    });
  }

  /** Descarga una respuesta binaria (adjuntos protegidos por autenticación). */
  getBlob(path: string): Observable<Blob> {
    return this.http.get(`/api${path}`, { responseType: 'blob' });
  }
}
