import { Component, OnInit, ChangeDetectorRef, NgZone } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { PedidosService } from '../../services/pedidos.service';
import { EnviosService } from '../../services/envios.service';
import { AuthService } from '../../services/auth.service';
import { WebpayService, WebpayCommitResponse } from '../../services/webpay.service';
import { Pedido } from '../../models/pedido.model';
import { AntifraudBurstModalComponent } from '../../components/antifraud-burst-modal.component';

@Component({
  selector: 'app-pedidos',
  standalone: true,
  imports: [CommonModule, FormsModule, AntifraudBurstModalComponent],
  template: `
    <div class="page-shell">
      <div class="alert-banner" *ngIf="message" [class.error]="isError" [class.success]="!isError">
        <span>
          <i class="ph" [class.ph-check-circle]="!isError" [class.ph-warning-circle]="isError"></i>
          {{ message }}
        </span>
        <button class="btn-danger-ghost" (click)="message = ''"><i class="ph ph-x"></i></button>
      </div>

      <!-- Webpay Plus Commit Receipt Banner -->
      <div class="crm-card" *ngIf="webpayReceipt" style="margin-bottom: 16px; border: 1px solid #86efac; background: #f0fdf4;">
        <div class="crm-card-header" style="border-bottom-color: #bbf7d0;">
          <div class="crm-card-title" style="color: #166534;">
            <i class="ph ph-credit-card"></i>
            <span>Comprobante Transbank Webpay Plus — {{ webpayReceipt.approved ? 'APROBADO' : webpayReceipt.status }}</span>
          </div>
          <button class="btn-danger-ghost" (click)="webpayReceipt = null"><i class="ph ph-x"></i></button>
        </div>
        <div style="padding: 12px 18px; display: flex; flex-wrap: wrap; gap: 18px; font-size: 0.86rem; color: #14532d;">
          <span><strong>Orden:</strong> #{{ webpayReceipt.orderId }}</span>
          <span><strong>BuyOrder:</strong> <code class="mono-code">{{ webpayReceipt.buyOrder }}</code></span>
          <span><strong>Autorización:</strong> {{ webpayReceipt.authorizationCode }}</span>
          <span><strong>Tarjeta:</strong> **** {{ webpayReceipt.cardNumber }} ({{ webpayReceipt.paymentTypeCode }})</span>
          <span><strong>Monto:</strong> \${{ webpayReceipt.amount | number:'1.0-0' }} CLP</span>
          <span><strong>Estado Pago:</strong> {{ webpayReceipt.pagoEstado }}</span>
        </div>
      </div>

      <!-- Page Header (Role-Adapted) -->
      <div class="page-header">
        <div>
          <span class="page-eyebrow">
            <i class="ph ph-receipt"></i>
            {{ (authService.isAdmin() || authService.isDespachador()) ? 'Gestión Comercial' : 'Cuenta de Cliente' }}
          </span>
          <h1 class="page-title">
            {{ (authService.isAdmin() || authService.isDespachador()) ? 'Gestión de Órdenes de Compra' : 'Mis Compras' }}
          </h1>
          <p class="page-subtitle">
            {{ (authService.isAdmin() || authService.isDespachador())
                ? 'Control de pedidos, estado de pago y seguimiento de despachos en Pesos Chilenos (CLP).'
                : 'Revisa el detalle de tus pedidos realizados, comprobantes con IVA y estado de despacho.' }}
          </p>
        </div>

        <div class="page-actions" style="flex-wrap: wrap;">
          <button class="btn btn-outline" (click)="loadPedidos()">
            <i class="ph ph-arrows-clockwise"></i>
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            class="btn btn-outline"
            style="border-color: #f59e0b; color: #b45309;"
            (click)="abrirSimuladorAntifraude()">
            <i class="ph ph-shield-warning"></i>
            <span>Probar Antifraude (4 Ventanas)</span>
          </button>
          <button class="btn btn-blue" *ngIf="authService.isAdmin()" (click)="openModal()">
            <i class="ph ph-plus"></i>
            <span>Nueva Orden Manual</span>
          </button>
        </div>
      </div>

      <!-- KPI Strip for Admin / Dispatcher -->
      <div class="kpi-strip" *ngIf="authService.isAdmin() || authService.isDespachador()">
        <div class="kpi-card">
          <div class="kpi-header">
            <span>Total Órdenes</span>
            <i class="ph ph-receipt"></i>
          </div>
          <div class="kpi-value">{{ pedidos.length }}</div>
          <div class="kpi-meta">Registradas en el sistema</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-header">
            <span>Ventas Totales (CLP)</span>
            <i class="ph ph-currency-dollar"></i>
          </div>
          <div class="kpi-value">\${{ totalFacturado | number:'1.0-0' }}</div>
          <div class="kpi-meta">Monto bruto con IVA (19%)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-header">
            <span>En Proceso / Pendientes</span>
            <i class="ph ph-clock"></i>
          </div>
          <div class="kpi-value">{{ ordenesPendientes }}</div>
          <div class="kpi-meta">Esperando confirmación de pago</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-header">
            <span>Pagadas / Confirmadas</span>
            <i class="ph ph-check-circle"></i>
          </div>
          <div class="kpi-value">{{ ordenesPagadas }}</div>
          <div class="kpi-meta">Listas para despacho</div>
        </div>
      </div>

      <!-- Search & Status Filter Toolbar -->
      <div class="toolbar-bar">
        <div class="search-box">
          <i class="ph ph-magnifying-glass"></i>
          <input
            type="text"
            [(ngModel)]="searchTerm"
            placeholder="Buscar por número de orden, cliente o estado..."
          />
        </div>

        <select
          class="form-select"
          [(ngModel)]="sortOrder"
          style="width: auto; min-width: 210px; font-size: 0.82rem; padding: 7px 10px;"
          title="Ordenar listado">
          <option value="date_desc">Orden: Más recientes primero</option>
          <option value="date_asc">Orden: Más antiguas primero</option>
          <option value="total_desc">Monto: Mayor a menor</option>
          <option value="total_asc">Monto: Menor a mayor</option>
          <option value="status_asc">Estado: A → Z</option>
          <option value="status_desc">Estado: Z → A</option>
          <option value="client_asc">Cliente: A → Z</option>
          <option value="client_desc">Cliente: Z → A</option>
        </select>

        <div class="filter-pills">
          <button
            type="button"
            class="filter-pill"
            [class.active]="filterEstado === 'TODOS'"
            (click)="filterEstado = 'TODOS'">
            Todas ({{ pedidos.length }})
          </button>
          <button
            type="button"
            class="filter-pill"
            [class.active]="filterEstado === 'PENDIENTE'"
            (click)="filterEstado = 'PENDIENTE'">
            Pendientes
          </button>
          <button
            type="button"
            class="filter-pill"
            [class.active]="filterEstado === 'PENDIENTE_WEBPAY'"
            (click)="filterEstado = 'PENDIENTE_WEBPAY'">
            Por Pagar Webpay
          </button>
          <button
            type="button"
            class="filter-pill"
            [class.active]="filterEstado === 'PAGADO'"
            (click)="filterEstado = 'PAGADO'">
            Pagadas
          </button>
          <button
            type="button"
            class="filter-pill"
            [class.active]="filterEstado === 'CONFIRMADO'"
            (click)="filterEstado = 'CONFIRMADO'">
            Confirmadas
          </button>
          <button
            type="button"
            class="filter-pill"
            [class.active]="filterEstado === 'ENVIADO'"
            (click)="filterEstado = 'ENVIADO'">
            En Camino
          </button>
          <button
            type="button"
            class="filter-pill"
            [class.active]="filterEstado === 'ENTREGADO'"
            (click)="filterEstado = 'ENTREGADO'">
            Entregadas
          </button>
        </div>
      </div>

      <!-- Loading -->
      <div class="crm-card empty-box" *ngIf="loading && pedidos.length === 0">
        <i class="ph ph-spinner ph-spin"></i>
        <h4>Cargando órdenes...</h4>
        <p>Obteniendo historial de compras actualizado.</p>
      </div>

      <!-- =====================================================================
           ADMIN / DISPATCHER VIEW: CRM ORDERS TABLE (T17)
           ===================================================================== -->
      <div class="crm-card" *ngIf="!loading && (authService.isAdmin() || authService.isDespachador())">
        <div class="crm-card-header">
          <div class="crm-card-title">
            <i class="ph ph-table"></i>
            <span>Listado de Órdenes ({{ filteredPedidos.length }})</span>
          </div>
        </div>

        <div class="crm-table-wrap" *ngIf="filteredPedidos.length > 0">
          <table class="crm-table">
            <thead>
              <tr>
                <th>Orden</th>
                <th>Fecha</th>
                <th>Cliente</th>
                <th>Artículos</th>
                <th>Neto (CLP)</th>
                <th>IVA 19%</th>
                <th>Total (CLP)</th>
                <th>Estado</th>
                <th style="text-align: right;">Acciones</th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let ped of filteredPedidos">
                <td><span class="mono-code">#{{ ped.id }}</span></td>
                <td>{{ ped.fecha ? (ped.fecha | date:'dd/MM/yyyy HH:mm') : 'Reciente' }}</td>
                <td>
                  <strong>{{ ped.cliente }}</strong>
                  <div *ngIf="ped.clienteEmail" style="font-size: 0.76rem; color: var(--corp-500);">
                    {{ ped.clienteEmail }}
                  </div>
                </td>
                <td>
                  <span *ngIf="ped.items && ped.items.length > 0">
                    {{ ped.items[0].productName }} (x{{ ped.items[0].quantity }})
                    <small *ngIf="ped.items.length > 1" style="color: var(--corp-500);">
                      +{{ ped.items.length - 1 }} más
                    </small>
                  </span>
                  <span *ngIf="!ped.items || ped.items.length === 0" style="color: var(--corp-500);">
                    Orden directa
                  </span>
                </td>
                <td>\${{ calcNeto(ped.total) | number:'1.0-0' }}</td>
                <td>\${{ calcIva(ped.total) | number:'1.0-0' }}</td>
                <td class="price-clp">\${{ ped.total | number:'1.0-0' }}</td>
                <td>
                  <span class="status-pill" [ngClass]="getStatusBadgeClass(ped.estado)">
                    {{ ped.estado }}
                  </span>
                </td>
                <td style="text-align: right;">
                  <div style="display: inline-flex; gap: 6px; align-items: center;">
                    <button class="btn btn-outline btn-sm" (click)="irATracking(ped.id!)">
                      <i class="ph ph-truck"></i>
                      <span>Despacho</span>
                    </button>
                    <button
                      *ngIf="authService.isAdmin()"
                      class="btn-danger-ghost"
                      (click)="deletePedido(ped.id!)"
                      title="Eliminar orden">
                      <i class="ph ph-trash"></i>
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="empty-box" *ngIf="filteredPedidos.length === 0">
          <i class="ph ph-receipt"></i>
          <h4>No hay órdenes para mostrar</h4>
          <p>No se encontraron pedidos con los criterios seleccionados.</p>
        </div>
      </div>

      <!-- =====================================================================
           CLIENT VIEW: MIS COMPRAS CARDS (T15)
           ===================================================================== -->
      <div class="client-orders-list" *ngIf="!loading && !authService.isAdmin() && !authService.isDespachador()">
        <!-- Always-visible Transbank test cards bar for pending Webpay payments -->
        <div
          class="crm-card"
          style="padding: 12px 16px; margin-bottom: 14px; background: #f8fafc; border: 1px solid #cbd5e1; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; font-size: 0.8rem;">
          <div style="display:flex; align-items:center; gap:8px; font-weight:700; color:#0f172a;">
            <i class="ph ph-credit-card" style="color:#1d4ed8; font-size:1.1rem;"></i>
            <span>Tarjetas de prueba Transbank Webpay Plus (Venc: 12/28 · CVV: 123):</span>
          </div>
          <div style="display:flex; flex-wrap:wrap; align-items:center; gap:10px;">
            <span style="display:inline-flex; align-items:center; gap:6px; background:#fff; border:1px solid #e2e8f0; border-radius:6px; padding:4px 8px;">
              Crédito: <code style="font-weight:700;">4051 8856 0044 6623</code>
              <button type="button" class="btn btn-outline btn-sm" style="padding:2px 8px; font-size:0.72rem;" (click)="copiarTarjeta('4051885600446623', 'credito')">
                {{ copiedCard === 'credito' ? '¡Copiada!' : 'Copiar' }}
              </button>
            </span>
            <span style="display:inline-flex; align-items:center; gap:6px; background:#fff; border:1px solid #e2e8f0; border-radius:6px; padding:4px 8px;">
              Débito: <code style="font-weight:700;">5186 0595 5959 0568</code>
              <button type="button" class="btn btn-outline btn-sm" style="padding:2px 8px; font-size:0.72rem;" (click)="copiarTarjeta('5186059559590568', 'debito')">
                {{ copiedCard === 'debito' ? '¡Copiada!' : 'Copiar' }}
              </button>
            </span>
          </div>
        </div>

        <article class="crm-card client-order-card" *ngFor="let ped of filteredPedidos">
          <div class="client-order-top">
            <div class="client-order-id-group">
              <span class="mono-code">ORDEN #{{ ped.id }}</span>
              <span class="client-order-date">
                <i class="ph ph-calendar-blank"></i>
                {{ ped.fecha ? (ped.fecha | date:'dd/MM/yyyy · HH:mm') : 'Reciente' }}
              </span>
            </div>
            <span class="status-pill" [ngClass]="getStatusBadgeClass(ped.estado)">
              {{ ped.estado }}
            </span>
          </div>

          <div class="client-order-body">
            <div class="client-order-items">
              <strong>Detalle de tu compra</strong>
              <ul *ngIf="ped.items && ped.items.length > 0">
                <li *ngFor="let item of ped.items">
                  <span>{{ item.quantity }}x {{ item.productName }} ({{ item.productCode }})</span>
                  <span>\${{ (item.unitPrice * item.quantity) | number:'1.0-0' }}</span>
                </li>
              </ul>
              <p *ngIf="!ped.items || ped.items.length === 0">
                Pedido registrado a nombre de {{ ped.cliente }}.
              </p>
            </div>

            <div class="client-order-totals">
              <div class="tot-row">
                <span>Monto Neto:</span>
                <span>\${{ calcNeto(ped.total) | number:'1.0-0' }}</span>
              </div>
              <div class="tot-row">
                <span>IVA (19%):</span>
                <span>\${{ calcIva(ped.total) | number:'1.0-0' }}</span>
              </div>
              <div class="tot-row final">
                <span>Total Pagado (CLP):</span>
                <strong class="price-clp">\${{ ped.total | number:'1.0-0' }}</strong>
              </div>
            </div>
          </div>

          <div class="client-order-footer">
            <span class="client-buyer-note">
              <i class="ph ph-user"></i> {{ ped.cliente }}
            </span>
            <div style="display: inline-flex; gap: 8px; align-items: center;">
              <button
                *ngIf="ped.estado === 'PENDIENTE' || ped.estado === 'PENDIENTE_WEBPAY' || ped.estado === 'PAGO_RECHAZADO'"
                class="btn btn-blue btn-sm"
                (click)="pagarConWebpay(ped)">
                <i class="ph ph-credit-card"></i>
                <span>Pagar con Webpay Plus</span>
              </button>
              <button class="btn btn-primary btn-sm" (click)="irATracking(ped.id!)">
                <i class="ph ph-truck"></i>
                <span>Ver Seguimiento de Envío</span>
              </button>
            </div>
          </div>
        </article>

        <div class="crm-card empty-box" *ngIf="filteredPedidos.length === 0">
          <i class="ph ph-shopping-bag-open"></i>
          <h4>Aún no tienes compras registradas</h4>
          <p>Explora nuestra tienda para realizar tu primer pedido.</p>
        </div>
      </div>

      <!-- =====================================================================
           MODAL: CREATE MANUAL ORDER (ADMIN ONLY, CLP)
           ===================================================================== -->
      <div class="modal-overlay" *ngIf="showModal" (click)="closeModal()">
        <div class="modal-dialog" (click)="$event.stopPropagation()">
          <div class="modal-header">
            <h3>Registrar Orden Manual</h3>
            <button class="btn-danger-ghost" (click)="closeModal()"><i class="ph ph-x"></i></button>
          </div>
          <form (ngSubmit)="onSubmit()">
            <div class="modal-body">
              <div class="form-field">
                <label>Cliente o Razón Social *</label>
                <input
                  type="text"
                  class="form-input"
                  [(ngModel)]="newPedido.cliente"
                  name="cliente"
                  placeholder="Ej. Constructora Andina SpA"
                  required />
              </div>

              <div class="form-field">
                <label>Correo del Cliente</label>
                <input
                  type="email"
                  class="form-input"
                  [(ngModel)]="newPedido.clienteEmail"
                  name="clienteEmail"
                  placeholder="contacto@empresa.cl" />
              </div>

              <div class="form-grid-2">
                <div class="form-field">
                  <label>Estado Inicial *</label>
                  <select class="form-select" [(ngModel)]="newPedido.estado" name="estado">
                    <option value="PENDIENTE">PENDIENTE</option>
                    <option value="CONFIRMADO">CONFIRMADO</option>
                    <option value="PAGADO">PAGADO</option>
                  </select>
                </div>

                <div class="form-field">
                  <label>Monto Total en CLP (IVA incl.) *</label>
                  <input
                    type="number"
                    class="form-input"
                    [(ngModel)]="newPedido.total"
                    name="total"
                    min="1"
                    step="10"
                    placeholder="Ej. 299990"
                    required />
                </div>
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline" (click)="closeModal()">Cancelar</button>
              <button
                type="submit"
                class="btn btn-blue"
                [disabled]="loading || !newPedido.cliente || newPedido.total <= 0">
                Registrar Orden
              </button>
            </div>
          </form>
        </div>
      </div>

      <app-antifraud-burst-modal
        [open]="showAntifraudModal"
        [targetClientId]="authService.currentUser()?.username || 'demo-antifraud@pedidos360.cl'"
        (closed)="showAntifraudModal = false">
      </app-antifraud-burst-modal>
    </div>
  `,
  styles: [`
    .client-orders-list {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .client-order-card {
      padding: 0;
    }
    .client-order-top {
      padding: 14px 20px;
      background: var(--corp-50);
      border-bottom: 1px solid var(--corp-200);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .client-order-id-group {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .client-order-date {
      font-size: 0.8rem;
      color: var(--corp-500);
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .client-order-body {
      padding: 18px 20px;
      display: grid;
      grid-template-columns: 1fr 260px;
      gap: 24px;
      align-items: start;
    }
    .client-order-items strong {
      display: block;
      font-size: 0.85rem;
      color: var(--corp-700);
      margin-bottom: 8px;
    }
    .client-order-items ul {
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .client-order-items li {
      display: flex;
      justify-content: space-between;
      font-size: 0.86rem;
      color: var(--corp-800);
      padding-bottom: 4px;
      border-bottom: 1px dashed var(--corp-200);
    }
    .client-order-items p {
      font-size: 0.86rem;
      color: var(--corp-600);
    }
    .client-order-totals {
      background: var(--corp-50);
      border: 1px solid var(--corp-200);
      border-radius: var(--radius-sm);
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .tot-row {
      display: flex;
      justify-content: space-between;
      font-size: 0.8rem;
      color: var(--corp-600);
    }
    .tot-row.final {
      padding-top: 6px;
      border-top: 1px solid var(--corp-200);
      font-size: 0.9rem;
      color: var(--corp-900);
    }
    .client-order-footer {
      padding: 12px 20px;
      border-top: 1px solid var(--corp-100);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .client-buyer-note {
      font-size: 0.8rem;
      color: var(--corp-500);
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    @media (max-width: 768px) {
      .client-order-top {
        flex-wrap: wrap;
        padding: 12px 14px;
      }
      .client-order-id-group {
        flex-wrap: wrap;
        gap: 6px;
      }
      .client-order-body {
        grid-template-columns: 1fr;
        padding: 14px;
        gap: 14px;
      }
      .client-order-footer {
        flex-direction: column;
        align-items: stretch;
        gap: 8px;
        padding: 12px 14px;
      }
      .client-order-footer > div {
        display: flex !important;
        flex-direction: column;
        gap: 8px;
        width: 100%;
      }
      .client-order-footer .btn {
        width: 100%;
        justify-content: center;
        padding: 10px 12px;
      }
    }
  `]
})
export class PedidosComponent implements OnInit {
  pedidos: Pedido[] = [];
  loading = false;
  showModal = false;
  searchTerm = '';
  filterEstado = 'TODOS';
  sortOrder = 'date_desc';
  copiedCard: string | null = null;

  message = '';
  isError = false;
  webpayReceipt: WebpayCommitResponse | null = null;
  antifraudTesting = false;
  showAntifraudModal = false;
  webpayCardNumber = '4051 8856 0044 6623';

  newPedido: Pedido = {
    cliente: '',
    clienteEmail: '',
    estado: 'PENDIENTE',
    total: 0
  };

  constructor(
    private pedidosService: PedidosService,
    private enviosService: EnviosService,
    private webpayService: WebpayService,
    public authService: AuthService,
    private route: ActivatedRoute,
    private router: Router,
    private cdr: ChangeDetectorRef,
    private ngZone: NgZone
  ) {}

  ngOnInit(): void {
    const tokenWs = this.route.snapshot.queryParamMap.get('token_ws');
    const tbkToken = this.route.snapshot.queryParamMap.get('TBK_TOKEN');
    if (tokenWs) {
      this.confirmarRetornoWebpay(tokenWs);
    } else if (tbkToken) {
      this.message = 'Pago Webpay Plus anulado o cancelado por el usuario.';
      this.isError = true;
      this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    }

    const cached = this.pedidosService.cachedPedidos?.();
    if (cached && cached.length > 0) {
      this.pedidos = [...cached];
      this.loading = false;
      this.cdr.detectChanges();
    } else {
      this.loading = true;
    }
    this.loadPedidos();
  }

  confirmarRetornoWebpay(tokenWs: string): void {
    this.loading = true;
    this.webpayService.confirmarPago(tokenWs).subscribe({
      next: (receipt) => {
        this.ngZone.run(() => {
          this.webpayReceipt = receipt;
          this.message = receipt.approved
            ? `Pago Webpay Plus aprobado para Orden #${receipt.orderId} (Cód. Autorización ${receipt.authorizationCode}).`
            : `Transacción Webpay finalizada con estado ${receipt.status}.`;
          this.isError = !receipt.approved;
          this.loading = false;
          this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
          this.loadPedidos();
          this.cdr.detectChanges();
        });
      },
      error: (err) => {
        this.ngZone.run(() => {
          this.message = err?.error?.message || 'No se pudo confirmar la transacción Webpay Plus.';
          this.isError = true;
          this.loading = false;
          this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
          this.cdr.detectChanges();
        });
      }
    });
  }

  pagarConWebpay(ped: Pedido): void {
    if (!ped.id) return;
    const clientId = ped.clienteEmail || this.authService.currentUser()?.username || 'cliente@pedidos360.cl';
    const returnUrl = typeof window !== 'undefined' ? `${window.location.origin}/pedidos` : undefined;
    this.webpayService.iniciarPago({
      orderId: ped.id,
      clientId,
      amount: Number(ped.total) || 1000,
      returnUrl
    }).subscribe({
      next: (res) => {
        if (res.url && res.token) {
          this.webpayService.redirectToTransbank(res.url, res.token);
        }
      },
      error: (err) => {
        this.ngZone.run(() => {
          if (err?.status === 429) {
            this.message = err?.error?.message || 'Por seguridad, se bloqueó temporalmente este medio de pago por demasiados intentos recientes. Reintenta en unos minutos.';
          } else {
            this.message = err?.error?.message || 'No se pudo iniciar Webpay Plus para esta orden.';
          }
          this.isError = true;
          this.cdr.detectChanges();
        });
      }
    });
  }

  abrirSimuladorAntifraude(): void {
    this.showAntifraudModal = true;
  }

  probarAntifraudeBurst(): void {
    if (this.antifraudTesting) return;
    this.antifraudTesting = true;
    const clientId = this.authService.currentUser()?.username || 'demo-antifraud@pedidos360.cl';
    let attempt = 0;

    const sendNext = () => {
      attempt++;
      this.webpayService.validarAntifraude({
        clientId,
        orderId: 9000 + attempt,
        amount: 49990
      }).subscribe({
        next: () => {
          if (attempt < 4) {
            sendNext();
          } else {
            this.antifraudTesting = false;
          }
        },
        error: (err) => {
          this.ngZone.run(() => {
            this.antifraudTesting = false;
            if (err?.status === 429) {
              this.message = `Regla Antifraude activada en intento #${attempt} (HTTP 429): ${err?.error?.message || 'Bloqueado por 30 minutos.'}`;
              this.isError = true;
            } else {
              this.message = err?.error?.message || 'Error al probar regla antifraude.';
              this.isError = true;
            }
            this.cdr.detectChanges();
          });
        }
      });
    };

    sendNext();
  }

  get totalFacturado(): number {
    return this.pedidos.reduce((acc, p) => acc + (Number(p.total) || 0), 0);
  }

  get ordenesPendientes(): number {
    return this.pedidos.filter(p => p.estado === 'PENDIENTE' || p.estado === 'PENDIENTE_WEBPAY').length;
  }

  get ordenesPagadas(): number {
    return this.pedidos.filter(p => p.estado === 'PAGADO' || p.estado === 'CONFIRMADO' || p.estado === 'ENVIADO' || p.estado === 'ENTREGADO').length;
  }

  copiarTarjeta(cardNumber: string, label: string): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(cardNumber).catch(() => {});
    }
    this.copiedCard = label;
    setTimeout(() => {
      if (this.copiedCard === label) {
        this.copiedCard = null;
        this.cdr.detectChanges();
      }
    }, 1800);
  }

  get filteredPedidos(): Pedido[] {
    const filtered = this.pedidos.filter(p => {
      if (this.filterEstado !== 'TODOS' && p.estado !== this.filterEstado) {
        return false;
      }
      if (this.searchTerm.trim()) {
        const term = this.searchTerm.toLowerCase();
        const matchesClient = p.cliente.toLowerCase().includes(term);
        const matchesId = p.id?.toString().includes(term);
        const matchesStatus = p.estado.toLowerCase().includes(term);
        if (!matchesClient && !matchesId && !matchesStatus) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      switch (this.sortOrder) {
        case 'date_asc': {
          const da = a.fecha ? Date.parse(a.fecha) : (a.id || 0);
          const db = b.fecha ? Date.parse(b.fecha) : (b.id || 0);
          return da - db;
        }
        case 'total_desc':
          return (Number(b.total) || 0) - (Number(a.total) || 0);
        case 'total_asc':
          return (Number(a.total) || 0) - (Number(b.total) || 0);
        case 'status_asc':
          return (a.estado || '').localeCompare(b.estado || '', 'es', { sensitivity: 'base' });
        case 'status_desc':
          return (b.estado || '').localeCompare(a.estado || '', 'es', { sensitivity: 'base' });
        case 'client_asc':
          return (a.cliente || '').localeCompare(b.cliente || '', 'es', { sensitivity: 'base' });
        case 'client_desc':
          return (b.cliente || '').localeCompare(a.cliente || '', 'es', { sensitivity: 'base' });
        case 'date_desc':
        default: {
          const da = a.fecha ? Date.parse(a.fecha) : (a.id || 0);
          const db = b.fecha ? Date.parse(b.fecha) : (b.id || 0);
          return db - da;
        }
      }
    });
  }

  calcNeto(total: number): number {
    return Math.round((Number(total) || 0) / 1.19);
  }

  calcIva(total: number): number {
    const t = Number(total) || 0;
    return t - this.calcNeto(t);
  }

  getStatusBadgeClass(status: string): string {
    switch (status) {
      case 'PAGADO':
      case 'ENTREGADO':
        return 'success';
      case 'PENDIENTE':
      case 'PENDIENTE_WEBPAY':
        return 'warning';
      case 'PAGO_RECHAZADO':
        return 'danger';
      case 'CONFIRMADO':
      case 'ENVIADO':
        return 'info';
      default:
        return 'neutral';
    }
  }

  loadPedidos(): void {
    if (this.pedidos.length === 0) {
      this.loading = true;
    }
    this.pedidosService.getPedidos().subscribe({
      next: (data) => {
        this.ngZone.run(() => {
          this.pedidos = data;
          this.loading = false;
          this.cdr.detectChanges();
        });
      },
      error: (err) => {
        console.error('Error al cargar pedidos:', err);
        this.ngZone.run(() => {
          this.message = 'No se pudo cargar el listado de órdenes en este momento.';
          this.isError = true;
          this.loading = false;
          this.cdr.detectChanges();
        });
      }
    });
  }

  irATracking(orderId: number): void {
    this.enviosService.obtenerPorOrden(orderId).subscribe((envio) => {
      if (envio && envio.numeroGuia) {
        this.router.navigate(['/tracking'], { queryParams: { guia: envio.numeroGuia } });
      } else {
        this.router.navigate(['/tracking'], { queryParams: { orden: orderId } });
      }
    });
  }

  openModal(): void {
    this.showModal = true;
  }

  closeModal(): void {
    this.showModal = false;
  }

  onSubmit(): void {
    if (!this.newPedido.cliente || this.newPedido.total <= 0) return;
    this.loading = true;
    this.pedidosService.createPedido(this.newPedido).subscribe({
      next: (created) => {
        this.ngZone.run(() => {
          this.message = `Orden #${created.id} registrada correctamente.`;
          this.isError = false;
          this.newPedido = { cliente: '', clienteEmail: '', estado: 'PENDIENTE', total: 0 };
          this.closeModal();
          this.cdr.detectChanges();
        });
        this.loadPedidos();
      },
      error: (err) => {
        console.error('Error al crear pedido:', err);
        this.ngZone.run(() => {
          this.message = 'No se pudo registrar la orden.';
          this.isError = true;
          this.loading = false;
          this.cdr.detectChanges();
        });
      }
    });
  }

  deletePedido(id: number): void {
    if (!confirm(`¿Confirmas eliminar la orden #${id}?`)) return;
    this.pedidosService.deletePedido(id).subscribe({
      next: () => {
        this.ngZone.run(() => {
          this.message = `Orden #${id} eliminada.`;
          this.isError = false;
          this.cdr.detectChanges();
        });
        this.loadPedidos();
      },
      error: (err) => {
        console.error('Error al eliminar pedido:', err);
        this.ngZone.run(() => {
          this.message = 'No tienes permisos para eliminar esta orden o ocurrió un error.';
          this.isError = true;
          this.cdr.detectChanges();
        });
      }
    });
  }
}
