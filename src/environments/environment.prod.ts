const resolveHostBase = (port: number, path: string): string => {
  if (typeof window !== 'undefined') {
    // Behind AWS API Gateway HTTPS, use same-origin paths routed directly by API Gateway to :8081-:8088
    if (window.location.protocol === 'https:') {
      return path;
    }
    return `${window.location.protocol}//${window.location.hostname}:${port}${path}`;
  }
  return path;
};

const resolveWsBase = (port: number, path: string): string => {
  if (typeof window !== 'undefined') {
    if (window.location.protocol === 'https:') {
      return `wss://${window.location.host}${path}`;
    }
    return `ws://${window.location.hostname}:${port}${path}`;
  }
  return path;
};

export const environment = {
  production: true,
  apiBaseUrl: typeof window !== 'undefined' ? window.location.origin : '',
  productosApiUrl: resolveHostBase(8082, '/api/v1/productos'),
  pedidosApiUrl: resolveHostBase(8081, '/api/v1/pedidos'),
  carritoApiUrl: resolveHostBase(8083, '/api/v1/carrito'),
  enviosApiUrl: resolveHostBase(8085, '/api/v1/envios'),
  pagosApiUrl: resolveHostBase(8086, '/api/v1/pagos'),
  analyticsApiUrl: resolveHostBase(8087, '/api/v1/analytics'),
  kafkaAdminApiUrl: resolveHostBase(8087, '/api/v1/kafka/admin'),
  cuponesApiUrl: resolveHostBase(8088, '/api/v1/cupones'),
  analyticsWsUrl: resolveWsBase(8087, '/ws/analytics'),

  // Microsoft Entra ID / MSAL Configuration
  msal: {
    clientId: '4c9cb95d-2a2e-4f3c-88eb-1fbe551829b5',
    tenantId: 'e5372bf0-c5e3-4286-887c-79069f209c1f',
    redirectUri: typeof window !== 'undefined' ? window.location.origin : 'http://localhost',
    apiScope: 'api://4c9cb95d-2a2e-4f3c-88eb-1fbe551829b5/pedidos360.access',
  },

  // AWS Cognito Configuration (Customer Identity Provider)
  cognito: {
    domain: '',
    clientId: '',
    userPoolId: '',
    region: 'us-east-1',
    redirectUri: typeof window !== 'undefined' ? window.location.origin : 'http://localhost',
    scopes: 'openid profile email'
  }
};
