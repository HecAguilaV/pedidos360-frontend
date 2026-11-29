import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  ChangeDetectorRef,
  NgZone
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { WebpayService } from '../services/webpay.service';

export interface AntifraudWindowAttempt {
  windowNumber: number;
  orderId: number;
  status: 'pending' | 'running' | 'allowed' | 'blocked' | 'error';
  httpStatus?: number;
  entityKey?: string;
  attemptCount?: number;
  message: string;
}

@Component({
  selector: 'app-antifraud-burst-modal',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="af-overlay" *ngIf="open" (click)="close()">
      <div class="af-dialog" (click)="$event.stopPropagation()">
        <div class="af-header">
          <div>
            <div class="af-eyebrow"><i class="ph ph-shield-warning"></i> Demostración Real · Kafka + DynamoDB + Webpay</div>
            <h3>Simulador Antifraude: 4 Ventanas Rápidas (&gt;3 en 60s)</h3>
            <p class="af-sub">Usuario evaluado: <code class="mono-code">{{ activeClientId }}</code></p>
          </div>
          <button type="button" class="btn-danger-ghost" (click)="close()" aria-label="Cerrar">
            <i class="ph ph-x"></i>
          </button>
        </div>

        <div class="af-body">
          <div class="af-grid">
            <div
              class="af-window"
              *ngFor="let win of windows"
              [class.is-allowed]="win.status === 'allowed'"
              [class.is-blocked]="win.status === 'blocked'"
              [class.is-running]="win.status === 'running'"
              [class.is-error]="win.status === 'error'">
              <div class="af-win-top">
                <span><i class="ph ph-browsers"></i> Ventana #{{ win.windowNumber }}</span>
                <span class="af-badge" [ngClass]="'badge-' + win.status">
                  {{ badgeText(win) }}
                </span>
              </div>
              <div class="af-win-meta">
                <span>Orden #{{ win.orderId }}</span>
                <span *ngIf="win.attemptCount">Intento {{ win.attemptCount }}/3</span>
              </div>
              <div class="af-win-msg">{{ win.message }}</div>
            </div>
          </div>

          <div class="af-alert-box" *ngIf="blockedAlert">
            <div class="af-alert-title">
              <i class="ph ph-warning-octagon"></i>
              <span>ALERTA ANTIFRAUDE: USUARIO BLOQUEADO (HTTP 429)</span>
            </div>
            <p class="af-alert-desc">{{ blockedAlert.message }}</p>
            <div class="af-alert-details">
              <span><strong>Entidad:</strong> <code class="mono-code">{{ blockedAlert.entityKey }}</code></span>
              <span><strong>Intentos:</strong> {{ blockedAlert.attemptCount }}</span>
              <span *ngIf="blockedAlert.blockedUntil"><strong>Hasta:</strong> {{ blockedAlert.blockedUntil }}</span>
            </div>
            <p class="af-arch-note">
              <strong>¿Dónde verificarlo?</strong> Este bloqueo viaja por <strong>Kafka</strong> (tópicos
              <code>payment-attempts</code> → <code>fraud-alerts</code>) y se persiste en
              <strong>Amazon DynamoDB</strong> (<code>Pedidos360_AlertasFraude</code>) + PostgreSQL,
              <strong>no en RabbitMQ</strong> (RabbitMQ se encarga de órdenes/stock/despacho).
            </p>
            <div class="af-verify-actions">
              <button type="button" class="btn btn-blue btn-sm" (click)="openKafkaUi()">
                <i class="ph ph-graph"></i> Verificar en Kafka-UI (:8090)
              </button>
              <button type="button" class="btn btn-outline btn-sm" (click)="openLiveWs()">
                <i class="ph ph-broadcast"></i> Abrir Monitor WebSocket (:8087)
              </button>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                [disabled]="unblocking"
                (click)="desbloquear()">
                <i class="ph ph-lock-open"></i> {{ unblocking ? 'Desbloqueando...' : 'Desbloquear Usuario' }}
              </button>
            </div>
          </div>

          <div class="af-info-msg" *ngIf="actionFeedback">
            <i class="ph ph-check-circle"></i> {{ actionFeedback }}
          </div>
        </div>

        <div class="af-footer">
          <button type="button" class="btn btn-outline" (click)="close()">Cerrar</button>
          <button type="button" class="btn btn-blue" [disabled]="running" (click)="runBurst()">
            <i class="ph" [ngClass]="running ? 'ph-spinner ph-spin' : 'ph-play'"></i>
            <span>{{ running ? 'Ejecutando 4 ventanas...' : 'Re-ejecutar 4 Ventanas Reales' }}</span>
          </button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .af-overlay {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.6);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 1200;
      padding: 16px;
    }
    .af-dialog {
      background: #ffffff;
      border-radius: 12px;
      width: min(760px, 100%);
      max-height: 92vh;
      overflow-y: auto;
      box-shadow: 0 24px 60px rgba(15, 23, 42, 0.28);
      border: 1px solid #cbd5e1;
    }
    .af-header {
      padding: 18px 22px;
      border-bottom: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
    }
    .af-eyebrow {
      font-size: 0.75rem;
      font-weight: 700;
      color: #b45309;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      display: flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 4px;
    }
    .af-header h3 {
      margin: 0;
      font-size: 1.15rem;
      color: #0f172a;
    }
    .af-sub {
      margin: 4px 0 0;
      font-size: 0.84rem;
      color: #475569;
    }
    .af-body {
      padding: 18px 22px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .af-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }
    @media (max-width: 640px) {
      .af-grid { grid-template-columns: 1fr; }
    }
    .af-window {
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 12px 14px;
      background: #f8fafc;
      transition: all 0.2s ease;
    }
    .af-window.is-running {
      border-color: #3b82f6;
      background: #eff6ff;
    }
    .af-window.is-allowed {
      border-color: #86efac;
      background: #f0fdf4;
    }
    .af-window.is-blocked {
      border-color: #f87171;
      background: #fef2f2;
    }
    .af-window.is-error {
      border-color: #fbbf24;
      background: #fffbeb;
    }
    .af-win-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-weight: 700;
      font-size: 0.88rem;
      color: #0f172a;
      margin-bottom: 6px;
    }
    .af-badge {
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.72rem;
      font-weight: 700;
    }
    .badge-pending { background: #e2e8f0; color: #475569; }
    .badge-running { background: #dbeafe; color: #1d4ed8; }
    .badge-allowed { background: #dcfce7; color: #166534; }
    .badge-blocked { background: #fee2e2; color: #b91c1c; }
    .badge-error { background: #fef3c7; color: #92400e; }
    .af-win-meta {
      display: flex;
      justify-content: space-between;
      font-size: 0.76rem;
      color: #64748b;
      margin-bottom: 4px;
    }
    .af-win-msg {
      font-size: 0.8rem;
      color: #1e293b;
      line-height: 1.35;
    }
    .af-alert-box {
      border: 2px solid #ef4444;
      background: #fef2f2;
      border-radius: 10px;
      padding: 14px 16px;
      color: #7f1d1d;
    }
    .af-alert-title {
      display: flex;
      align-items: center;
      gap: 8px;
      font-weight: 800;
      font-size: 0.96rem;
      color: #b91c1c;
      margin-bottom: 6px;
    }
    .af-alert-desc {
      margin: 0 0 8px;
      font-size: 0.86rem;
    }
    .af-alert-details {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      font-size: 0.82rem;
      margin-bottom: 10px;
    }
    .af-arch-note {
      margin: 0 0 12px;
      padding: 8px 10px;
      border-radius: 6px;
      background: #fff1f2;
      font-size: 0.8rem;
      color: #881337;
    }
    .af-verify-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .af-info-msg {
      padding: 10px 12px;
      border-radius: 8px;
      background: #ecfdf5;
      color: #065f46;
      border: 1px solid #a7f3d0;
      font-size: 0.84rem;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .af-footer {
      padding: 14px 22px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: flex-end;
      gap: 10px;
    }
  `]
})
export class AntifraudBurstModalComponent implements OnChanges, OnDestroy {
  @Input() open = false;
  @Input() targetClientId = 'demo-antifraud@pedidos360.cl';
  @Output() closed = new EventEmitter<void>();
  @Output() completed = new EventEmitter<void>();

  activeClientId = '';
  windows: AntifraudWindowAttempt[] = [];
  running = false;
  unblocking = false;
  actionFeedback = '';
  blockedAlert: {
    entityKey: string;
    attemptCount: number;
    blockedUntil: string;
    message: string;
  } | null = null;

  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor(
    private webpayService: WebpayService,
    private cdr: ChangeDetectorRef,
    private ngZone: NgZone
  ) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open'] && this.open) {
      this.activeClientId = this.targetClientId || 'demo-antifraud@pedidos360.cl';
      this.runBurst();
    }
    if (changes['open'] && !this.open) {
      this.clearTimers();
    }
  }

  ngOnDestroy(): void {
    this.clearTimers();
  }

  private clearTimers(): void {
    this.timers.forEach(t => clearTimeout(t));
    this.timers = [];
  }

  badgeText(win: AntifraudWindowAttempt): string {
    switch (win.status) {
      case 'pending': return 'En espera';
      case 'running': return 'Enviando HTTP...';
      case 'allowed': return `HTTP ${win.httpStatus || 200} OK`;
      case 'blocked': return `HTTP ${win.httpStatus || 429} BLOQUEADO`;
      default: return `HTTP ${win.httpStatus || 'ERR'}`;
    }
  }

  runBurst(): void {
    if (this.running) return;
    this.clearTimers();
    this.running = true;
    this.blockedAlert = null;
    this.actionFeedback = '';
    const baseOrder = 9100 + Math.floor(Math.random() * 500);
    this.windows = [1, 2, 3, 4].map(n => ({
      windowNumber: n,
      orderId: baseOrder + n,
      status: 'pending',
      message: 'Esperando ejecución real en pagos-service...'
    }));
    this.executeWindow(0);
  }

  private executeWindow(index: number): void {
    if (!this.open || index >= this.windows.length) {
      this.running = false;
      this.completed.emit();
      this.cdr.detectChanges();
      return;
    }

    const win = this.windows[index];
    win.status = 'running';
    win.message = 'POST /api/v1/pagos/antifraude/validar → Kafka payment-attempts...';
    this.cdr.detectChanges();

    this.webpayService.validarAntifraude({
      clientId: this.activeClientId,
      orderId: win.orderId,
      amount: 29990
    }).subscribe({
      next: (res) => {
        this.ngZone.run(() => {
          win.status = 'allowed';
          win.httpStatus = 200;
          win.entityKey = String(res['entityKey'] || `CLIENT-${this.activeClientId}`);
          win.attemptCount = Number(res['attemptsInWindow'] || win.windowNumber);
          win.message = `Permitido (${win.entityKey}) — evento registrado en Kafka.`;
          this.cdr.detectChanges();
          const t = setTimeout(() => this.executeWindow(index + 1), 350);
          this.timers.push(t);
        });
      },
      error: (err) => {
        this.ngZone.run(() => {
          win.httpStatus = err?.status || 500;
          if (err?.status === 429) {
            win.status = 'blocked';
            win.entityKey = String(err?.error?.entityKey || `CLIENT-${this.activeClientId}`);
            win.attemptCount = Number(err?.error?.attemptCount || win.windowNumber);
            win.message = String(err?.error?.message || 'Bloqueo antifraude activado (>3 intentos en 60s).');
            if (!this.blockedAlert) {
              this.blockedAlert = {
                entityKey: win.entityKey,
                attemptCount: win.attemptCount,
                blockedUntil: String(err?.error?.blockedUntil || ''),
                message: win.message
              };
              this.webpayService.setFraudBlock({
                entityKey: win.entityKey,
                reason: 'Superó el límite de 3 intentos de pago en 60 segundos',
                message: win.message,
                blockedUntil: this.blockedAlert.blockedUntil
              });
            }
          } else {
            win.status = 'error';
            win.message = String(err?.error?.message || err?.message || 'Error al contactar pagos-service.');
          }
          this.cdr.detectChanges();
          const t = setTimeout(() => this.executeWindow(index + 1), 300);
          this.timers.push(t);
        });
      }
    });
  }

  desbloquear(): void {
    const key = this.blockedAlert?.entityKey;
    if (!key || this.unblocking) return;
    this.unblocking = true;
    this.webpayService.desbloquearEntidad(key).subscribe({
      next: () => {
        this.ngZone.run(() => {
          this.unblocking = false;
          this.actionFeedback = `Usuario ${key} desbloqueado correctamente en pagos-service.`;
          this.completed.emit();
          this.cdr.detectChanges();
        });
      },
      error: (err) => {
        this.ngZone.run(() => {
          this.unblocking = false;
          this.actionFeedback = err?.status === 403 || err?.status === 401
            ? `Inicia sesión como Administrador en Consola TI para desbloquear ${key}.`
            : 'No se pudo desbloquear la entidad en este momento.';
          this.cdr.detectChanges();
        });
      }
    });
  }

  openKafkaUi(): void {
    if (typeof window === 'undefined') return;
    const host = window.location.hostname.includes('execute-api') || window.location.hostname === 'localhost'
      ? '44.221.161.188'
      : window.location.hostname;
    window.open(`http://${host}:8090`, '_blank', 'noopener');
  }

  openLiveWs(): void {
    if (typeof window === 'undefined') return;
    const url = window.location.protocol === 'https:' && window.location.hostname.includes('execute-api')
      ? 'http://44.221.161.188/ws-live'
      : `${window.location.origin}/ws-live`;
    window.open(url, '_blank', 'noopener');
  }

  close(): void {
    this.clearTimers();
    this.running = false;
    this.closed.emit();
  }
}
