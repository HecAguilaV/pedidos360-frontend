import { Component, OnDestroy, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterOutlet, RouterLink, RouterLinkActive, Router } from '@angular/router';
import { AuthService } from './services/auth.service';
import { CartService } from './services/cart.service';
import { PedidosService } from './services/pedidos.service';
import { WebpayService } from './services/webpay.service';
import { CuponesService, CuponSugeridoResponse, ValidarCuponResponse } from './services/cupones.service';
import { Pedido } from './models/pedido.model';
import { AntifraudBurstModalComponent } from './components/antifraud-burst-modal.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive, AntifraudBurstModalComponent],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App implements OnInit, OnDestroy {
  private tableSortClickListener: ((evt: MouseEvent) => void) | null = null;
  checkoutLoading = signal<boolean>(false);
  checkoutSuccessModal = signal<boolean>(false);
  checkoutError = signal<string | null>(null);
  showCartAntifraudModal = signal<boolean>(false);
  copiedCardLabel = signal<string | null>(null);
  couponCodeInput = signal<string>('');
  couponLoading = signal<boolean>(false);
  couponError = signal<string | null>(null);
  appliedCoupon = signal<ValidarCuponResponse | null>(null);
  suggestedCoupon = signal<CuponSugeridoResponse | null>(null);
  lastOrderResult = signal<{
    orderId: number;
    total: number;
    netAmount: number;
    ivaAmount: number;
    trackingNumber: string | null;
    email: string;
  } | null>(null);

  constructor(
    public authService: AuthService,
    public cartService: CartService,
    private pedidosService: PedidosService,
    public webpayService: WebpayService,
    private cuponesService: CuponesService,
    private router: Router
  ) {}

  appliedDiscount(): number {
    const c = this.appliedCoupon();
    if (!c || !c.valido) return 0;
    return c.montoOriginal === this.cartService.totalAmount() ? Math.round(c.descuentoAplicado) : 0;
  }

  finalTotalAmount(): number {
    const raw = this.cartService.totalAmount();
    return Math.max(0, raw - this.appliedDiscount());
  }

  finalNetAmount(): number {
    return Math.round(this.finalTotalAmount() / 1.19);
  }

  finalIvaAmount(): number {
    return this.finalTotalAmount() - this.finalNetAmount();
  }

  aplicarCupon(codigoOverride?: string): void {
    const code = (codigoOverride ?? this.couponCodeInput()).trim().toUpperCase();
    if (!code) {
      this.couponError.set('Ingresa un código de cupón (ej: DUOC10).');
      return;
    }
    if (!this.authService.isAuthenticated()) {
      this.couponError.set('Inicia sesión para validar y aplicar cupones.');
      return;
    }
    this.couponCodeInput.set(code);
    this.couponLoading.set(true);
    this.couponError.set(null);

    const clientId = this.authService.currentUser()?.username;
    this.cuponesService.validar(code, this.cartService.totalAmount(), clientId).subscribe({
      next: (res) => {
        this.couponLoading.set(false);
        if (res.valido) {
          this.appliedCoupon.set(res);
          this.couponError.set(null);
        } else {
          this.appliedCoupon.set(null);
          this.couponError.set(res.mensaje || 'Cupón no válido para esta compra.');
        }
      },
      error: (err) => {
        this.couponLoading.set(false);
        this.appliedCoupon.set(null);
        if (err?.status === 429) {
          this.couponError.set(err?.error?.mensaje || 'Uso de cupones bloqueado por alerta antifraude (HTTP 429).');
        } else {
          this.couponError.set(err?.error?.mensaje || 'No se pudo validar el cupón en este momento.');
        }
      }
    });
  }

  quitarCupon(): void {
    this.appliedCoupon.set(null);
    this.couponError.set(null);
    this.couponCodeInput.set('');
  }

  consultarCuponSugerido(): void {
    const clientId = this.authService.currentUser()?.username;
    this.cuponesService.obtenerSugerido(clientId).subscribe({
      next: (res) => this.suggestedCoupon.set(res),
      error: () => {}
    });
  }

  realizarCheckout(): void {
    const items = this.cartService.items();
    if (items.length === 0) return;

    if (!this.authService.isAuthenticated()) {
      this.cartService.closeDrawer();
      this.router.navigate(['/login'], { queryParams: { returnUrl: 'checkout' } });
      return;
    }

    this.checkoutLoading.set(true);
    this.checkoutError.set(null);

    const currentUser = this.authService.currentUser();
    const clienteNombre = currentUser ? currentUser.name : 'Cliente Pedidos360';
    const clienteEmail = (currentUser && currentUser.username) ? currentUser.username : 'cliente@pedidos360.cl';
    const discount = this.appliedDiscount();
    const total = this.finalTotalAmount();
    const netAmount = this.finalNetAmount();
    const ivaAmount = this.finalIvaAmount();

    const nuevoPedido: Pedido = {
      cliente: clienteNombre,
      clienteEmail: clienteEmail,
      estado: 'PENDIENTE_WEBPAY',
      total: total,
      codigoCupon: discount > 0 ? this.appliedCoupon()?.codigo : undefined,
      descuento: discount > 0 ? discount : undefined,
      items: items.map(item => ({
        productCode: item.productCode,
        productName: item.productName,
        quantity: item.quantity,
        unitPrice: item.unitPrice
      }))
    };

    this.pedidosService.createPedido(nuevoPedido).subscribe({
      next: (pedidoCreado) => {
        const orderId = pedidoCreado.id!;
        const returnUrl = typeof window !== 'undefined' ? `${window.location.origin}/pedidos` : undefined;
        this.webpayService.iniciarPago({
          orderId,
          clientId: clienteEmail,
          amount: total,
          returnUrl
        }).subscribe({
          next: (wp) => {
            this.quitarCupon();
            this.cartService.sincronizarPostOrden();
            this.cartService.closeDrawer();
            this.checkoutLoading.set(false);
            if (wp.url && wp.token) {
              this.webpayService.redirectToTransbank(wp.url, wp.token);
            }
          },
          error: (wpErr) => {
            this.checkoutLoading.set(false);
            if (wpErr?.status === 429) {
              const blockedMsg = wpErr?.error?.message || 'Pago bloqueado preventivamente por regla antifraude (>3 intentos en 60s).';
              this.checkoutError.set(`Antifraude (HTTP 429): ${blockedMsg}`);
              this.webpayService.setFraudBlock({
                entityKey: String(wpErr?.error?.entityKey || `CLIENT-${clienteEmail}`),
                reason: 'Superó el límite de 3 intentos de pago en 60 segundos',
                message: blockedMsg,
                blockedUntil: String(wpErr?.error?.blockedUntil || '')
              });
            } else {
              this.checkoutError.set(
                wpErr?.error?.message || `Orden #${orderId} creada, pero falló el inicio de Webpay Plus. Puedes pagarla desde Mis Compras.`
              );
            }
          }
        });
      },
      error: (err) => {
        console.error('Error al procesar el checkout:', err);
        this.checkoutLoading.set(false);
        this.checkoutError.set('No se pudo registrar tu compra en este momento. Intenta nuevamente en unos segundos.');
      }
    });
  }

  abrirSimuladorAntifraudeCarrito(): void {
    this.cartService.closeDrawer();
    this.showCartAntifraudModal.set(true);
  }

  copiarTarjetaWebpay(cardNumber: string, label: string): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(cardNumber).catch(() => {});
    }
    this.copiedCardLabel.set(label);
    setTimeout(() => {
      if (this.copiedCardLabel() === label) {
        this.copiedCardLabel.set(null);
      }
    }, 1800);
  }

  ngOnInit(): void {
    if (typeof document !== 'undefined') {
      this.tableSortClickListener = (evt: MouseEvent) => this.handleCrmTableSortClick(evt);
      document.addEventListener('click', this.tableSortClickListener);
    }
  }

  ngOnDestroy(): void {
    if (typeof document !== 'undefined' && this.tableSortClickListener) {
      document.removeEventListener('click', this.tableSortClickListener);
      this.tableSortClickListener = null;
    }
  }

  private handleCrmTableSortClick(evt: MouseEvent): void {
    const target = evt.target as HTMLElement | null;
    const th = target?.closest('table.crm-table thead th') as HTMLTableCellElement | null;
    if (!th) return;

    const headerLabel = (th.textContent || '').trim().toLowerCase();
    if (!headerLabel || headerLabel === 'acciones' || headerLabel === 'acción') return;

    const table = th.closest('table.crm-table');
    const tbody = table?.querySelector('tbody');
    if (!table || !tbody) return;

    const headers = Array.from(th.parentElement?.children || []);
    const colIndex = headers.indexOf(th);
    if (colIndex < 0) return;

    const currentDir = th.getAttribute('data-sort-dir');
    const nextDir: 'asc' | 'desc' = currentDir === 'asc' ? 'desc' : 'asc';

    headers.forEach((h) => h.removeAttribute('data-sort-dir'));
    th.setAttribute('data-sort-dir', nextDir);

    const rows = Array.from(tbody.querySelectorAll('tr'));
    rows.sort((rowA, rowB) => {
      const aText = (rowA.children[colIndex]?.textContent || '').trim();
      const bText = (rowB.children[colIndex]?.textContent || '').trim();
      const cmp = this.compareTableValues(aText, bText);
      return nextDir === 'asc' ? cmp : -cmp;
    });
    rows.forEach((row) => tbody.appendChild(row));
  }

  private compareTableValues(a: string, b: string): number {
    const dateA = this.parseSortableDate(a);
    const dateB = this.parseSortableDate(b);
    if (dateA !== null && dateB !== null) {
      return dateA - dateB;
    }

    const numA = this.parseSortableNumber(a);
    const numB = this.parseSortableNumber(b);
    if (numA !== null && numB !== null) {
      return numA - numB;
    }

    return a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });
  }

  private parseSortableDate(raw: string): number | null {
    // dd/MM/yyyy HH:mm or dd/MM/yyyy · HH:mm
    const cl = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[\s·T]+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (cl) {
      const [, dd, mm, yyyy, hh = '00', mi = '00', ss = '00'] = cl;
      return new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(mi), Number(ss)).getTime();
    }
    // ISO 8601
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
      const ts = Date.parse(raw);
      return Number.isNaN(ts) ? null : ts;
    }
    return null;
  }

  private parseSortableNumber(raw: string): number | null {
    // Handles CLP ($1.299.990), #12, P2, 42, -5, 10.5, 15%
    const cleaned = raw.replace(/\s+/g, '').replace(/^(CLP|\$|#|P)/i, '').replace(/%$/, '');
    if (!cleaned || !/^-?[\d.,]+$/.test(cleaned)) return null;
    // If Chilean thousands separator like 1.299.990
    const normalized = /^\d{1,3}(\.\d{3})+$/.test(cleaned)
      ? cleaned.replace(/\./g, '')
      : cleaned.replace(/,/g, '.');
    const n = Number(normalized);
    return Number.isNaN(n) ? null : n;
  }

  abrirKafkaUiGlobal(): void {
    if (typeof window === 'undefined') return;
    const host = window.location.hostname.includes('execute-api') || window.location.hostname === 'localhost'
      ? '44.221.161.188'
      : window.location.hostname;
    window.open(`http://${host}:8090/ui/clusters/pedidos360-ha-cluster/all-topics/fraud-alerts/messages`, '_blank', 'noopener');
  }

  desbloquearUsuarioGlobal(entityKey: string): void {
    this.webpayService.desbloquearEntidad(entityKey).subscribe({
      error: () => {}
    });
  }

  cerrarModalExito(): void {
    this.checkoutSuccessModal.set(false);
  }

  irATracking(guia: string | null): void {
    this.checkoutSuccessModal.set(false);
    this.router.navigate(['/tracking'], {
      queryParams: guia ? { guia } : {}
    });
  }
}
