import { Component, OnInit, OnDestroy, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { AuthService } from '../../services/auth.service';
import {
  AnalyticsService,
  AnalyticsMetricsSnapshot,
  KafkaTopicSummary,
  KafkaConsumerGroupSummary,
  KafkaDltRecord
} from '../../services/analytics.service';
import { WebpayService, EstadoPagoClienteRecord } from '../../services/webpay.service';
import { CuponesService, Cupon, RedencionCupon, CuponBloqueoFraude, TipoDescuento } from '../../services/cupones.service';
import { environment } from '../../../environments/environment';
import { AntifraudBurstModalComponent } from '../../components/antifraud-burst-modal.component';

interface RabbitQueue {
  name: string;
  messages_ready: number;
  messages_unacknowledged: number;
  consumers: number;
  state: string;
}

interface ServiceConsumerControl {
  name: string;
  serviceId: string;
  queue: string;
  exchange: string;
  type: 'Pub/Sub' | 'P2P';
  endpoint: string;
  running: boolean;
  loading: boolean;
  dockerCmd: string;
}

interface PostmanScenario {
  id: string;
  title: string;
  description: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  url: string;
  bodyType: 'none' | 'json' | 'form';
  jsonBody?: string;
  formFields?: { key: string; value: string }[];
  requiresAuth: boolean;
}

@Component({
  selector: 'app-ti-console',
  standalone: true,
  imports: [CommonModule, FormsModule, AntifraudBurstModalComponent],
  template: `
    <div class="page-shell">
      <!-- Header -->
      <div class="page-header">
        <div>
          <span class="page-eyebrow">
            <i class="ph ph-terminal-window"></i> Modo Desarrollador · Consola TI
          </span>
          <h1 class="page-title">Topología AMQP, Colas y Pruebas API</h1>
          <p class="page-subtitle">
            Monitoreo en vivo de RabbitMQ, control de pausa/reanudación de consumidores por microservicio y suite de pruebas tipo Postman.
          </p>
        </div>
        <div class="page-actions">
          <button class="btn btn-outline" (click)="refreshAll()">
            <i class="ph ph-arrows-clockwise" [class.ph-spin]="refreshing()"></i>
            <span>Actualizar Todo</span>
          </button>
          <button
            type="button"
            class="btn"
            [ngClass]="autoRefresh() ? 'btn-blue' : 'btn-outline'"
            (click)="toggleAutoRefresh()">
            <i class="ph" [ngClass]="autoRefresh() ? 'ph-check-circle' : 'ph-clock'"></i>
            <span>Auto-refresco (3s): {{ autoRefresh() ? 'ON' : 'OFF' }}</span>
          </button>
        </div>
      </div>

      <!-- Error / Alert Banner -->
      <div class="alert-banner" *ngIf="consoleMessage()" [class.error]="isError()" [class.success]="!isError()">
        <span>
          <i class="ph" [class.ph-check-circle]="!isError()" [class.ph-warning-circle]="isError()"></i>
          {{ consoleMessage() }}
        </span>
        <button class="btn-danger-ghost" (click)="consoleMessage.set('')"><i class="ph ph-x"></i></button>
      </div>

      <!-- Navigation Tabs: Topología / Consumidores, Analytics WS, Kafka Admin & Mini-Postman -->
      <div class="console-tabs-nav">
        <button
          type="button"
          class="tab-btn"
          [class.active]="activeTab() === 'RABBITMQ'"
          (click)="activeTab.set('RABBITMQ')">
          <i class="ph ph-graph"></i>
          <span>Topología AMQP & Consumidores</span>
        </button>
        <button
          type="button"
          class="tab-btn"
          [class.active]="activeTab() === 'ANALYTICS'"
          (click)="activeTab.set('ANALYTICS'); loadAnalyticsAndFraud()">
          <i class="ph ph-broadcast"></i>
          <span>Analytics &amp; Antifraude (WS)</span>
        </button>
        <button
          type="button"
          class="tab-btn"
          [class.active]="activeTab() === 'KAFKA'"
          (click)="activeTab.set('KAFKA'); loadKafkaAdmin()">
          <i class="ph ph-tree-structure"></i>
          <span>Kafka Admin &amp; Carga</span>
        </button>
        <button
          type="button"
          class="tab-btn"
          [class.active]="activeTab() === 'CUPONES'"
          (click)="activeTab.set('CUPONES'); loadCuponesAdmin()">
          <i class="ph ph-ticket"></i>
          <span>Cupones (v1)</span>
        </button>
        <button
          type="button"
          class="tab-btn"
          [class.active]="activeTab() === 'POSTMAN'"
          (click)="activeTab.set('POSTMAN')">
          <i class="ph ph-paper-plane-tilt"></i>
          <span>Mini-Postman (Pruebas Rubric & cURL)</span>
        </button>
      </div>

      <!-- =====================================================================
           TAB 1: RABBITMQ DASHBOARD & CONSUMER PAUSE/RESUME (T20, T21)
           ===================================================================== -->
      <div *ngIf="activeTab() === 'RABBITMQ'" class="tab-body">
        <!-- Topología Arquitectónica Resumen -->
        <div class="kpi-strip">
          <div class="kpi-card">
            <div class="kpi-header">
              <span>Exchanges Configurados</span>
              <i class="ph ph-git-fork"></i>
            </div>
            <div class="kpi-value">2</div>
            <div class="kpi-meta">1 Pub/Sub (Topic) + 1 P2P (Direct)</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-header">
              <span>Colas Durables</span>
              <i class="ph ph-tray"></i>
            </div>
            <div class="kpi-value">{{ queues().length || 6 }}</div>
            <div class="kpi-meta">5 Pub/Sub + 1 P2P</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-header">
              <span>Mensajes Listos (Ready)</span>
              <i class="ph ph-hourglass-high"></i>
            </div>
            <div class="kpi-value" [style.color]="totalReadyMessages() > 0 ? 'var(--status-warning)' : 'inherit'">
              {{ totalReadyMessages() }}
            </div>
            <div class="kpi-meta">En espera de ser procesados</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-header">
              <span>Consumidores Activos</span>
              <i class="ph ph-broadcast"></i>
            </div>
            <div class="kpi-value">{{ totalActiveConsumers() }}</div>
            <div class="kpi-meta">Conexiones AMQP abiertas</div>
          </div>
        </div>

        <!-- Diagrama Resumido de Exchanges -->
        <div class="exchanges-cards-grid">
          <div class="crm-card exchange-card">
            <div class="exchange-card-top">
              <span class="status-pill info">Pub/Sub Fan-out</span>
              <span class="mono-code">Topic Exchange</span>
            </div>
            <h3>orders.exchange</h3>
            <p>Emite el evento <code>orden.creada</code> hacia 5 colas en paralelo: stock, pagos, envíos, notificaciones y carrito.</p>
            <div class="exchange-queues-list">
              <span class="tag">stock-decrement</span>
              <span class="tag">order-payments</span>
              <span class="tag">shipping-dispatch</span>
              <span class="tag">order-notifications</span>
              <span class="tag">cart-clear</span>
            </div>
          </div>

          <div class="crm-card exchange-card">
            <div class="exchange-card-top">
              <span class="status-pill success">Punto a Punto (P2P)</span>
              <span class="mono-code">Direct Exchange</span>
            </div>
            <h3>payments.direct.exchange</h3>
            <p>Emite el evento <code>pago.procesado</code> exclusivamente hacia <code>pedidos-service</code> con routing key <code>pago.procesado</code>.</p>
            <div class="exchange-queues-list">
              <span class="tag">order-payment-confirmed</span>
            </div>
          </div>
        </div>

        <!-- Control de Consumidores por Microservicio -->
        <div class="crm-card section-card">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-toggle-left"></i>
              <span>Control de Consumidores AMQP (RabbitListener)</span>
            </div>
            <span style="font-size: 0.8rem; color: var(--corp-500);">
              Pausa el consumo sin reiniciar la JVM para demostrar acumulación y drenaje inmediato en la evaluación.
            </span>
          </div>

          <div class="crm-table-wrap">
            <table class="crm-table">
              <thead>
                <tr>
                  <th>Microservicio</th>
                  <th>Topología</th>
                  <th>Cola AMQP</th>
                  <th>Estado Listener</th>
                  <th>Acción en Vivo</th>
                  <th>Comando SSH Alternativo</th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let s of serviceControls()">
                  <td>
                    <strong>{{ s.name }}</strong>
                    <div style="font-size: 0.74rem; color: var(--corp-500);">{{ s.serviceId }}</div>
                  </td>
                  <td>
                    <span class="status-pill" [ngClass]="s.type === 'P2P' ? 'success' : 'info'">
                      {{ s.type }}
                    </span>
                  </td>
                  <td><span class="mono-code">{{ s.queue }}</span></td>
                  <td>
                    <span class="status-pill" [ngClass]="s.running ? 'success' : 'warning'">
                      <i class="ph" [ngClass]="s.running ? 'ph-play' : 'ph-pause'"></i>
                      {{ s.running ? 'ACTIVO' : 'PAUSADO' }}
                    </span>
                  </td>
                  <td>
                    <button
                      *ngIf="s.running"
                      type="button"
                      class="btn btn-outline btn-sm btn-pause"
                      [disabled]="s.loading"
                      (click)="toggleConsumer(s, false)">
                      <i class="ph ph-pause"></i>
                      <span>Pausar Consumidor</span>
                    </button>
                    <button
                      *ngIf="!s.running"
                      type="button"
                      class="btn btn-blue btn-sm btn-resume"
                      [disabled]="s.loading"
                      (click)="toggleConsumer(s, true)">
                      <i class="ph ph-play"></i>
                      <span>Reanudar Consumidor</span>
                    </button>
                  </td>
                  <td>
                    <button
                      type="button"
                      class="btn-copy-code"
                      (click)="copyToClipboard(s.dockerCmd)"
                      title="Copiar comando docker compose">
                      <code>{{ s.dockerCmd }}</code>
                      <i class="ph ph-copy"></i>
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Estado en Vivo de las Colas en RabbitMQ Management API -->
        <div class="crm-card section-card">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-tray"></i>
              <span>Estado Operativo de Colas RabbitMQ</span>
            </div>
            <button class="btn btn-outline btn-sm" (click)="loadRabbitQueues()">
              <i class="ph ph-arrows-clockwise"></i>
              <span>Actualizar Colas</span>
            </button>
          </div>

          <div class="crm-table-wrap">
            <table class="crm-table">
              <thead>
                <tr>
                  <th>Nombre de Cola</th>
                  <th>Mensajes Listos (Ready)</th>
                  <th>En Procesamiento (Unacked)</th>
                  <th>Consumidores Conectados</th>
                  <th>Estado Operativo</th>
                  <th style="text-align:right;">Acción</th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let q of queues()">
                  <td><span class="mono-code">{{ q.name }}</span></td>
                  <td>
                    <strong [style.color]="q.messages_ready > 0 ? 'var(--status-warning)' : 'var(--corp-900)'">
                      {{ q.messages_ready }}
                    </strong>
                    <span *ngIf="q.messages_ready > 0" class="badge-accumulating">Acumulando</span>
                  </td>
                  <td>{{ q.messages_unacknowledged }}</td>
                  <td>
                    <span [style.color]="q.consumers === 0 ? 'var(--status-danger)' : 'var(--commerce-emerald)'">
                      <strong>{{ q.consumers }}</strong> consumidor(es)
                    </span>
                  </td>
                  <td>
                    <span class="status-pill" [ngClass]="getQueueStatusClass(q)">
                      {{ getQueueStatusText(q) }}
                    </span>
                  </td>
                  <td style="text-align:right;">
                    <button
                      type="button"
                      class="btn-danger-ghost"
                      (click)="deleteRabbitQueue(q.name)"
                      title="Eliminar cola RabbitMQ">
                      <i class="ph ph-trash"></i>
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="empty-box" *ngIf="queues().length === 0">
            <i class="ph ph-shield-check"></i>
            <h4>RabbitMQ Management API Protegido en Red Privada</h4>
            <p>Por seguridad Cloud Native y prevención de accesos no autorizados, el broker opera aislado de internet. Acceso administrativo vía túnel SSH en el puerto 15672.</p>
          </div>
        </div>

        <!-- Administración RabbitMQ (RabbitAdmin CRUD: Colas, Exchanges, Bindings) -->
        <div class="crm-card section-card">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-sliders"></i>
              <span>Administrar Topología RabbitMQ (Colas, Exchanges y Bindings)</span>
            </div>
          </div>
          <div style="padding: 16px; display: grid; gap: 14px;">
            <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:flex-end;">
              <div>
                <label style="display:block; font-size:0.74rem; font-weight:700; margin-bottom:4px;">Nueva Cola</label>
                <input type="text" class="form-input" [(ngModel)]="rabbitAdminForm.queueName" placeholder="ej. cola-auditoria" />
              </div>
              <button type="button" class="btn btn-emerald btn-sm" (click)="createRabbitQueue()">
                <i class="ph ph-plus"></i> Crear Cola
              </button>
              <div style="margin-left:12px;">
                <label style="display:block; font-size:0.74rem; font-weight:700; margin-bottom:4px;">Nuevo Exchange</label>
                <input type="text" class="form-input" [(ngModel)]="rabbitAdminForm.exchangeName" placeholder="ej. audit.exchange" />
              </div>
              <div>
                <label style="display:block; font-size:0.74rem; font-weight:700; margin-bottom:4px;">Tipo</label>
                <select class="form-input" [(ngModel)]="rabbitAdminForm.exchangeType">
                  <option value="direct">direct</option>
                  <option value="topic">topic</option>
                  <option value="fanout">fanout</option>
                </select>
              </div>
              <button type="button" class="btn btn-blue btn-sm" (click)="createRabbitExchange()">
                <i class="ph ph-plus"></i> Crear Exchange
              </button>
            </div>

            <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:flex-end; border-top:1px dashed var(--corp-200); padding-top:12px;">
              <div>
                <label style="display:block; font-size:0.74rem; font-weight:700; margin-bottom:4px;">Cola Destino</label>
                <input type="text" class="form-input" [(ngModel)]="rabbitAdminForm.bindQueue" placeholder="ej. cola-auditoria" />
              </div>
              <div>
                <label style="display:block; font-size:0.74rem; font-weight:700; margin-bottom:4px;">Exchange Origen</label>
                <input type="text" class="form-input" [(ngModel)]="rabbitAdminForm.bindExchange" placeholder="ej. audit.exchange" />
              </div>
              <div>
                <label style="display:block; font-size:0.74rem; font-weight:700; margin-bottom:4px;">Routing Key</label>
                <input type="text" class="form-input" [(ngModel)]="rabbitAdminForm.routingKey" placeholder="ej. audit.#" />
              </div>
              <button type="button" class="btn btn-outline btn-sm" (click)="createRabbitBinding()">
                <i class="ph ph-link"></i> Crear Binding
              </button>
              <button type="button" class="btn btn-danger-ghost btn-sm" (click)="deleteRabbitExchange()" title="Eliminar exchange ingresado arriba">
                <i class="ph ph-trash"></i> Eliminar Exchange
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- =====================================================================
           TAB 2: MINI-POSTMAN TEST SUITE (T22)
           ===================================================================== -->
      <div *ngIf="activeTab() === 'POSTMAN'" class="tab-body">
        <div class="postman-grid">
          <!-- Columna Izquierda: Lista de Escenarios Predefinidos -->
          <div class="crm-card postman-scenarios-sidebar">
            <div class="crm-card-header">
              <div class="crm-card-title">
                <i class="ph ph-list-numbers"></i>
                <span>Escenarios del Rubric</span>
              </div>
            </div>
            <div class="scenarios-list">
              <button
                *ngFor="let sc of scenarios"
                type="button"
                class="scenario-item-btn"
                [class.selected]="selectedScenario.id === sc.id"
                (click)="selectScenario(sc)">
                <div class="scenario-item-top">
                  <span class="method-badge" [class]="sc.method.toLowerCase()">{{ sc.method }}</span>
                  <span class="scenario-item-title">{{ sc.title }}</span>
                </div>
                <div class="scenario-item-desc">{{ sc.description }}</div>
              </button>
            </div>
          </div>

          <!-- Columna Derecha: Consola de Petición y Respuesta -->
          <div class="crm-card postman-runner-panel">
            <div class="crm-card-header">
              <div class="crm-card-title">
                <i class="ph ph-play-circle"></i>
                <span>Ejecutor de Solicitud HTTP</span>
              </div>
              <div class="auth-mode-select">
                <label>Modo de Autenticación:</label>
                <select class="form-select" [(ngModel)]="authMode">
                  <option value="CURRENT_JWT">Token JWT de Sesión Actual (Bearer)</option>
                  <option value="NO_AUTH">Sin Token (Simular Petición Anónima 401)</option>
                </select>
              </div>
            </div>

            <div class="runner-body">
              <!-- URL Bar -->
              <div class="request-url-bar">
                <span class="method-tag" [class]="selectedScenario.method.toLowerCase()">
                  {{ selectedScenario.method }}
                </span>
                <input
                  type="text"
                  class="form-input request-url-input"
                  [(ngModel)]="requestUrl"
                  placeholder="/api/..."
                />
                <button
                  type="button"
                  class="btn btn-blue"
                  [disabled]="executingRequest()"
                  (click)="executeRequest()">
                  <i class="ph" [ngClass]="executingRequest() ? 'ph-spinner ph-spin' : 'ph-paper-plane-right'"></i>
                  <span>{{ executingRequest() ? 'Ejecutando...' : 'Enviar' }}</span>
                </button>
              </div>

              <!-- Payload Editor (si aplica) -->
              <div class="request-payload-section" *ngIf="selectedScenario.bodyType !== 'none'">
                <div class="payload-header">
                  <label>Cuerpo de la Solicitud ({{ selectedScenario.bodyType === 'json' ? 'application/json' : 'multipart/form-data' }}):</label>
                </div>

                <!-- JSON Editor -->
                <textarea
                  *ngIf="selectedScenario.bodyType === 'json'"
                  class="form-textarea payload-editor"
                  rows="7"
                  [(ngModel)]="requestPayload">
                </textarea>

                <!-- Form Data Table -->
                <div *ngIf="selectedScenario.bodyType === 'form'" class="form-fields-grid">
                  <div *ngFor="let field of formFields; let i = index" class="form-grid-2" style="margin-bottom: 8px;">
                    <input type="text" class="form-input" [(ngModel)]="field.key" placeholder="Campo" />
                    <input type="text" class="form-input" [(ngModel)]="field.value" placeholder="Valor" />
                  </div>
                </div>
              </div>

              <!-- Equivalente cURL para Copiar -->
              <div class="curl-copy-box">
                <div class="curl-box-header">
                  <span><i class="ph ph-terminal"></i> Comando cURL Equivalente (Terminal / Evaluación):</span>
                  <button type="button" class="btn btn-outline btn-sm" (click)="copyToClipboard(generatedCurl())">
                    <i class="ph ph-copy"></i>
                    <span>Copiar cURL</span>
                  </button>
                </div>
                <pre class="curl-code-snippet"><code>{{ generatedCurl() }}</code></pre>
              </div>

              <!-- Panel de Respuesta -->
              <div class="response-section" *ngIf="responseResult() as res">
                <div class="response-meta-bar">
                  <div class="response-status-badge" [class.success]="res.status >= 200 && res.status < 300" [class.error]="res.status >= 400">
                    <i class="ph" [class.ph-check-circle]="res.status < 400" [class.ph-warning-circle]="res.status >= 400"></i>
                    <span>HTTP {{ res.status }} {{ res.statusText }}</span>
                  </div>
                  <div class="response-latency">
                    <i class="ph ph-timer"></i>
                    <span>Latencia: <strong>{{ res.latencyMs }} ms</strong></span>
                  </div>
                  <div class="response-time">
                    <span>{{ res.timestamp | date:'HH:mm:ss' }}</span>
                  </div>
                </div>

                <div class="response-body-box">
                  <pre class="response-json"><code>{{ res.body }}</code></pre>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- =====================================================================
           TAB 3: REAL-TIME WEBSOCKET ANALYTICS & ANTIFRAUD MONITOR
           ===================================================================== -->
      <div *ngIf="activeTab() === 'ANALYTICS'" class="tab-body">
        <div class="kpi-strip" *ngIf="analyticsMetrics() as m">
          <div class="kpi-card">
            <div class="kpi-header"><span>Eventos Kafka</span><i class="ph ph-activity"></i></div>
            <div class="kpi-value">{{ m.totalEvents }}</div>
            <div class="kpi-meta">{{ m.totalViews }} vistas · {{ m.totalCartAdds }} carrito · {{ m.totalPurchases }} compras</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-header"><span>WebSocket Telemetry</span><i class="ph ph-broadcast"></i></div>
            <div class="kpi-value" style="font-size:1.1rem;">{{ analyticsService.wsConnected() ? 'Conectado' : 'Polling HTTP' }}</div>
            <div class="kpi-meta">/ws/analytics</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-header"><span>Alertas Antifraude</span><i class="ph ph-shield-warning"></i></div>
            <div class="kpi-value">{{ m.totalFraudAlerts }}</div>
            <div class="kpi-meta">&gt;3 intentos en 60s (bloqueo 30m)</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-header"><span>Amazon DynamoDB</span><i class="ph ph-database"></i></div>
            <div class="kpi-value" style="font-size:1.1rem;">{{ m.dynamoDbConnected ? 'Conectado' : 'Fallback RAM' }}</div>
            <div class="kpi-meta">Persistencia NoSQL</div>
          </div>
        </div>

        <div class="crm-card section-card" *ngIf="analyticsMetrics() as m">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-sparkle"></i>
              <span>Top-3 Productos Recomendados (Por Interacciones Kafka)</span>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button type="button" class="btn btn-blue btn-sm" (click)="openLiveWsMonitor()">
                <i class="ph ph-broadcast"></i> Monitor WebSocket Live (:8087)
              </button>
              <button type="button" class="btn btn-outline btn-sm" style="border-color: #f59e0b; color: #b45309;" (click)="probarAntifraudeBurst()">
                <i class="ph ph-shield-warning"></i> Probar Antifraude (4 Ventanas)
              </button>
              <button type="button" class="btn btn-outline btn-sm" (click)="loadAnalyticsAndFraud()">
                <i class="ph ph-arrows-clockwise"></i> Actualizar
              </button>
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
                  <td>{{ top.interactions }}</td>
                  <td><strong>{{ top.score | number:'1.0-1' }}</strong></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="empty-box" *ngIf="m.topProducts.length === 0">
            <i class="ph ph-sparkle"></i>
            <h4>Sin eventos en el ranking aún</h4>
            <p>Inspecciona productos o ejecuta una prueba de carga en Kafka Admin.</p>
          </div>
        </div>

        <div class="crm-card section-card" *ngIf="analyticsMetrics() as m">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-terminal-window"></i>
              <span>Stream Kafka Reciente (Tópico / Partición / Offset)</span>
            </div>
          </div>
          <div class="crm-table-wrap" *ngIf="m.recentEvents.length > 0">
            <table class="crm-table">
              <thead>
                <tr><th>Tópico</th><th>Partición</th><th>Offset</th><th>Key (Cliente)</th><th>Acción</th><th>Producto</th></tr>
              </thead>
              <tbody>
                <tr *ngFor="let evt of m.recentEvents.slice(0, 10)">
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
            <h4>Esperando eventos en Kafka...</h4>
          </div>
        </div>

        <div class="crm-card section-card">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-shield-warning"></i>
              <span>Estados Antifraude en pagos-service</span>
            </div>
          </div>
          <div class="crm-table-wrap" *ngIf="fraudStates().length > 0">
            <table class="crm-table">
              <thead>
                <tr><th>Entidad (Tarjeta/Cliente)</th><th>Intentos</th><th>Estado</th><th>Bloqueado Hasta</th><th style="text-align:right;">Acción</th></tr>
              </thead>
              <tbody>
                <tr *ngFor="let st of fraudStates()">
                  <td><span class="mono-code">{{ st.idClave }}</span></td>
                  <td>{{ st.cantidadIntentos }}</td>
                  <td>
                    <span class="status-pill" [ngClass]="st.bloqueado ? 'danger' : 'success'">
                      {{ st.bloqueado ? 'BLOQUEADO' : 'ACTIVO' }}
                    </span>
                  </td>
                  <td>{{ st.bloqueadoHasta || '—' }}</td>
                  <td style="text-align:right;">
                    <button *ngIf="st.bloqueado" class="btn btn-outline btn-sm" (click)="desbloquearEntidad(st.idClave)">
                      <i class="ph ph-lock-open"></i> Desbloquear
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="empty-box" *ngIf="fraudStates().length === 0">
            <i class="ph ph-shield-check"></i>
            <h4>Sin entidades bloqueadas por antifraude</h4>
          </div>
        </div>
      </div>

      <!-- =====================================================================
           TAB 4: KAFKA ADMIN & LOAD TEST (AdminClient API)
           ===================================================================== -->
      <div *ngIf="activeTab() === 'KAFKA'" class="tab-body">
        <div class="crm-card section-card">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-plus-circle"></i>
              <span>Crear Tópico Kafka &amp; Prueba de Carga</span>
            </div>
            <div style="display:flex; gap:8px;">
              <button type="button" class="btn btn-blue btn-sm" [disabled]="loadTesting()" (click)="runKafkaLoadTest(100)">
                <i class="ph" [ngClass]="loadTesting() ? 'ph-spinner ph-spin' : 'ph-lightning'"></i>
                <span>{{ loadTesting() ? 'Enviando...' : 'Prueba de Carga (100 eventos)' }}</span>
              </button>
              <button type="button" class="btn btn-outline btn-sm" (click)="loadKafkaAdmin()">
                <i class="ph ph-arrows-clockwise"></i> Actualizar
              </button>
            </div>
          </div>
          <div style="padding: 16px; display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end;">
            <div>
              <label style="display:block; font-size:0.75rem; font-weight:700; margin-bottom:4px;">Nombre Tópico</label>
              <input type="text" class="form-input" [(ngModel)]="newTopic.name" placeholder="ej. promo-eventos" />
            </div>
            <div>
              <label style="display:block; font-size:0.75rem; font-weight:700; margin-bottom:4px;">Particiones</label>
              <input type="number" class="form-input" [(ngModel)]="newTopic.partitions" min="1" max="16" style="width:90px;" />
            </div>
            <div>
              <label style="display:block; font-size:0.75rem; font-weight:700; margin-bottom:4px;">Réplicas (RF)</label>
              <input type="number" class="form-input" [(ngModel)]="newTopic.replicationFactor" min="1" max="3" style="width:90px;" />
            </div>
            <button type="button" class="btn btn-emerald" (click)="createKafkaTopic()">
              <i class="ph ph-plus"></i> Crear Tópico
            </button>
          </div>
        </div>

        <div class="crm-card section-card">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-list-dashes"></i>
              <span>Tópicos Kafka Activos ({{ kafkaTopics().length }})</span>
            </div>
          </div>
          <div class="crm-table-wrap" *ngIf="kafkaTopics().length > 0">
            <table class="crm-table">
              <thead>
                <tr><th>Tópico</th><th>Particiones</th><th>RF</th><th>Retention (ms)</th><th>Cleanup Policy</th><th style="text-align:right;">Acciones</th></tr>
              </thead>
              <tbody>
                <tr *ngFor="let t of kafkaTopics()">
                  <td><span class="mono-code">{{ t.name }}</span></td>
                  <td>{{ t.partitions }}</td>
                  <td>RF={{ t.replicationFactor }}</td>
                  <td>
                    <input
                      type="text"
                      class="form-input"
                      [value]="t.retentionMs || '900000'"
                      #retInput
                      style="width:105px; font-size:0.78rem; padding:4px 6px;" />
                  </td>
                  <td>
                    <select class="form-input" [value]="t.cleanupPolicy || 'delete'" #policySelect style="font-size:0.78rem; padding:4px 6px;">
                      <option value="delete">delete</option>
                      <option value="compact">compact</option>
                    </select>
                  </td>
                  <td style="text-align:right;">
                    <div style="display:inline-flex; gap:6px;">
                      <button type="button" class="btn btn-outline btn-sm" (click)="updateTopicConfig(t.name, retInput.value, policySelect.value)" title="Aplicar retention.ms y cleanup.policy">
                        Guardar Config
                      </button>
                      <button type="button" class="btn btn-outline btn-sm" (click)="addPartitionToTopic(t)" title="Incrementar particiones">
                        +1 Partición
                      </button>
                      <button type="button" class="btn-danger-ghost" (click)="deleteKafkaTopic(t.name)" title="Eliminar tópico">
                        <i class="ph ph-trash"></i>
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="empty-box" *ngIf="kafkaTopics().length === 0">
            <i class="ph ph-tree-structure"></i>
            <h4>No se encontraron tópicos Kafka o broker no disponible</h4>
          </div>
        </div>

        <div class="crm-card section-card">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-users-three"></i>
              <span>Consumer Groups &amp; Lag por Partición ({{ kafkaGroups().length }})</span>
            </div>
          </div>
          <div class="crm-table-wrap" *ngIf="kafkaGroups().length > 0">
            <table class="crm-table">
              <thead>
                <tr><th>Group ID</th><th>Estado</th><th>Miembros</th><th>Total Lag</th><th>Detalle Particiones (Offset / End / Lag)</th></tr>
              </thead>
              <tbody>
                <tr *ngFor="let g of kafkaGroups()">
                  <td><span class="mono-code">{{ g.groupId }}</span></td>
                  <td><span class="status-pill info">{{ g.state }}</span></td>
                  <td>{{ g.members }}</td>
                  <td><strong>{{ g.totalLag }}</strong></td>
                  <td>
                    <div *ngIf="g.partitions && g.partitions.length > 0" style="display:flex; flex-direction:column; gap:2px; font-size:0.76rem;">
                      <span *ngFor="let p of g.partitions" class="mono-code">
                        {{ p.topic }}[P{{ p.partition }}]: cur={{ p.currentOffset }} / end={{ p.logEndOffset }} / lag={{ p.lag }}
                      </span>
                    </div>
                    <span *ngIf="!g.partitions || g.partitions.length === 0" style="color:var(--corp-500); font-size:0.78rem;">Sin particiones asignadas</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="empty-box" *ngIf="kafkaGroups().length === 0">
            <i class="ph ph-users"></i>
            <h4>Sin consumer groups activos</h4>
          </div>
        </div>

        <!-- Inspector y Reproceso de Dead Letter Topics (.DLT) -->
        <div class="crm-card section-card">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-warning-octagon"></i>
              <span>Dead Letter Topics (.DLT) &amp; Reproceso</span>
            </div>
            <div style="display:flex; gap:8px; align-items:center;">
              <select class="form-input" [(ngModel)]="selectedDltTopic" style="font-size:0.82rem; padding:5px 8px;">
                <option value="interacciones-user.DLT">interacciones-user.DLT</option>
                <option value="payment-attempts.DLT">payment-attempts.DLT</option>
                <option value="fraud-alerts.DLT">fraud-alerts.DLT</option>
                <option value="cupones-eventos.DLT">cupones-eventos.DLT</option>
              </select>
              <button type="button" class="btn btn-outline btn-sm" (click)="inspectDltTopic()">
                <i class="ph ph-magnifying-glass"></i> Inspeccionar .DLT
              </button>
              <button type="button" class="btn btn-blue btn-sm" (click)="reprocessDltTopic()">
                <i class="ph ph-arrow-counter-clockwise"></i> Reprocesar .DLT
              </button>
            </div>
          </div>
          <div class="crm-table-wrap" *ngIf="dltRecords().length > 0">
            <table class="crm-table">
              <thead>
                <tr><th>Partición / Offset</th><th>Key</th><th>Payload</th><th>Headers DLT</th></tr>
              </thead>
              <tbody>
                <tr *ngFor="let rec of dltRecords()">
                  <td><span class="mono-code">P{{ rec.partition }}@{{ rec.offset }}</span></td>
                  <td>{{ rec.key || 'null' }}</td>
                  <td><code style="font-size:0.75rem;">{{ rec.payload }}</code></td>
                  <td><code style="font-size:0.72rem;">{{ rec.headers | json }}</code></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="empty-box" *ngIf="dltRecords().length === 0">
            <i class="ph ph-check-circle"></i>
            <h4>Sin registros cargados desde {{ selectedDltTopic }}</h4>
            <p>Presiona "Inspeccionar .DLT" para consultar mensajes en Dead Letter Topic.</p>
          </div>
        </div>
      </div>

      <!-- ================================================================ -->
      <!-- TAB 5: CUPONES Y PROMOCIONES v1 (FREE MICROSERVICE)              -->
      <!-- ================================================================ -->
      <div *ngIf="activeTab() === 'CUPONES'" class="tab-body">
        <div class="crm-card section-card">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-ticket"></i>
              <span>Administración de Cupones · {{ cuponesVersionLabel() }}</span>
            </div>
            <button type="button" class="btn btn-outline btn-sm" (click)="loadCuponesAdmin()">
              <i class="ph ph-arrows-clockwise"></i> Recargar
            </button>
          </div>

          <div style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:14px; align-items:center;">
            <input type="text" class="form-input" [(ngModel)]="newCoupon.codigo" placeholder="Código (ej: CLOUD25)" style="width:150px;" />
            <input type="text" class="form-input" [(ngModel)]="newCoupon.descripcion" placeholder="Descripción" style="flex:1; min-width:180px;" />
            <select class="form-input" [(ngModel)]="newCoupon.tipoDescuento" style="width:140px;">
              <option value="PORCENTAJE">PORCENTAJE (%)</option>
              <option value="MONTO_FIJO">MONTO_FIJO ($)</option>
            </select>
            <input type="number" class="form-input" [(ngModel)]="newCoupon.valorDescuento" min="1" placeholder="Valor" style="width:95px;" />
            <input type="number" class="form-input" [(ngModel)]="newCoupon.montoMinimo" min="0" placeholder="Mín CLP" style="width:105px;" />
            <input type="number" class="form-input" [(ngModel)]="newCoupon.usosMaximos" min="1" placeholder="Max usos" style="width:95px;" />
            <button type="button" class="btn btn-blue btn-sm" (click)="createCouponAdmin()">
              <i class="ph ph-plus-circle"></i> Crear Cupón
            </button>
          </div>

          <div class="crm-table-wrap">
            <table class="crm-table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Descripción</th>
                  <th>Tipo / Valor</th>
                  <th>Mínimo</th>
                  <th>Usos</th>
                  <th>Estado</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let c of cuponesAdmin()">
                  <td><span class="mono-code">{{ c.codigo }}</span></td>
                  <td>{{ c.descripcion }}</td>
                  <td>{{ c.tipoDescuento === 'PORCENTAJE' ? c.valorDescuento + '%' : '$' + (c.valorDescuento | number:'1.0-0') }}</td>
                  <td>&#36;{{ c.montoMinimo | number:'1.0-0' }}</td>
                  <td>{{ c.usosActuales }} / {{ c.usosMaximos }}</td>
                  <td>
                    <span class="badge-pill" [ngClass]="c.activo ? 'success' : 'warning'">
                      {{ c.activo ? 'Activo' : 'Inactivo' }}
                    </span>
                  </td>
                  <td style="display:flex; gap:6px;">
                    <button type="button" class="btn btn-outline btn-sm" (click)="toggleCouponActive(c)">
                      {{ c.activo ? 'Desactivar' : 'Activar' }}
                    </button>
                    <button type="button" class="btn btn-sm btn-danger" (click)="deleteCouponAdmin(c)">
                      Eliminar
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="crm-card section-card">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-receipt"></i>
              <span>Redenciones RabbitMQ (orders.exchange → coupon-redemptions)</span>
            </div>
          </div>
          <div class="crm-table-wrap" *ngIf="cuponRedemptions().length > 0">
            <table class="crm-table">
              <thead>
                <tr><th>Orden</th><th>Cupón</th><th>Cliente</th><th>Descuento</th><th>Total Final</th><th>Fecha</th></tr>
              </thead>
              <tbody>
                <tr *ngFor="let r of cuponRedemptions()">
                  <td>#{{ r.orderId }}</td>
                  <td><span class="mono-code">{{ r.codigoCupon }}</span></td>
                  <td>{{ r.clienteEmail || '—' }}</td>
                  <td>-&#36;{{ r.descuentoAplicado | number:'1.0-0' }}</td>
                  <td>&#36;{{ r.montoFinal | number:'1.0-0' }}</td>
                  <td>{{ r.fecha | date:'short' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="empty-box" *ngIf="cuponRedemptions().length === 0">
            <i class="ph ph-ticket"></i>
            <h4>Sin redenciones registradas aún</h4>
          </div>
        </div>

        <div class="crm-card section-card" *ngIf="cuponFraudBlocks().length > 0">
          <div class="crm-card-header">
            <div class="crm-card-title">
              <i class="ph ph-shield-warning"></i>
              <span>Bloqueos por Fraude Kafka (cupones-fraud-group)</span>
            </div>
          </div>
          <div class="crm-table-wrap">
            <table class="crm-table">
              <thead>
                <tr><th>Entidad</th><th>Motivo</th><th>Hasta</th><th>Acción</th></tr>
              </thead>
              <tbody>
                <tr *ngFor="let b of cuponFraudBlocks()">
                  <td><span class="mono-code">{{ b.entityKey }}</span></td>
                  <td>{{ b.motivo }}</td>
                  <td>{{ b.bloqueadoHasta | date:'short' }}</td>
                  <td>
                    <button type="button" class="btn btn-sm btn-outline" (click)="releaseCouponFraudBlock(b.entityKey)">
                      Desbloquear
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <app-antifraud-burst-modal
        [open]="showAntifraudModal()"
        [targetClientId]="antifraudDemoClientId()"
        (closed)="showAntifraudModal.set(false)"
        (completed)="loadAnalyticsAndFraud()">
      </app-antifraud-burst-modal>
    </div>
  `,
  styles: [`
    .console-tabs-nav {
      display: flex;
      gap: 8px;
      margin-bottom: 22px;
      border-bottom: 1px solid var(--corp-200);
      padding-bottom: 8px;
    }
    .console-tabs-nav .tab-btn {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 10px 18px;
      border-radius: var(--radius-md);
      font-size: 0.9rem;
      font-weight: 700;
      color: var(--corp-600);
      background: transparent;
    }
    .console-tabs-nav .tab-btn.active {
      background: var(--corp-900);
      color: var(--surface-white);
    }
    .exchanges-cards-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
      margin-bottom: 24px;
    }
    .exchange-card {
      padding: 20px;
    }
    .exchange-card-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 10px;
    }
    .exchange-card h3 {
      font-size: 1.15rem;
      font-weight: 800;
      color: var(--corp-900);
      margin-bottom: 6px;
    }
    .exchange-card p {
      font-size: 0.85rem;
      color: var(--corp-600);
      margin-bottom: 14px;
    }
    .exchange-queues-list {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .exchange-queues-list .tag {
      font-family: var(--font-mono);
      font-size: 0.74rem;
      padding: 2px 8px;
      border-radius: 4px;
      background: var(--corp-100);
      color: var(--corp-700);
      border: 1px solid var(--corp-200);
    }
    .section-card {
      margin-bottom: 24px;
    }
    .btn-pause {
      color: var(--status-warning);
      border-color: var(--status-warning-border);
    }
    .btn-resume {
      background: var(--commerce-emerald);
    }
    .btn-copy-code {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 8px;
      background: var(--corp-100);
      border: 1px solid var(--corp-200);
      border-radius: 4px;
      color: var(--corp-700);
      font-size: 0.74rem;
    }
    .btn-copy-code:hover {
      background: var(--corp-200);
    }
    .badge-accumulating {
      display: inline-block;
      margin-left: 6px;
      padding: 1px 6px;
      font-size: 0.7rem;
      font-weight: 700;
      border-radius: var(--radius-full);
      background: var(--status-warning-subtle);
      color: var(--status-warning);
      border: 1px solid var(--status-warning-border);
    }
    /* Postman Styles */
    .postman-grid {
      display: grid;
      grid-template-columns: 340px 1fr;
      gap: 20px;
      align-items: start;
    }
    .scenarios-list {
      display: flex;
      flex-direction: column;
    }
    .scenario-item-btn {
      text-align: left;
      padding: 14px 18px;
      border-bottom: 1px solid var(--corp-100);
      display: flex;
      flex-direction: column;
      gap: 4px;
      transition: background 0.15s;
    }
    .scenario-item-btn:hover {
      background: var(--corp-50);
    }
    .scenario-item-btn.selected {
      background: var(--brand-blue-subtle);
      border-left: 3px solid var(--brand-blue);
    }
    .scenario-item-top {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .method-badge {
      font-family: var(--font-mono);
      font-size: 0.7rem;
      font-weight: 800;
      padding: 2px 6px;
      border-radius: 4px;
      text-transform: uppercase;
    }
    .method-badge.get { background: #dbeafe; color: #1e40af; }
    .method-badge.post { background: #dcfce7; color: #15803d; }
    .method-badge.put { background: #fef3c7; color: #92400e; }
    .method-badge.delete { background: #fee2e2; color: #b91c1c; }
    .scenario-item-title {
      font-size: 0.86rem;
      font-weight: 700;
      color: var(--corp-900);
    }
    .scenario-item-desc {
      font-size: 0.76rem;
      color: var(--corp-500);
      line-height: 1.3;
    }
    .runner-body {
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .request-url-bar {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .method-tag {
      font-family: var(--font-mono);
      font-size: 0.82rem;
      font-weight: 800;
      padding: 9px 14px;
      border-radius: var(--radius-sm);
      color: #ffffff;
      background: var(--corp-800);
    }
    .method-tag.get { background: #2563eb; }
    .method-tag.post { background: #059669; }
    .method-tag.put { background: #d97706; }
    .method-tag.delete { background: #dc2626; }
    .request-url-input {
      font-family: var(--font-mono);
      font-size: 0.88rem;
    }
    .payload-header label {
      font-size: 0.78rem;
      font-weight: 700;
      color: var(--corp-700);
    }
    .payload-editor {
      font-family: var(--font-mono);
      font-size: 0.82rem;
      margin-top: 6px;
      background: #0f172a;
      color: #f8fafc;
      border-radius: var(--radius-sm);
    }
    .curl-copy-box {
      background: var(--corp-50);
      border: 1px solid var(--corp-200);
      border-radius: var(--radius-md);
      padding: 12px 16px;
    }
    .curl-box-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 0.78rem;
      font-weight: 700;
      color: var(--corp-700);
      margin-bottom: 8px;
    }
    .curl-code-snippet {
      background: #0f172a;
      color: #38bdf8;
      padding: 10px 12px;
      border-radius: var(--radius-sm);
      font-family: var(--font-mono);
      font-size: 0.78rem;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-all;
    }
    .response-section {
      background: var(--surface-white);
      border: 1px solid var(--corp-200);
      border-radius: var(--radius-md);
      overflow: hidden;
    }
    .response-meta-bar {
      padding: 10px 16px;
      background: var(--corp-50);
      border-bottom: 1px solid var(--corp-200);
      display: flex;
      align-items: center;
      gap: 16px;
      font-size: 0.82rem;
    }
    .response-status-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 10px;
      border-radius: var(--radius-full);
      font-weight: 700;
      font-size: 0.8rem;
    }
    .response-status-badge.success {
      background: var(--commerce-emerald-subtle);
      color: var(--commerce-emerald-hover);
      border: 1px solid var(--commerce-emerald-border);
    }
    .response-status-badge.error {
      background: var(--status-danger-subtle);
      color: var(--status-danger);
      border: 1px solid var(--status-danger-border);
    }
    .response-latency {
      color: var(--corp-600);
    }
    .response-time {
      margin-left: auto;
      color: var(--corp-400);
      font-size: 0.75rem;
    }
    .response-body-box {
      padding: 14px 16px;
      max-height: 380px;
      overflow-y: auto;
      background: #0f172a;
    }
    .response-json {
      color: #f8fafc;
      font-family: var(--font-mono);
      font-size: 0.82rem;
      white-space: pre-wrap;
    }
    @media (max-width: 960px) {
      .postman-grid {
        grid-template-columns: 1fr;
      }
      .exchanges-cards-grid {
        grid-template-columns: 1fr;
      }
    }
  `]
})
export class TiConsoleComponent implements OnInit, OnDestroy {
  activeTab = signal<'RABBITMQ' | 'ANALYTICS' | 'KAFKA' | 'CUPONES' | 'POSTMAN'>('RABBITMQ');
  autoRefresh = signal<boolean>(false);
  refreshing = signal<boolean>(false);
  consoleMessage = signal<string>('');
  isError = signal<boolean>(false);

  queues = signal<RabbitQueue[]>([]);
  httpAnalyticsSnapshot = signal<AnalyticsMetricsSnapshot | null>(null);
  fraudStates = signal<EstadoPagoClienteRecord[]>([]);
  kafkaTopics = signal<KafkaTopicSummary[]>([]);
  kafkaGroups = signal<KafkaConsumerGroupSummary[]>([]);
  dltRecords = signal<KafkaDltRecord[]>([]);
  selectedDltTopic = 'interacciones-user.DLT';
  cuponesAdmin = signal<Cupon[]>([]);
  cuponRedemptions = signal<RedencionCupon[]>([]);
  cuponFraudBlocks = signal<CuponBloqueoFraude[]>([]);
  cuponesVersionLabel = signal<string>('v1 (1.0.0)');
  newCoupon = {
    codigo: '',
    descripcion: '',
    tipoDescuento: 'PORCENTAJE' as TipoDescuento,
    valorDescuento: 15,
    montoMinimo: 0,
    usosMaximos: 100
  };
  loadTesting = signal<boolean>(false);
  newTopic = { name: '', partitions: 3, replicationFactor: 1 };
  rabbitAdminForm = {
    queueName: '',
    exchangeName: '',
    exchangeType: 'direct',
    bindQueue: '',
    bindExchange: '',
    routingKey: ''
  };
  serviceControls = signal<ServiceConsumerControl[]>([
    {
      name: 'productos-service',
      serviceId: 'StockOrderEventListener',
      queue: 'stock-decrement',
      exchange: 'orders.exchange',
      type: 'Pub/Sub',
      endpoint: '/api/v1/productos/ops/listener',
      running: true,
      loading: false,
      dockerCmd: 'docker compose stop productos-service'
    },
    {
      name: 'pagos-service',
      serviceId: 'OrderPaymentListener',
      queue: 'order-payments',
      exchange: 'orders.exchange',
      type: 'Pub/Sub',
      endpoint: '/api/v1/pagos/ops/listener',
      running: true,
      loading: false,
      dockerCmd: 'docker compose stop pagos-service'
    },
    {
      name: 'envios-service',
      serviceId: 'ShippingOrderEventListener',
      queue: 'shipping-dispatch',
      exchange: 'orders.exchange',
      type: 'Pub/Sub',
      endpoint: '/api/v1/envios/ops/listener',
      running: true,
      loading: false,
      dockerCmd: 'docker compose stop envios-service'
    },
    {
      name: 'notifications-service',
      serviceId: 'OrderNotificationListener',
      queue: 'order-notifications',
      exchange: 'orders.exchange',
      type: 'Pub/Sub',
      endpoint: '/api/v1/notificaciones/ops/listener',
      running: true,
      loading: false,
      dockerCmd: 'docker compose stop notifications-service'
    },
    {
      name: 'carrito-service',
      serviceId: 'CartOrderEventListener',
      queue: 'cart-clear',
      exchange: 'orders.exchange',
      type: 'Pub/Sub',
      endpoint: '/api/v1/carrito/ops/listener',
      running: true,
      loading: false,
      dockerCmd: 'docker compose stop carrito-service'
    },
    {
      name: 'pedidos-service',
      serviceId: 'PaymentProcessedListener',
      queue: 'order-payment-confirmed',
      exchange: 'payments.direct.exchange',
      type: 'P2P',
      endpoint: '/api/v1/pedidos/ops/listener',
      running: true,
      loading: false,
      dockerCmd: 'docker compose stop pedidos-service'
    },
    {
      name: 'cupones-service',
      serviceId: 'OrderCouponRedemptionListener',
      queue: 'coupon-redemptions',
      exchange: 'orders.exchange',
      type: 'Pub/Sub',
      endpoint: '/api/v1/cupones/ops/listener',
      running: true,
      loading: false,
      dockerCmd: 'docker compose stop cupones-service'
    }
  ]);

  // Mini-Postman state
  readonly scenarios: PostmanScenario[] = [
    {
      id: 'prof-email',
      title: 'POST /api/email/enviar (cURL del Docente)',
      description: 'Envío de correo multipart form-data evaluado en vivo.',
      method: 'POST',
      url: '/api/email/enviar',
      bodyType: 'form',
      formFields: [
        { key: 'to', value: 'profesor@duocuc.cl' },
        { key: 'subject', value: 'Evaluación Cloud Native - Pedidos360' },
        { key: 'body', value: 'Entrega de proyecto Pedidos360: arquitectura Cloud Native, topología RabbitMQ dual y seguridad Azure/Cognito.' }
      ],
      requiresAuth: false
    },
    {
      id: 'create-order',
      title: 'POST /api/v1/pedidos (Crear Orden con Ítems)',
      description: 'Emite evento orden.creada hacia RabbitMQ e inicia el flujo asíncrono.',
      method: 'POST',
      url: '/api/v1/pedidos',
      bodyType: 'json',
      jsonBody: JSON.stringify({
        cliente: 'Empresa Constructora SpA',
        clienteEmail: 'adquisiciones@empresa.cl',
        estado: 'PENDIENTE',
        total: 1529980,
        items: [
          {
            productCode: 'PROD-001',
            productName: 'Laptop Pro 16',
            quantity: 1,
            unitPrice: 1499990
          },
          {
            productCode: 'PROD-002',
            productName: 'Mouse Inalámbrico Ergonómico',
            quantity: 1,
            unitPrice: 29990
          }
        ]
      }, null, 2),
      requiresAuth: true
    },
    {
      id: 'get-catalog',
      title: 'GET /api/v1/productos (Catálogo Público - 200)',
      description: 'Consulta pública de inventario sin autenticación requerida.',
      method: 'GET',
      url: '/api/v1/productos',
      bodyType: 'none',
      requiresAuth: false
    },
    {
      id: 'create-product-unauth',
      title: 'POST /api/v1/productos (Prueba RBAC - 401/403)',
      description: 'Creación de producto que requiere rol ADMIN.',
      method: 'POST',
      url: '/api/v1/productos',
      bodyType: 'json',
      jsonBody: JSON.stringify({
        codigo: 'TEST-001',
        nombre: 'Producto Prueba Seguridad',
        precio: 49990,
        stock: 10,
        descripcion: 'Verificación de rechazo 401 si no hay token admin'
      }, null, 2),
      requiresAuth: true
    },
    {
      id: 'update-shipment-status',
      title: 'PUT /api/v1/envios/101/estado (Logística WMS)',
      description: 'Actualización de despacho por personal de operaciones (rol Despachador).',
      method: 'PUT',
      url: '/api/v1/envios/101/estado',
      bodyType: 'json',
      jsonBody: JSON.stringify({
        estado: 'EN_TRANSITO'
      }, null, 2),
      requiresAuth: true
    },
    {
      id: 'ops-pagos-status',
      title: 'GET /api/v1/pagos/ops/listener/status (Health AMQP)',
      description: 'Inspección del estado del consumidor P2P de pagos.',
      method: 'GET',
      url: '/api/v1/pagos/ops/listener/status',
      bodyType: 'none',
      requiresAuth: true
    },
    {
      id: 'analytics-recomendaciones',
      title: 'GET /api/v1/analytics/recomendaciones (Top-3 Kafka/DynamoDB)',
      description: 'Consulta el ranking ponderado dinámico Top-3 de productos recomendados.',
      method: 'GET',
      url: '/api/v1/analytics/recomendaciones',
      bodyType: 'none',
      requiresAuth: false
    },
    {
      id: 'analytics-load-test',
      title: 'POST /api/v1/analytics/load-test?count=50 (Burst Kafka)',
      description: 'Publica 50 eventos sintéticos hacia interacciones-user.',
      method: 'POST',
      url: '/api/v1/analytics/load-test?count=50',
      bodyType: 'none',
      requiresAuth: true
    },
    {
      id: 'webpay-iniciar',
      title: 'POST /api/v1/pagos/webpay/iniciar (Transbank + Antifraude)',
      description: 'Inicia transacción Webpay Plus validando velocidad en Kafka.',
      method: 'POST',
      url: '/api/v1/pagos/webpay/iniciar',
      bodyType: 'json',
      jsonBody: JSON.stringify({
        orderId: 991,
        clientId: 'cliente@duoc.cl',
        amount: 49990,
        returnUrl: 'http://localhost/pedidos'
      }, null, 2),
      requiresAuth: true
    },
    {
      id: 'antifraud-validar',
      title: 'POST /api/v1/pagos/antifraude/validar (Control >3 en 60s)',
      description: 'Evalúa un intento de pago por usuario contra payment-attempts (4° intento -> 429).',
      method: 'POST',
      url: '/api/v1/pagos/antifraude/validar',
      bodyType: 'json',
      jsonBody: JSON.stringify({
        clientId: 'tester@duoc.cl',
        orderId: 992,
        amount: 29990
      }, null, 2),
      requiresAuth: true
    },
    {
      id: 'kafka-admin-topics',
      title: 'GET /api/v1/kafka/admin/topics (AdminClient Kafka)',
      description: 'Lista tópicos Kafka, particiones, RF y retención.',
      method: 'GET',
      url: '/api/v1/kafka/admin/topics',
      bodyType: 'none',
      requiresAuth: true
    },
    {
      id: 'cupones-version',
      title: 'GET /api/v1/cupones/version (API Versionada v1 / 1.0.0)',
      description: 'Verifica versión semántica y encabezado X-API-Version de cupones-service.',
      method: 'GET',
      url: '/api/v1/cupones/version',
      bodyType: 'none',
      requiresAuth: false
    },
    {
      id: 'cupones-validar',
      title: 'POST /api/v1/cupones/validar (Validar DUOC10 + Kafka)',
      description: 'Calcula descuento y publica eventos en cupones-eventos e interacciones-user.',
      method: 'POST',
      url: '/api/v1/cupones/validar',
      bodyType: 'json',
      jsonBody: JSON.stringify({
        codigo: 'DUOC10',
        montoCompra: 50000,
        clientId: 'cliente@duoc.cl'
      }, null, 2),
      requiresAuth: true
    },
    {
      id: 'cupones-sugerido',
      title: 'GET /api/v1/cupones/sugerido (Consumer Group Retención)',
      description: 'Consulta elegibilidad calculada por cupones-retention-group sobre interacciones-user.',
      method: 'GET',
      url: '/api/v1/cupones/sugerido?clientId=cliente@duoc.cl',
      bodyType: 'none',
      requiresAuth: true
    }
  ];

  selectedScenario: PostmanScenario = this.scenarios[0];
  requestUrl = this.scenarios[0].url;
  requestPayload = this.scenarios[0].jsonBody || '';
  formFields = this.scenarios[0].formFields ? [...this.scenarios[0].formFields] : [];
  authMode: 'CURRENT_JWT' | 'NO_AUTH' = 'CURRENT_JWT';

  executingRequest = signal<boolean>(false);
  responseResult = signal<{
    status: number;
    statusText: string;
    latencyMs: number;
    timestamp: Date;
    body: string;
  } | null>(null);

  private timerInterval: any = null;

  constructor(
    private http: HttpClient,
    public authService: AuthService,
    public analyticsService: AnalyticsService,
    private webpayService: WebpayService,
    private cuponesService: CuponesService
  ) {}

  loadCuponesAdmin(): void {
    this.cuponesService.getVersion().subscribe({
      next: (v) => this.cuponesVersionLabel.set(`${v.apiVersion} (${v.semanticVersion})`),
      error: () => {}
    });
    this.cuponesService.listarTodos().subscribe({
      next: (list) => this.cuponesAdmin.set(Array.isArray(list) ? list : []),
      error: () => {}
    });
    this.cuponesService.listarRedenciones().subscribe({
      next: (reds) => this.cuponRedemptions.set(Array.isArray(reds) ? reds : []),
      error: () => {}
    });
    this.cuponesService.listarBloqueos().subscribe({
      next: (blocks) => this.cuponFraudBlocks.set(Array.isArray(blocks) ? blocks : []),
      error: () => {}
    });
  }

  createCouponAdmin(): void {
    if (!this.newCoupon.codigo.trim() || !this.newCoupon.descripcion.trim()) {
      this.consoleMessage.set('Código y descripción son obligatorios para crear el cupón.');
      this.isError.set(true);
      return;
    }
    this.cuponesService.crear({
      codigo: this.newCoupon.codigo.trim().toUpperCase(),
      descripcion: this.newCoupon.descripcion.trim(),
      tipoDescuento: this.newCoupon.tipoDescuento,
      valorDescuento: Number(this.newCoupon.valorDescuento),
      montoMinimo: Number(this.newCoupon.montoMinimo || 0),
      usosMaximos: Number(this.newCoupon.usosMaximos || 100),
      activo: true
    }).subscribe({
      next: (c) => {
        this.consoleMessage.set(`Cupón ${c.codigo} creado correctamente.`);
        this.isError.set(false);
        this.newCoupon = { codigo: '', descripcion: '', tipoDescuento: 'PORCENTAJE', valorDescuento: 15, montoMinimo: 0, usosMaximos: 100 };
        this.loadCuponesAdmin();
      },
      error: (err) => {
        this.consoleMessage.set(err?.error?.message || 'Error al crear cupón.');
        this.isError.set(true);
      }
    });
  }

  toggleCouponActive(c: Cupon): void {
    if (!c.id) return;
    this.cuponesService.actualizar(c.id, { ...c, activo: !c.activo }).subscribe({
      next: () => {
        this.consoleMessage.set(`Estado de ${c.codigo} actualizado.`);
        this.isError.set(false);
        this.loadCuponesAdmin();
      },
      error: () => {
        this.consoleMessage.set(`No se pudo actualizar ${c.codigo}.`);
        this.isError.set(true);
      }
    });
  }

  deleteCouponAdmin(c: Cupon): void {
    if (!c.id) return;
    this.cuponesService.eliminar(c.id).subscribe({
      next: () => {
        this.consoleMessage.set(`Cupón ${c.codigo} eliminado.`);
        this.isError.set(false);
        this.loadCuponesAdmin();
      },
      error: () => {
        this.consoleMessage.set(`No se pudo eliminar ${c.codigo}.`);
        this.isError.set(true);
      }
    });
  }

  releaseCouponFraudBlock(entityKey: string): void {
    this.cuponesService.liberarBloqueo(entityKey).subscribe({
      next: () => {
        this.consoleMessage.set(`Bloqueo de cupón liberado para ${entityKey}.`);
        this.isError.set(false);
        this.loadCuponesAdmin();
      },
      error: () => {
        this.consoleMessage.set(`No se pudo desbloquear ${entityKey}.`);
        this.isError.set(true);
      }
    });
  }

  analyticsMetrics(): AnalyticsMetricsSnapshot | null {
    return this.analyticsService.liveSnapshot() || this.httpAnalyticsSnapshot();
  }

  ngOnInit(): void {
    this.refreshAll();
    this.analyticsService.connectWebSocket();
    this.loadAnalyticsAndFraud();
  }

  ngOnDestroy(): void {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
    }
    this.analyticsService.disconnectWebSocket();
  }

  loadAnalyticsAndFraud(): void {
    this.analyticsService.getMetrics().subscribe({
      next: (snap) => this.httpAnalyticsSnapshot.set(snap),
      error: () => {}
    });
    this.webpayService.listarEstadosAntifraude().subscribe({
      next: (states) => this.fraudStates.set(Array.isArray(states) ? states : []),
      error: () => {}
    });
  }

  antifraudTesting = signal<boolean>(false);
  showAntifraudModal = signal<boolean>(false);
  antifraudDemoClientId = signal<string>('demo-ti@pedidos360.cl');

  openLiveWsMonitor(): void {
    if (typeof window === 'undefined') return;
    const isApiGwHttps = window.location.protocol === 'https:' && window.location.hostname.includes('execute-api');
    const url = isApiGwHttps ? 'http://44.221.161.188/ws-live' : `${window.location.origin}/ws-live`;
    window.open(url, '_blank', 'noopener');
  }

  probarAntifraudeBurst(): void {
    this.antifraudDemoClientId.set(`demo-ti-${Date.now().toString().slice(-4)}@pedidos360.cl`);
    this.showAntifraudModal.set(true);
  }

  desbloquearEntidad(entityKey: string): void {
    this.webpayService.desbloquearEntidad(entityKey).subscribe({
      next: () => {
        this.consoleMessage.set(`Entidad ${entityKey} desbloqueada correctamente.`);
        this.isError.set(false);
        this.loadAnalyticsAndFraud();
      },
      error: () => {
        this.consoleMessage.set(`No se pudo desbloquear ${entityKey}.`);
        this.isError.set(true);
      }
    });
  }

  loadKafkaAdmin(): void {
    this.analyticsService.listTopics().subscribe({
      next: (topics) => this.kafkaTopics.set(Array.isArray(topics) ? topics : []),
      error: () => {}
    });
    this.analyticsService.listConsumerGroups().subscribe({
      next: (groups) => this.kafkaGroups.set(Array.isArray(groups) ? groups : []),
      error: () => {}
    });
  }

  createKafkaTopic(): void {
    const name = this.newTopic.name.trim();
    if (!name) return;
    this.analyticsService.createTopic({
      name,
      partitions: Number(this.newTopic.partitions) || 3,
      replicationFactor: Number(this.newTopic.replicationFactor) || 1
    }).subscribe({
      next: () => {
        this.consoleMessage.set(`Tópico Kafka "${name}" creado correctamente.`);
        this.isError.set(false);
        this.newTopic = { name: '', partitions: 3, replicationFactor: 1 };
        this.loadKafkaAdmin();
      },
      error: (err) => {
        this.consoleMessage.set(err?.error?.details || err?.error?.error || 'Error al crear tópico Kafka.');
        this.isError.set(true);
      }
    });
  }

  addPartitionToTopic(topic: KafkaTopicSummary): void {
    this.analyticsService.updateTopic(topic.name, { partitions: (topic.partitions || 1) + 1 }).subscribe({
      next: () => {
        this.consoleMessage.set(`Particiones de "${topic.name}" actualizadas.`);
        this.isError.set(false);
        this.loadKafkaAdmin();
      },
      error: (err) => {
        this.consoleMessage.set(err?.error?.details || 'No se pudieron actualizar las particiones.');
        this.isError.set(true);
      }
    });
  }

  updateTopicConfig(topicName: string, retentionMs: string, cleanupPolicy: string): void {
    this.analyticsService.updateTopic(topicName, { retentionMs: retentionMs.trim(), cleanupPolicy }).subscribe({
      next: () => {
        this.consoleMessage.set(`Configuración de "${topicName}" actualizada (retention.ms=${retentionMs}, cleanup.policy=${cleanupPolicy}).`);
        this.isError.set(false);
        this.loadKafkaAdmin();
      },
      error: (err) => {
        this.consoleMessage.set(err?.error?.details || 'No se pudo actualizar la configuración del tópico.');
        this.isError.set(true);
      }
    });
  }

  inspectDltTopic(): void {
    this.analyticsService.inspectDlt(this.selectedDltTopic, 20).subscribe({
      next: (records) => {
        this.dltRecords.set(Array.isArray(records) ? records : []);
        this.consoleMessage.set(`Inspeccionados ${this.dltRecords().length} registros en ${this.selectedDltTopic}.`);
        this.isError.set(false);
      },
      error: (err) => {
        this.consoleMessage.set(err?.error?.details || 'No se pudo consultar el tópico .DLT.');
        this.isError.set(true);
      }
    });
  }

  reprocessDltTopic(): void {
    this.analyticsService.reprocessDlt(this.selectedDltTopic, 20).subscribe({
      next: (res) => {
        this.consoleMessage.set(`DLT reprocesado: ${res['republished'] ?? 0} mensajes reenviados a ${res['targetTopic']}.`);
        this.isError.set(false);
        this.inspectDltTopic();
      },
      error: (err) => {
        this.consoleMessage.set(err?.error?.details || 'Error al reprocesar el tópico .DLT.');
        this.isError.set(true);
      }
    });
  }

  createRabbitQueue(): void {
    const name = this.rabbitAdminForm.queueName.trim();
    if (!name) return;
    this.http.post(`${environment.pagosApiUrl}/ops/rabbitmq/queues`, { name, durable: true }).subscribe({
      next: () => {
        this.consoleMessage.set(`Cola RabbitMQ "${name}" creada.`);
        this.isError.set(false);
        this.rabbitAdminForm.queueName = '';
        this.loadRabbitQueues();
      },
      error: (err) => {
        this.consoleMessage.set(err?.error?.error || 'Error al crear la cola RabbitMQ.');
        this.isError.set(true);
      }
    });
  }

  deleteRabbitQueue(name: string): void {
    if (!confirm(`¿Eliminar cola RabbitMQ "${name}"?`)) return;
    this.http.delete(`${environment.pagosApiUrl}/ops/rabbitmq/queues/${encodeURIComponent(name)}`).subscribe({
      next: () => {
        this.consoleMessage.set(`Cola RabbitMQ "${name}" eliminada.`);
        this.isError.set(false);
        this.loadRabbitQueues();
      },
      error: (err) => {
        this.consoleMessage.set(err?.error?.error || 'No se pudo eliminar la cola RabbitMQ.');
        this.isError.set(true);
      }
    });
  }

  createRabbitExchange(): void {
    const name = this.rabbitAdminForm.exchangeName.trim();
    if (!name) return;
    this.http.post(`${environment.pagosApiUrl}/ops/rabbitmq/exchanges`, {
      name,
      type: this.rabbitAdminForm.exchangeType,
      durable: true
    }).subscribe({
      next: () => {
        this.consoleMessage.set(`Exchange "${name}" (${this.rabbitAdminForm.exchangeType}) creado.`);
        this.isError.set(false);
      },
      error: (err) => {
        this.consoleMessage.set(err?.error?.error || 'Error al crear el exchange RabbitMQ.');
        this.isError.set(true);
      }
    });
  }

  deleteRabbitExchange(): void {
    const name = this.rabbitAdminForm.exchangeName.trim();
    if (!name || !confirm(`¿Eliminar exchange RabbitMQ "${name}"?`)) return;
    this.http.delete(`${environment.pagosApiUrl}/ops/rabbitmq/exchanges/${encodeURIComponent(name)}`).subscribe({
      next: () => {
        this.consoleMessage.set(`Exchange "${name}" eliminado.`);
        this.isError.set(false);
        this.rabbitAdminForm.exchangeName = '';
      },
      error: (err) => {
        this.consoleMessage.set(err?.error?.error || 'No se pudo eliminar el exchange.');
        this.isError.set(true);
      }
    });
  }

  createRabbitBinding(): void {
    const { bindQueue, bindExchange, routingKey } = this.rabbitAdminForm;
    if (!bindQueue.trim() || !bindExchange.trim()) return;
    this.http.post(`${environment.pagosApiUrl}/ops/rabbitmq/bindings`, {
      queueName: bindQueue.trim(),
      exchangeName: bindExchange.trim(),
      routingKey: routingKey.trim()
    }).subscribe({
      next: () => {
        this.consoleMessage.set(`Binding ${bindExchange} -> ${bindQueue} (${routingKey || '*'}) creado.`);
        this.isError.set(false);
      },
      error: (err) => {
        this.consoleMessage.set(err?.error?.error || 'Error al crear el binding RabbitMQ.');
        this.isError.set(true);
      }
    });
  }

  deleteKafkaTopic(name: string): void {
    if (!confirm(`¿Eliminar tópico Kafka "${name}"?`)) return;
    this.analyticsService.deleteTopic(name).subscribe({
      next: () => {
        this.consoleMessage.set(`Tópico "${name}" eliminado.`);
        this.isError.set(false);
        this.loadKafkaAdmin();
      },
      error: (err) => {
        this.consoleMessage.set(err?.error?.details || 'No se pudo eliminar el tópico.');
        this.isError.set(true);
      }
    });
  }

  runKafkaLoadTest(count: number): void {
    this.loadTesting.set(true);
    this.analyticsService.runLoadTest(count).subscribe({
      next: () => {
        this.loadTesting.set(false);
        this.consoleMessage.set(`Prueba de carga enviada: ${count} eventos publicados a interacciones-user.`);
        this.isError.set(false);
        setTimeout(() => {
          this.loadAnalyticsAndFraud();
          this.loadKafkaAdmin();
        }, 500);
      },
      error: () => {
        this.loadTesting.set(false);
        this.consoleMessage.set('Error al ejecutar la prueba de carga Kafka.');
        this.isError.set(true);
      }
    });
  }

  toggleAutoRefresh(): void {
    const next = !this.autoRefresh();
    this.autoRefresh.set(next);
    if (next) {
      this.timerInterval = setInterval(() => {
        this.loadRabbitQueues();
        this.loadAllServiceStatuses();
      }, 3000);
    } else if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }

  refreshAll(): void {
    this.refreshing.set(true);
    this.loadRabbitQueues();
    this.loadAllServiceStatuses();
    setTimeout(() => this.refreshing.set(false), 500);
  }

  loadRabbitQueues(): void {
    this.http.get<RabbitQueue[]>(`${environment.pagosApiUrl}/ops/rabbitmq/queues`).subscribe({
      next: (data) => {
        if (Array.isArray(data)) {
          this.queues.set(data.sort((a, b) => a.name.localeCompare(b.name)));
        }
      },
      error: (err) => {
        console.warn('RabbitMQ management API proxy no disponible en este momento:', err);
      }
    });
  }

  private resolveBackendUrl(path: string): string {
    if (path.startsWith('http://') || path.startsWith('https://')) {
      return path;
    }
    const routes: [string, string][] = [
      ['/api/v1/pedidos', environment.pedidosApiUrl],
      ['/api/v1/productos', environment.productosApiUrl],
      ['/api/v1/carrito', environment.carritoApiUrl],
      ['/api/v1/auth/me', environment.authMeApiUrl],
      ['/api/v1/notificaciones', environment.notificacionesApiUrl],
      ['/api/email', environment.emailApiUrl],
      ['/api/v1/envios', environment.enviosApiUrl],
      ['/api/v1/pagos', environment.pagosApiUrl],
      ['/api/v1/analytics', environment.analyticsApiUrl],
      ['/api/v1/kafka/admin', environment.kafkaAdminApiUrl],
      ['/api/v1/cupones', environment.cuponesApiUrl],
    ];
    for (const [prefix, targetBase] of routes) {
      if (path.startsWith(prefix)) {
        return targetBase + path.slice(prefix.length);
      }
    }
    return `${environment.apiBaseUrl}${path}`;
  }

  loadAllServiceStatuses(): void {
    const list = this.serviceControls();
    list.forEach(svc => {
      this.http.get<any>(`${this.resolveBackendUrl(svc.endpoint)}/status`).subscribe({
        next: (res) => {
          svc.running = !!res.running;
        },
        error: () => {
          // If endpoint is unreachable, retain current state
        }
      });
    });
  }

  toggleConsumer(svc: ServiceConsumerControl, start: boolean): void {
    svc.loading = true;
    const action = start ? 'start' : 'stop';
    this.http.post<any>(`${this.resolveBackendUrl(svc.endpoint)}/${action}`, {}).subscribe({
      next: (res) => {
        svc.loading = false;
        svc.running = !!res.running;
        this.consoleMessage.set(`Consumidor de ${svc.name} ${start ? 'reanudado' : 'pausado'} correctamente.`);
        this.isError.set(false);
        this.loadRabbitQueues();
      },
      error: (err) => {
        svc.loading = false;
        console.error(`Error al modificar listener de ${svc.name}:`, err);
        this.consoleMessage.set(`Error al cambiar estado del listener en ${svc.name}. Verifica que tengas rol Administrador.`);
        this.isError.set(true);
      }
    });
  }

  totalReadyMessages(): number {
    return this.queues().reduce((acc, q) => acc + (q.messages_ready || 0), 0);
  }

  totalActiveConsumers(): number {
    return this.queues().reduce((acc, q) => acc + (q.consumers || 0), 0);
  }

  getQueueStatusClass(q: RabbitQueue): string {
    if (q.consumers === 0) return 'warning';
    if (q.messages_ready > 0) return 'info';
    return 'success';
  }

  getQueueStatusText(q: RabbitQueue): string {
    if (q.consumers === 0) return 'Pausada (Acumulando)';
    if (q.messages_ready > 0) return 'Drenando mensajes';
    return 'Activa (En espera)';
  }

  selectScenario(sc: PostmanScenario): void {
    this.selectedScenario = sc;
    this.requestUrl = sc.url;
    this.requestPayload = sc.jsonBody || '';
    this.formFields = sc.formFields ? sc.formFields.map(f => ({ ...f })) : [];
    this.responseResult.set(null);
  }

  generatedCurl(): string {
    const sc = this.selectedScenario;
    const fullUrl = this.resolveBackendUrl(this.requestUrl);
    const tokenHeader = (this.authMode === 'CURRENT_JWT') ? `  -H "Authorization: Bearer $TOKEN" \\\n` : '';

    if (sc.bodyType === 'form') {
      const fields = this.formFields.map(f => `  -F "${f.key}=${f.value}"`).join(' \\\n');
      return `curl -X POST "${fullUrl}" \\\n${fields}`;
    }

    if (sc.bodyType === 'json') {
      const cleanJson = (this.requestPayload || '{}').replace(/\n/g, ' ');
      return `curl -X ${sc.method} "${fullUrl}" \\\n${tokenHeader}  -H "Content-Type: application/json" \\\n  -d '${cleanJson}'`;
    }

    return `curl -X ${sc.method} "${fullUrl}"${tokenHeader ? ' \\\n' + tokenHeader.replace(' \\\n', '') : ''}`;
  }

  executeRequest(): void {
    this.executingRequest.set(true);
    const startTime = performance.now();

    let headers = new HttpHeaders();
    if (this.authMode === 'NO_AUTH') {
      headers = headers.set('X-Skip-Auth-Interceptor', 'true');
    }

    let requestObservable;
    const targetUrl = this.resolveBackendUrl(this.requestUrl);

    if (this.selectedScenario.bodyType === 'form') {
      const formData = new FormData();
      this.formFields.forEach(f => formData.append(f.key, f.value));
      requestObservable = this.http.post(targetUrl, formData, {
        headers,
        observe: 'response',
        responseType: 'text'
      });
    } else if (this.selectedScenario.method === 'POST') {
      headers = headers.set('Content-Type', 'application/json');
      let body = {};
      try { body = JSON.parse(this.requestPayload); } catch { body = {}; }
      requestObservable = this.http.post(targetUrl, body, {
        headers,
        observe: 'response',
        responseType: 'text'
      });
    } else if (this.selectedScenario.method === 'PUT') {
      headers = headers.set('Content-Type', 'application/json');
      let body = {};
      try { body = JSON.parse(this.requestPayload); } catch { body = {}; }
      requestObservable = this.http.put(targetUrl, body, {
        headers,
        observe: 'response',
        responseType: 'text'
      });
    } else if (this.selectedScenario.method === 'DELETE') {
      requestObservable = this.http.delete(targetUrl, {
        headers,
        observe: 'response',
        responseType: 'text'
      });
    } else {
      requestObservable = this.http.get(targetUrl, {
        headers,
        observe: 'response',
        responseType: 'text'
      });
    }

    requestObservable.subscribe({
      next: (resp: any) => {
        const latencyMs = Math.round(performance.now() - startTime);
        this.executingRequest.set(false);
        let formattedBody = resp.body || '';
        try {
          formattedBody = JSON.stringify(JSON.parse(resp.body), null, 2);
        } catch {}

        this.responseResult.set({
          status: resp.status,
          statusText: resp.statusText || 'OK',
          latencyMs,
          timestamp: new Date(),
          body: formattedBody
        });
      },
      error: (err: any) => {
        const latencyMs = Math.round(performance.now() - startTime);
        this.executingRequest.set(false);
        let errorBody = err.error || err.message;
        try {
          if (typeof errorBody === 'string') {
            errorBody = JSON.stringify(JSON.parse(errorBody), null, 2);
          } else {
            errorBody = JSON.stringify(errorBody, null, 2);
          }
        } catch {}

        this.responseResult.set({
          status: err.status || 500,
          statusText: err.statusText || 'Error',
          latencyMs,
          timestamp: new Date(),
          body: errorBody
        });
      }
    });
  }

  copyToClipboard(text: string): void {
    navigator.clipboard.writeText(text).then(() => {
      this.consoleMessage.set('Comando copiado al portapapeles.');
      this.isError.set(false);
    });
  }
}
