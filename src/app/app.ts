import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterOutlet, RouterLink, RouterLinkActive, Router } from '@angular/router';
import { AuthService } from './services/auth.service';
import { CartService } from './services/cart.service';
import { PedidosService } from './services/pedidos.service';
import { EnviosService } from './services/envios.service';
import { WebpayService } from './services/webpay.service';
import { Pedido } from './models/pedido.model';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  checkoutLoading = signal<boolean>(false);
  checkoutSuccessModal = signal<boolean>(false);
  checkoutError = signal<string | null>(null);
  paymentMethod = signal<'WEBPAY' | 'ORDEN_DIRECTA'>('ORDEN_DIRECTA');
  cardNumberInput = signal<string>('4051 8856 0044 6623');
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
    private enviosService: EnviosService,
    private webpayService: WebpayService,
    private router: Router
  ) {}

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
    const total = this.cartService.totalAmount();
    const netAmount = this.cartService.netAmount();
    const ivaAmount = this.cartService.ivaAmount();

    const isWebpay = this.paymentMethod() === 'WEBPAY';
    const nuevoPedido: Pedido = {
      cliente: clienteNombre,
      clienteEmail: clienteEmail,
      estado: isWebpay ? 'PENDIENTE_WEBPAY' : 'PENDIENTE',
      total: total,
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
        if (this.paymentMethod() === 'WEBPAY') {
          const returnUrl = typeof window !== 'undefined' ? `${window.location.origin}/pedidos` : undefined;
          this.webpayService.iniciarPago({
            orderId,
            clientId: clienteEmail,
            amount: total,
            cardNumber: this.cardNumberInput().trim() || undefined,
            returnUrl
          }).subscribe({
            next: (wp) => {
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
                const blockedMsg = wpErr?.error?.message || 'Pago bloqueado preventivamente por regla antifraude (>3 intentos en 10s).';
                this.checkoutError.set(`Antifraude (HTTP 429): ${blockedMsg}`);
              } else {
                this.checkoutError.set(
                  wpErr?.error?.message || `Orden #${orderId} creada, pero falló el inicio de Webpay Plus. Puedes pagarla desde Mis Compras.`
                );
              }
            }
          });
          return;
        }

        this.enviosService.obtenerPorOrden(orderId).subscribe((envio) => {
          const trackingNumber = envio?.numeroGuia || null;

          this.lastOrderResult.set({
            orderId,
            total,
            netAmount,
            ivaAmount,
            trackingNumber,
            email: clienteEmail
          });

          this.cartService.sincronizarPostOrden();
          this.cartService.closeDrawer();
          this.checkoutLoading.set(false);
          this.checkoutSuccessModal.set(true);
        });
      },
      error: (err) => {
        console.error('Error al procesar el checkout:', err);
        this.checkoutLoading.set(false);
        this.checkoutError.set('No se pudo registrar tu compra en este momento. Intenta nuevamente en unos segundos.');
      }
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
