import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { HttpClient } from '@angular/common/http';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AuthService } from './services/auth.service';
import { AnalyticsService } from './services/analytics.service';
import { WebpayService } from './services/webpay.service';
import { CuponesService } from './services/cupones.service';
import { CartService } from './services/cart.service';
import { ProductosService } from './services/productos.service';
import { App } from './app';
import { AntifraudBurstModalComponent } from './components/antifraud-burst-modal.component';
import { authInterceptor } from './interceptors/auth.interceptor';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    }
  };
}

describe('Evaluación 3 Frontend Flows (Auth Logout, Analytics, Webpay, Interceptor)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    vi.stubGlobal('sessionStorage', createMemoryStorage());
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting()
      ]
    });
  });

  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.unstubAllGlobals();
  });

  it('AuthService.clearSession purges MSAL cache keys while preserving p360_cognito_config', () => {
    localStorage.setItem('p360_user', JSON.stringify({ name: 'Admin', username: 'admin@duocuc.cl', roles: ['Administrador'], scopes: [] }));
    localStorage.setItem('p360_token', 'jwt-token-123');
    localStorage.setItem('msal.account.keys', '["acc-1"]');
    localStorage.setItem('msal.4c9cb95d.idtoken', 'stale-id-token');
    sessionStorage.setItem('msal.interaction.status', 'interaction_in_progress');
    localStorage.setItem('p360_cognito_config', JSON.stringify({ clientId: 'pool-client-1' }));

    const auth = TestBed.inject(AuthService);
    auth.clearSession();

    expect(localStorage.getItem('p360_user')).toBeNull();
    expect(localStorage.getItem('p360_token')).toBeNull();
    expect(localStorage.getItem('msal.account.keys')).toBeNull();
    expect(localStorage.getItem('msal.4c9cb95d.idtoken')).toBeNull();
    expect(sessionStorage.getItem('msal.interaction.status')).toBeNull();
    expect(localStorage.getItem('p360_cognito_config')).toContain('pool-client-1');
  });

  it('AnalyticsService queries recommendations, metrics, and KafkaAdminController endpoints', () => {
    const analytics = TestBed.inject(AnalyticsService);
    const httpMock = TestBed.inject(HttpTestingController);

    let recsResult: unknown[] = [];
    analytics.getRecomendaciones('cliente@duoc.cl').subscribe(res => (recsResult = res));
    const recReq = httpMock.expectOne(r => r.url.includes('/api/v1/analytics/recomendaciones'));
    expect(recReq.request.method).toBe('GET');
    expect(recReq.request.urlWithParams).toContain('userId=cliente%40duoc.cl');
    recReq.flush([{ itemId: 'PROD-001', itemName: 'Laptop Pro 16', category: 'Computadores', score: 9, interactions: 3 }]);
    expect(recsResult.length).toBe(1);

    let topicsCount = 0;
    analytics.listTopics().subscribe(res => (topicsCount = res.length));
    const topicReq = httpMock.expectOne(r => r.url.includes('/api/v1/kafka/admin/topics'));
    expect(topicReq.request.method).toBe('GET');
    topicReq.flush([{ name: 'interacciones-user', partitions: 3, replicationFactor: 1 }]);
    expect(topicsCount).toBe(1);
  });

  it('WebpayService initiates and commits Webpay Plus transactions', () => {
    const webpay = TestBed.inject(WebpayService);
    const httpMock = TestBed.inject(HttpTestingController);

    let initToken = '';
    webpay.iniciarPago({ orderId: 10, clientId: 'c@duoc.cl', amount: 49990, cardNumber: '4051 8856 0044 6623' })
      .subscribe(res => (initToken = res.token));
    const initReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/pagos/webpay/iniciar'));
    expect(initReq.request.method).toBe('POST');
    initReq.flush({ status: 'INITIATED', url: 'https://webpay3gint.transbank.cl/init', token: 'tok64', buyOrder: 'P360-10', sessionId: 's', orderId: 10, amount: 49990, cardMasked: '4051 **** **** 6623', attemptsInWindow: 1 });
    expect(initToken).toBe('tok64');

    let approved = false;
    webpay.confirmarPago('tok64').subscribe(res => (approved = res.approved));
    const commitReq = httpMock.expectOne(r => r.url.includes('/api/v1/pagos/webpay/commit?token_ws=tok64'));
    expect(commitReq.request.method).toBe('POST');
    commitReq.flush({ approved: true, status: 'AUTHORIZED', responseCode: 0, buyOrder: 'P360-10', amount: 49990, authorizationCode: 'AUTH1', cardNumber: '6623', paymentTypeCode: 'VN', orderId: 10, pagoId: 1, pagoEstado: 'APROBADO' });
    expect(approved).toBe(true);
  });

  it('authInterceptor propagates Authorization and X-User-Id to productos, pedidos, pagos, and analytics', () => {
    localStorage.setItem('p360_user', JSON.stringify({ name: 'Ana', username: 'ana@duoc.cl', roles: ['Usuario'], scopes: [] }));
    localStorage.setItem('p360_token', 'jwt-ana');

    const http = TestBed.inject(HttpClient);
    const httpMock = TestBed.inject(HttpTestingController);

    http.post('/api/v1/productos/1/vista', {}).subscribe();
    const req = httpMock.expectOne('/api/v1/productos/1/vista');
    expect(req.request.headers.get('Authorization')).toBe('Bearer jwt-ana');
    expect(req.request.headers.get('X-User-Id')).toBe('ana@duoc.cl');
    req.flush({ status: 'VIEW_PUBLISHED' });
  });

  it('App checkout with WEBPAY sets estado=PENDIENTE_WEBPAY so RabbitMQ does not auto-pay before Transbank', () => {
    const auth = TestBed.inject(AuthService) as any;
    auth.userSignal.set({ name: 'Comprador', username: 'buyer@duoc.cl', roles: ['Usuario'], scopes: [] });
    const httpMock = TestBed.inject(HttpTestingController);
    const cart = TestBed.inject(CartService);
    const initialCartReqs = httpMock.match(r => r.url.endsWith('/api/v1/carrito') && r.method === 'GET');
    initialCartReqs.forEach(r => r.flush({ items: [], totalItems: 0, totalAmount: 0 }));

    cart.cart.set({
      items: [{ id: 1, productCode: 'PROD-001', productName: 'Laptop', unitPrice: 100000, quantity: 1, subtotal: 100000 }],
      totalItems: 1,
      totalAmount: 100000
    });

    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    vi.spyOn(TestBed.inject(WebpayService), 'redirectToTransbank').mockImplementation(() => {});

    app.realizarCheckout();

    const orderReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/pedidos') && r.method === 'POST');
    expect(orderReq.request.body.estado).toBe('PENDIENTE_WEBPAY');
    orderReq.flush({ id: 777, cliente: 'Comprador', clienteEmail: 'buyer@duoc.cl', estado: 'PENDIENTE_WEBPAY', total: 100000 });

    const wpReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/pagos/webpay/iniciar') && r.method === 'POST');
    expect(wpReq.request.body.orderId).toBe(777);
    wpReq.flush({ status: 'INITIATED', url: 'https://webpay3gint.transbank.cl/init', token: 'tok', buyOrder: 'P360-777', sessionId: 's', orderId: 777, amount: 100000, cardMasked: '4051 **** **** 6623', attemptsInWindow: 1 });
  });

  it('CuponesService and authInterceptor validate/suggest coupons and propagate discounted checkout totals', () => {
    localStorage.setItem('p360_user', JSON.stringify({ name: 'Ana', username: 'ana@duoc.cl', roles: ['Usuario'], scopes: [] }));
    localStorage.setItem('p360_token', 'jwt-ana');

    const auth = TestBed.inject(AuthService) as any;
    auth.userSignal.set({ name: 'Ana', username: 'ana@duoc.cl', roles: ['Usuario'], scopes: [] });

    const httpMock = TestBed.inject(HttpTestingController);
    const cart = TestBed.inject(CartService);
    httpMock.match(r => r.url.endsWith('/api/v1/carrito') && r.method === 'GET').forEach(r =>
      r.flush({ items: [], totalItems: 0, totalAmount: 0 })
    );
    cart.cart.set({
      items: [{ id: 1, productCode: 'PROD-001', productName: 'Laptop', unitPrice: 100000, quantity: 1, subtotal: 100000 }],
      totalItems: 1,
      totalAmount: 100000
    });

    const cupones = TestBed.inject(CuponesService);
    let version = '';
    cupones.getVersion().subscribe(v => (version = v.semanticVersion));
    const vReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/cupones/version'));
    expect(vReq.request.headers.get('X-User-Id')).toBe('ana@duoc.cl');
    vReq.flush({ service: 'cupones-service', apiVersion: 'v1', semanticVersion: '1.0.0', basePath: '/api/v1/cupones' });
    expect(version).toBe('1.0.0');

    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    vi.spyOn(TestBed.inject(WebpayService), 'redirectToTransbank').mockImplementation(() => {});

    app.aplicarCupon('duoc10');
    const valReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/cupones/validar') && r.method === 'POST');
    expect(valReq.request.body.codigo).toBe('DUOC10');
    expect(valReq.request.headers.get('Authorization')).toBe('Bearer jwt-ana');
    valReq.flush({
      valido: true,
      bloqueadoFraude: false,
      codigo: 'DUOC10',
      tipoDescuento: 'PORCENTAJE',
      descuentoAplicado: 10000,
      montoOriginal: 100000,
      montoFinal: 90000,
      mensaje: 'Cupón DUOC10 aplicado',
      apiVersion: 'v1'
    });

    expect(app.finalTotalAmount()).toBe(90000);
    app.realizarCheckout();

    const orderReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/pedidos') && r.method === 'POST');
    expect(orderReq.request.body.total).toBe(90000);
    expect(orderReq.request.body.codigoCupon).toBe('DUOC10');
    expect(orderReq.request.body.descuento).toBe(10000);
    orderReq.flush({ id: 888, cliente: 'Ana', clienteEmail: 'ana@duoc.cl', estado: 'PENDIENTE_WEBPAY', total: 90000 });

    const wpReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/pagos/webpay/iniciar') && r.method === 'POST');
    expect(wpReq.request.body.amount).toBe(90000);
    wpReq.flush({ status: 'INITIATED', url: 'https://webpay3gint.transbank.cl/init', token: 'tok2', buyOrder: 'P360-888', sessionId: 's', orderId: 888, amount: 90000, cardMasked: '4051 **** **** 6623', attemptsInWindow: 1 });
  });

  it('AuthService.getStoredUser never promotes AWS_COGNITO customers whose email matches admin names (e.g. he.aguila@duocuc.cl)', () => {
    localStorage.setItem('p360_user', JSON.stringify({
      name: 'Hector Aguila',
      username: 'he.aguila@duocuc.cl',
      roles: ['Usuario'],
      scopes: ['openid', 'profile', 'email'],
      provider: 'AWS_COGNITO'
    }));

    const auth = TestBed.inject(AuthService);

    expect(auth.isAdmin()).toBe(false);
    expect(auth.currentUser()?.provider).toBe('AWS_COGNITO');
    expect(auth.currentUser()?.roles).toEqual(['Usuario']);
  });

  it('AuthService.getStoredUser self-heals a corrupted Cognito session with stale Admin roles back to Usuario', () => {
    const header = btoa(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = btoa(JSON.stringify({
      iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_z0H86sg4w',
      email: 'he.aguila@duocuc.cl'
    }));
    localStorage.setItem('p360_token', `${header}.${payload}.sig`);
    localStorage.setItem('p360_user', JSON.stringify({
      name: 'Hector Aguila',
      username: 'he.aguila@duocuc.cl',
      roles: ['Administrador', 'ADMIN'],
      scopes: ['openid'],
      provider: 'AWS_COGNITO'
    }));

    const auth = TestBed.inject(AuthService);

    expect(auth.isAdmin()).toBe(false);
    expect(auth.currentUser()?.roles).toEqual(['Usuario']);
    const persisted = JSON.parse(localStorage.getItem('p360_user')!);
    expect(persisted.roles).toEqual(['Usuario']);
  });

  it('ProductosService.adjustStock and updateProducto send Admin PUT calls and sync cachedProductos', () => {
    localStorage.setItem('p360_user', JSON.stringify({ name: 'Admin', username: 'admin@duocuc.cl', roles: ['Administrador'], scopes: [] }));
    localStorage.setItem('p360_token', 'jwt-admin');

    const productosSvc = TestBed.inject(ProductosService);
    const httpMock = TestBed.inject(HttpTestingController);

    productosSvc.getProductos().subscribe();
    const listReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/productos') && r.method === 'GET');
    listReq.flush([{ id: 1, codigo: 'PROD-001', nombre: 'Mouse', descripcion: 'Pro', precio: 19990, stock: 0 }]);

    let latestStock = -1;
    productosSvc.adjustStock(1, { delta: 5 }).subscribe(p => (latestStock = p.stock));
    const stockReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/productos/1/stock') && r.method === 'PUT');
    expect(stockReq.request.body).toEqual({ delta: 5 });
    expect(stockReq.request.headers.get('Authorization')).toBe('Bearer jwt-admin');
    stockReq.flush({ id: 1, codigo: 'PROD-001', nombre: 'Mouse', descripcion: 'Pro', precio: 19990, stock: 5 });
    expect(latestStock).toBe(5);
    expect(productosSvc.cachedProductos()[0].stock).toBe(5);

    let updatedName = '';
    productosSvc.updateProducto(1, { codigo: 'PROD-001', nombre: 'Mouse v2', descripcion: 'Pro', precio: 24990, stock: 10 })
      .subscribe(p => (updatedName = p.nombre));
    const updReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/productos/1') && r.method === 'PUT');
    expect(updReq.request.headers.get('Authorization')).toBe('Bearer jwt-admin');
    updReq.flush({ id: 1, codigo: 'PROD-001', nombre: 'Mouse v2', descripcion: 'Pro', precio: 24990, stock: 10 });
    expect(updatedName).toBe('Mouse v2');
    expect(productosSvc.cachedProductos()[0].stock).toBe(10);
  });

  it('AntifraudBurstModalComponent executes 4 real attempts and displays Kafka/DynamoDB alert on HTTP 429', () => {
    vi.useFakeTimers();
    try {
      const httpMock = TestBed.inject(HttpTestingController);
      const fixture = TestBed.createComponent(AntifraudBurstModalComponent);
      const comp = fixture.componentInstance;
      comp.open = true;
      comp.targetClientId = 'burst-ui@duocuc.cl';
      comp.ngOnChanges({
        open: { currentValue: true, previousValue: false, firstChange: true, isFirstChange: () => true }
      });

      for (let attempt = 1; attempt <= 3; attempt++) {
        const req = httpMock.expectOne(r => r.url.endsWith('/api/v1/pagos/antifraude/validar') && r.method === 'POST');
        expect(req.request.body.clientId).toBe('burst-ui@duocuc.cl');
        req.flush({
          blocked: false,
          status: 'ALLOWED',
          entityKey: 'CLIENT-burst-ui@duocuc.cl',
          attemptsInWindow: attempt
        });
        vi.advanceTimersByTime(400);
      }

      const req4 = httpMock.expectOne(r => r.url.endsWith('/api/v1/pagos/antifraude/validar') && r.method === 'POST');
      req4.flush(
        {
          blocked: true,
          entityKey: 'CLIENT-burst-ui@duocuc.cl',
          attemptCount: 4,
          blockedUntil: '2026-11-29T02:00:00',
          message: 'Bloqueado preventivamente por superar 3 intentos en 60s.'
        },
        { status: 429, statusText: 'Too Many Requests' }
      );
      vi.advanceTimersByTime(400);
      fixture.detectChanges();

      expect(comp.windows.map(w => w.status)).toEqual(['allowed', 'allowed', 'allowed', 'blocked']);
      expect(comp.blockedAlert?.entityKey).toBe('CLIENT-burst-ui@duocuc.cl');
      expect(comp.blockedAlert?.attemptCount).toBe(4);
      const html = fixture.nativeElement.textContent as string;
      expect(html).toContain('USUARIO BLOQUEADO (HTTP 429)');
      expect(html).toContain('Verificar en Kafka-UI (:8090)');
      expect(html).toContain('Desbloquear Usuario');
    } finally {
      vi.useRealTimers();
    }
  });
});
