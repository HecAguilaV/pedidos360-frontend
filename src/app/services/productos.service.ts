import { Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { Producto } from '../models/producto.model';
import { environment } from '../../environments/environment';

@Injectable({
  providedIn: 'root'
})
export class ProductosService {
  private readonly apiUrl = environment.productosApiUrl;

  readonly cachedProductos = signal<Producto[]>([]);
  readonly hasLoaded = signal<boolean>(false);

  constructor(private http: HttpClient) {}

  getProductos(): Observable<Producto[]> {
    return this.http.get<Producto[]>(this.apiUrl).pipe(
      tap((data) => {
        this.cachedProductos.set(data);
        this.hasLoaded.set(true);
      })
    );
  }

  getProducto(id: number): Observable<Producto> {
    return this.http.get<Producto>(`${this.apiUrl}/${id}`);
  }

  recordProductView(id: number, userId?: string): Observable<{ status: string; productId: number; codigo: string; clientId: string }> {
    const query = userId ? `?userId=${encodeURIComponent(userId)}` : '';
    return this.http.post<{ status: string; productId: number; codigo: string; clientId: string }>(`${this.apiUrl}/${id}/vista${query}`, {});
  }

  createProducto(producto: Producto): Observable<Producto> {
    return this.http.post<Producto>(this.apiUrl, producto).pipe(
      tap((created) => {
        const current = this.cachedProductos();
        this.cachedProductos.set([...current, created]);
      })
    );
  }

  updateProducto(id: number, producto: Producto): Observable<Producto> {
    return this.http.put<Producto>(`${this.apiUrl}/${id}`, producto).pipe(
      tap((updated) => {
        this.cachedProductos.set(
          this.cachedProductos().map(p => (p.id === id ? updated : p))
        );
      })
    );
  }

  adjustStock(id: number, payload: { delta?: number; stock?: number }): Observable<Producto> {
    return this.http.put<Producto>(`${this.apiUrl}/${id}/stock`, payload).pipe(
      tap((updated) => {
        this.cachedProductos.set(
          this.cachedProductos().map(p => (p.id === id ? updated : p))
        );
      })
    );
  }

  deleteProducto(id: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}`).pipe(
      tap(() => {
        const filtered = this.cachedProductos().filter(p => p.id !== id);
        this.cachedProductos.set(filtered);
      })
    );
  }
}
