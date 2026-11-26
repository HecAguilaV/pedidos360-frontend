import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export type TipoDescuento = 'PORCENTAJE' | 'MONTO_FIJO';

export interface Cupon {
  id?: number;
  codigo: string;
  descripcion: string;
  tipoDescuento: TipoDescuento;
  valorDescuento: number;
  montoMinimo: number;
  usosMaximos: number;
  usosActuales: number;
  activo: boolean;
  fechaExpiracion?: string | null;
  creadoEn?: string;
}

export interface ValidarCuponResponse {
  valido: boolean;
  bloqueadoFraude: boolean;
  codigo: string;
  tipoDescuento?: string | null;
  descuentoAplicado: number;
  montoOriginal: number;
  montoFinal: number;
  mensaje: string;
  apiVersion: string;
}

export interface CuponSugeridoResponse {
  apiVersion: string;
  sugerido: boolean;
  bloqueadoFraude?: boolean;
  codigo?: string;
  descripcion?: string;
  motivo?: string;
  interacciones?: number;
  umbralRetencion?: number;
}

export interface RedencionCupon {
  id: number;
  orderId: number;
  codigoCupon: string;
  clienteEmail?: string;
  montoOriginal: number;
  descuentoAplicado: number;
  montoFinal: number;
  fecha: string;
}

export interface CuponBloqueoFraude {
  id: number;
  entityKey: string;
  motivo: string;
  bloqueadoHasta: string;
  creadoEn: string;
}

@Injectable({
  providedIn: 'root'
})
export class CuponesService {
  private readonly baseUrl = environment.cuponesApiUrl;

  constructor(private http: HttpClient) {}

  getVersion(): Observable<{ service: string; apiVersion: string; semanticVersion: string; basePath: string }> {
    return this.http.get<{ service: string; apiVersion: string; semanticVersion: string; basePath: string }>(
      `${this.baseUrl}/version`
    );
  }

  listarActivos(): Observable<Cupon[]> {
    return this.http.get<Cupon[]>(`${this.baseUrl}/activos`);
  }

  listarTodos(): Observable<Cupon[]> {
    return this.http.get<Cupon[]>(this.baseUrl);
  }

  validar(codigo: string, montoCompra: number, clientId?: string): Observable<ValidarCuponResponse> {
    return this.http.post<ValidarCuponResponse>(`${this.baseUrl}/validar`, {
      codigo,
      montoCompra,
      clientId
    });
  }

  obtenerSugerido(clientId?: string): Observable<CuponSugeridoResponse> {
    let params = new HttpParams();
    if (clientId) {
      params = params.set('clientId', clientId);
    }
    return this.http.get<CuponSugeridoResponse>(`${this.baseUrl}/sugerido`, { params });
  }

  crear(payload: Partial<Cupon>): Observable<Cupon> {
    return this.http.post<Cupon>(this.baseUrl, payload);
  }

  actualizar(id: number, payload: Partial<Cupon>): Observable<Cupon> {
    return this.http.put<Cupon>(`${this.baseUrl}/${id}`, payload);
  }

  eliminar(id: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${id}`);
  }

  listarRedenciones(): Observable<RedencionCupon[]> {
    return this.http.get<RedencionCupon[]>(`${this.baseUrl}/redenciones`);
  }

  listarBloqueos(): Observable<CuponBloqueoFraude[]> {
    return this.http.get<CuponBloqueoFraude[]>(`${this.baseUrl}/bloqueos`);
  }

  liberarBloqueo(entityKey: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/bloqueos/${encodeURIComponent(entityKey)}`);
  }
}
