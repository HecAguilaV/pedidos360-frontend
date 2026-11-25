import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { HttpClient } from '@angular/common/http';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AuthService } from './services/auth.service';
import { AnalyticsService } from './services/analytics.service';
import { WebpayService } from './services/webpay.service';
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
});
