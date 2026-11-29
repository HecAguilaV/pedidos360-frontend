import { Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';

export interface ActiveFraudBlock {
  entityKey: string;
  reason: string;
  message: string;
  blockedUntil: string;
}

export interface WebpayInitResponse {
  status: string;
  url: string;
  token: string;
  buyOrder: string;
  sessionId: string;
  orderId: number;
  amount: number;
  cardMasked: string;
  attemptsInWindow: number;
}

export interface WebpayCommitResponse {
  approved: boolean;
  status: string;
  responseCode: number;
  buyOrder: string;
  amount: number;
  authorizationCode: string;
  cardNumber: string;
  paymentTypeCode: string;
  orderId: number;
  pagoId: number;
  pagoEstado: string;
}

export interface AlertaFraudeRecord {
  id: number;
  idClave: string;
  clienteId: string;
  tarjetaEnmascarada: string;
  cantidadIntentos: number;
  motivo: string;
  creadoEn: string;
}

export interface EstadoPagoClienteRecord {
  idClave: string;
  cantidadIntentos: number;
  inicioVentana: string;
  bloqueado: boolean;
  bloqueadoHasta: string | null;
}

@Injectable({
  providedIn: 'root'
})
export class WebpayService {
  private readonly pagosUrl = environment.pagosApiUrl;
  private readonly storageKey = 'p360_active_fraud_block';

  readonly activeFraudBlock = signal<ActiveFraudBlock | null>(this.loadStoredBlock());
  private blockSyncTimer: ReturnType<typeof setInterval> | null = null;
  private blockSyncInFlight = false;
  private focusHandler: (() => void) | null = null;

  constructor(private http: HttpClient) {
    if (this.activeFraudBlock()) {
      this.startBlockStatusSync();
    }
  }

  private startBlockStatusSync(): void {
    if (typeof window === 'undefined') return;
    if (this.blockSyncTimer) return;
    this.focusHandler = () => this.checkFraudBlockStillActive();
    window.addEventListener('focus', this.focusHandler);
    this.checkFraudBlockStillActive();
    this.blockSyncTimer = setInterval(() => this.checkFraudBlockStillActive(), 2500);
  }

  private stopBlockStatusSync(): void {
    if (this.blockSyncTimer) {
      clearInterval(this.blockSyncTimer);
      this.blockSyncTimer = null;
    }
    if (typeof window !== 'undefined' && this.focusHandler) {
      window.removeEventListener('focus', this.focusHandler);
      this.focusHandler = null;
    }
  }

  checkFraudBlockStillActive(): void {
    const current = this.activeFraudBlock();
    if (!current) {
      this.stopBlockStatusSync();
      return;
    }
    if (current.blockedUntil) {
      const exp = Date.parse(current.blockedUntil);
      if (!Number.isNaN(exp) && Date.now() > exp) {
        this.clearFraudBlock();
        return;
      }
    }
    if (this.blockSyncInFlight) return;
    this.blockSyncInFlight = true;
    this.listarEstadosAntifraude().subscribe({
      next: (estados) => {
        this.blockSyncInFlight = false;
        const active = this.activeFraudBlock();
        if (!active) return;
        const match = (estados || []).find((e) => e.idClave === active.entityKey);
        if (!match || !match.bloqueado) {
          this.clearFraudBlock();
        }
      },
      error: () => {
        this.blockSyncInFlight = false;
      }
    });
  }

  private loadStoredBlock(): ActiveFraudBlock | null {
    if (typeof sessionStorage === 'undefined') return null;
    try {
      const raw = sessionStorage.getItem(this.storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as ActiveFraudBlock;
      if (parsed.blockedUntil) {
        const exp = Date.parse(parsed.blockedUntil);
        if (!Number.isNaN(exp) && Date.now() > exp) {
          sessionStorage.removeItem(this.storageKey);
          return null;
        }
      }
      return parsed;
    } catch {
      return null;
    }
  }

  setFraudBlock(block: ActiveFraudBlock): void {
    this.activeFraudBlock.set(block);
    if (typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.setItem(this.storageKey, JSON.stringify(block));
      } catch {
        // ignore storage errors
      }
    }
    this.startBlockStatusSync();
  }

  clearFraudBlock(): void {
    this.activeFraudBlock.set(null);
    this.stopBlockStatusSync();
    if (typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.removeItem(this.storageKey);
      } catch {
        // ignore storage errors
      }
    }
  }

  iniciarPago(payload: {
    orderId: number;
    clientId: string;
    amount: number;
    cardNumber?: string;
    returnUrl?: string;
  }): Observable<WebpayInitResponse> {
    return this.http.post<WebpayInitResponse>(`${this.pagosUrl}/webpay/iniciar`, payload);
  }

  confirmarPago(tokenWs: string): Observable<WebpayCommitResponse> {
    return this.http.post<WebpayCommitResponse>(
      `${this.pagosUrl}/webpay/commit?token_ws=${encodeURIComponent(tokenWs)}`,
      {}
    );
  }

  validarAntifraude(payload: {
    clientId: string;
    cardNumber?: string;
    orderId?: number;
    amount?: number;
  }): Observable<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>(`${this.pagosUrl}/antifraude/validar`, payload);
  }

  listarAlertasFraude(): Observable<AlertaFraudeRecord[]> {
    return this.http.get<AlertaFraudeRecord[]>(`${this.pagosUrl}/antifraude/alertas`);
  }

  listarEstadosAntifraude(): Observable<EstadoPagoClienteRecord[]> {
    return this.http.get<EstadoPagoClienteRecord[]>(`${this.pagosUrl}/antifraude/estados`);
  }

  desbloquearEntidad(entityKey: string): Observable<{ entityKey: string; unblocked: boolean }> {
    return this.http.post<{ entityKey: string; unblocked: boolean }>(
      `${this.pagosUrl}/antifraude/desbloquear/${encodeURIComponent(entityKey)}`,
      {}
    ).pipe(
      tap(() => {
        const current = this.activeFraudBlock();
        if (!current || current.entityKey === entityKey) {
          this.clearFraudBlock();
        }
      })
    );
  }

  redirectToTransbank(url: string, tokenWs: string): void {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = url;

    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = 'token_ws';
    input.value = tokenWs;

    form.appendChild(input);
    document.body.appendChild(form);
    form.submit();
  }
}
