import { Component, OnDestroy, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AnalyticsMetricsSnapshot, AnalyticsService } from '../../services/analytics.service';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-ws-live',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="page-shell">
      <div class="page-header">
        <div>
          <span class="page-eyebrow">
            <i class="ph ph-broadcast"></i> AWS API Gateway WebSocket · DynamoDB Streams + Lambda
          </span>
          <h1 class="page-title">Monitor en Tiempo Real (AWS WebSocket)</h1>
          <p class="page-subtitle">
            Conexión segura <code>wss://</code> vía AWS API Gateway WebSocket + DynamoDB Streams ({{ wsEndpoint }}).
          </p>
        </div>
        <div class="page-actions">
          <span class="status-pill" [ngClass]="analyticsService.wsConnected() ? 'success' : 'warning'">
            {{ analyticsService.wsConnected() ? 'WebSocket Conectado (101)' : 'Reconectando / HTTP Fallback' }}
          </span>
          <button type="button" class="btn btn-outline" (click)="refreshSnapshot()">
            <i class="ph ph-arrows-clockwise"></i> Actualizar Snapshot
          </button>
        </div>
      </div>

      <div class="kpi-strip" *ngIf="metrics() as m">
        <div class="kpi-card">
          <div class="kpi-header"><span>Eventos Kafka</span><i class="ph ph-activity"></i></div>
          <div class="kpi-value">{{ m.totalEvents }}</div>
          <div class="kpi-meta">{{ m.totalViews }} vistas · {{ m.totalCartAdds }} carrito · {{ m.totalPurchases }} compras</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-header"><span>WebSocket Status</span><i class="ph ph-plugs-connected"></i></div>
          <div class="kpi-value" style="font-size:1.15rem;">{{ analyticsService.wsConnected() ? 'ACTIVO' : 'OFFLINE' }}</div>
          <div class="kpi-meta">{{ wsEndpoint }}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-header"><span>Alertas Antifraude</span><i class="ph ph-shield-warning"></i></div>
          <div class="kpi-value">{{ m.totalFraudAlerts }}</div>
          <div class="kpi-meta">Bloqueo preventivo &gt;3 intentos/60s</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-header"><span>Amazon DynamoDB</span><i class="ph ph-database"></i></div>
          <div class="kpi-value" style="font-size:1.15rem;">{{ m.dynamoDbConnected ? 'Conectado' : 'Fallback RAM' }}</div>
          <div class="kpi-meta">Persistencia NoSQL Cloud</div>
        </div>
      </div>

      <div class="crm-card section-card" *ngIf="metrics() as m">
        <div class="crm-card-header">
          <div class="crm-card-title">
            <i class="ph ph-sparkle"></i>
            <span>Top-3 Productos (Por Cantidad de Interacciones)</span>
          </div>
        </div>
        <div class="crm-table-wrap" *ngIf="m.topProducts.length > 0">
          <table class="crm-table">
            <thead>
              <tr><th>SKU</th><th>Producto</th><th>Categoría</th><th>Interacciones</th><th>Puntaje</th></tr>
            </thead>
            <tbody>
              <tr *ngFor="let top of m.topProducts.slice(0, 3)">
                <td><span class="mono-code">{{ top.itemId }}</span></td>
                <td><strong>{{ top.itemName }}</strong></td>
                <td>{{ top.category }}</td>
                <td><strong>{{ top.interactions }}</strong></td>
                <td>{{ top.score | number:'1.0-1' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="empty-box" *ngIf="m.topProducts.length === 0">
          <i class="ph ph-sparkle"></i>
          <h4>Esperando interacciones en la tienda...</h4>
        </div>
      </div>

      <div class="crm-card section-card" *ngIf="metrics() as m">
        <div class="crm-card-header">
          <div class="crm-card-title">
            <i class="ph ph-terminal-window"></i>
            <span>Frames Kafka Recibidos en Vivo (Tópico / Partición / Offset)</span>
          </div>
        </div>
        <div class="crm-table-wrap" *ngIf="m.recentEvents.length > 0">
          <table class="crm-table">
            <thead>
              <tr><th>Tópico</th><th>Partición</th><th>Offset</th><th>Key</th><th>Acción</th><th>Ítem</th></tr>
            </thead>
            <tbody>
              <tr *ngFor="let evt of m.recentEvents.slice(0, 12)">
                <td><span class="mono-code">{{ evt.topic }}</span></td>
                <td>P{{ evt.partition }}</td>
                <td>{{ evt.offset }}</td>
                <td>{{ evt.key }}</td>
                <td><span class="status-pill info">{{ evt.action }}</span></td>
                <td><span class="mono-code">{{ evt.itemId }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="empty-box" *ngIf="m.recentEvents.length === 0">
          <i class="ph ph-broadcast"></i>
          <h4>Conectado — haz clic o compra en la tienda para ver eventos en vivo</h4>
        </div>
      </div>

      <div class="crm-card section-card" *ngIf="metrics()?.recentFraudAlerts?.length">
        <div class="crm-card-header">
          <div class="crm-card-title">
            <i class="ph ph-warning-circle"></i>
            <span>Últimas Alertas Antifraude</span>
          </div>
        </div>
        <div class="crm-table-wrap">
          <table class="crm-table">
            <thead>
              <tr><th>Cliente</th><th>Tarjeta</th><th>Intentos</th><th>Motivo</th></tr>
            </thead>
            <tbody>
              <tr *ngFor="let a of metrics()!.recentFraudAlerts.slice(0, 10)">
                <td>{{ a.clientId }}</td>
                <td><span class="mono-code">{{ a.cardMasked }}</span></td>
                <td>{{ a.attemptCount }}</td>
                <td>{{ a.reason }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `
})
export class WsLiveComponent implements OnInit, OnDestroy {
  readonly wsEndpoint = environment.analyticsWsUrl;
  private readonly fallbackSnapshot = signal<AnalyticsMetricsSnapshot | null>(null);

  constructor(public analyticsService: AnalyticsService) {}

  metrics(): AnalyticsMetricsSnapshot | null {
    return this.analyticsService.liveSnapshot() || this.fallbackSnapshot();
  }

  ngOnInit(): void {
    this.analyticsService.connectWebSocket();
    this.refreshSnapshot();
  }

  ngOnDestroy(): void {
    this.analyticsService.disconnectWebSocket();
  }

  refreshSnapshot(): void {
    this.analyticsService.getMetrics().subscribe({
      next: (snap) => this.fallbackSnapshot.set(snap),
      error: () => {}
    });
  }
}
