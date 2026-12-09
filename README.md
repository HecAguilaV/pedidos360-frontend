# Pedidos360 — Frontend (Angular 22 SPA & AWS Serverless WebSocket — v3.5.3)

> **Hub de Arquitectura e IaC:** [HecAguilaV/Pedidos360](https://github.com/HecAguilaV/Pedidos360) · **Repositorio Backend:** [HecAguilaV/pedidos360-backend](https://github.com/HecAguilaV/pedidos360-backend)

Aplicación web **Single Page Application (SPA)** para la plataforma de comercio electrónico y logística **Pedidos360**, desarrollada **individualmente** por **Héctor Águila** ([`@HecAguilaV`](https://github.com/HecAguilaV)) como proyecto semestral (*Desarrollo Cloud Native I* — Duoc UC).

Fue **construida y probada en vivo sobre AWS Academy** (entorno académico/sandbox de sesiones temporales, no servicio de producción permanente) con **3 AWS API Gateways separados** (Frontend HTTP SPA, Backend HTTP con 84 rutas explícitas sin `{proxy+}` + Lambda Dual Authorizer, y WebSocket API `wss://` alimentado por **DynamoDB Streams + AWS Lambda**), autenticación federada por roles (**Microsoft Entra ID** y **AWS Cognito**) y checkout integrado con **Transbank Webpay Plus** (integración). La arquitectura global, Terraform, CloudFormation y la colección Postman viven en el [hub principal](https://github.com/HecAguilaV/Pedidos360).

---

## 1. Stack Tecnológico

- **Framework UI:** Angular `22.1`, TypeScript `6.0`, RxJS `7.8`, `@phosphor-icons/web`.
- **Autenticación Federada (OAuth 2.0 / OIDC con PKCE):**
  - `@azure/msal-angular` / `@azure/msal-browser`: inicio de sesión corporativo con **Microsoft Entra ID** para roles operativos (`Administrador`, `Despachador`).
  - Flujo PKCE (`js-sha256`) contra **AWS Cognito**: registro, login y recuperación de contraseña (`ForgotPassword`) para clientes (`Usuario`).
- **Tiempo Real, Móvil y Pagos:**
  - **AWS API Gateway WebSocket (`wss://<WS_API_ID>.execute-api.us-east-1.amazonaws.com/prod`)** conectado a DynamoDB Streams + Lambdas (`pedidos360-ws-mensajero` y `pedidos360-ws-streams`) para push en vivo por HTTPS sin Mixed Content (`/productos` Top-3 por recencia, `/ws-live` y `/ti-console`).
  - **Diseño Responsivo Móvil para Clientes:** barra de navegación táctil, carrito deslizable a pantalla completa, tarjetas Webpay copiables siempre visibles y botones adaptables sin desbordamiento en celulares (`<= 768px`).
  - **Transbank Webpay Plus** con tarjetas de prueba copiables siempre visibles en el carrito lateral y en **Mis Compras**, simulador antifraude real (4 ventanas), banner rojo global con desbloqueo sincronizado (~2.5s) y tablas ordenables (`⇅`/`▲`/`▼`) en toda la plataforma.
- **Calidad y Build:** Vitest `4.1` + `jsdom` (`ng test --watch=false`, 37 tests pasando), gestor de paquetes `pnpm 12`.
- **Contenedor:** Dockerfile multi-stage + **Nginx** (`:80`) sirviendo únicamente archivos estáticos de la SPA (sin proxy `/api`).

---

## 2. Diagrama de Arquitectura del Frontend

```mermaid
flowchart TD
    subgraph Navegador["Angular 22 SPA"]
        Views["Vistas por Rol (/productos, /pedidos, /tracking, /home, /ti-console, /ws-live)"]
        Guards["Route Guards (authGuard, adminGuard, staffGuard)"]
        Auth["AuthService (MSAL Entra ID + Cognito PKCE + Runtime Config)"]
        Inter["AuthInterceptor (Inyecta Authorization: Bearer JWT)"]
        WSClient["Cliente AWS WebSocket (wss://.../prod)"]
    end

    subgraph IDaaS["Proveedores de Identidad"]
        Entra["Microsoft Entra ID (Staff)"]
        Cognito["AWS Cognito (Clientes + ForgotPassword)"]
    end

    subgraph Edge["AWS Edge (3 API Gateways Separados)"]
        APIGW_F["API Gateway Frontend HTTP (SPA -> Nginx :80)"]
        APIGW_B["API Gateway Backend HTTP (84 rutas explícitas + Lambda JWT)"]
        APIGW_W["API Gateway WebSocket (wss:// + DynamoDB Streams)"]
        Nginx["Nginx (:80) - Estáticos SPA únicamente"]
    end

    subgraph Backend["8 Microservicios Spring Boot & Pasarela Externa"]
        MS["pedidos :8081 | productos :8082 | carrito :8083 | notifications :8084<br/>envios :8085 | pagos :8086 | analytics :8087 | cupones :8088"]
        Webpay["Transbank Webpay Plus"]
    end

    Views --> Guards --> Auth
    Auth <-->|PKCE / JWT| Entra
    Auth <-->|PKCE / JWT| Cognito
    Navegador -->|HTTPS SPA| APIGW_F --> Nginx
    Views --> Inter -->|HTTPS REST + Bearer JWT| APIGW_B --> MS
    WSClient <-->|WSS Tiempo Real| APIGW_W
    Views -->|Redirección token_ws| Webpay
```

---

## 3. Diagramas de Flujo por Rol

La barra de navegación (`app.html`), las rutas (`app.routes.ts`) y los permisos del backend se adaptan según el rol obtenido desde el JWT.

### 3.1. Rol Cliente (`Usuario` / Invitado — AWS Cognito)

```mermaid
flowchart LR
    C1["1. Acceso (/login)<br/>Registro, Login o Recuperar Clave<br/>en AWS Cognito"] --> C2["2. Tienda (/productos)<br/>Catálogo, Recomendaciones Top-5<br/>y Detalle (emite evento Kafka view)"]
    C2 --> C3["3. Carrito Lateral<br/>Agrega ítems (evento Kafka cart)<br/>y aplica cupón (ej. DUOC10)"]
    C3 --> C4["4. Orden y Webpay Plus<br/>Crea orden PENDIENTE_WEBPAY<br/>y paga en Transbank"]
    C4 --> C5["5. Retorno y Mis Compras (/pedidos)<br/>Commit Webpay -> PAGADO + Boleta SMTP<br/>(Regla antifraude: >3 intentos/10s -> 429)"]
    C5 --> C6["6. Seguimiento (/tracking)<br/>Consulta despacho por número<br/>de guía (TRACK-2026-XXXXX)"]
```

### 3.2. Rol Despachador (`Despachador` — Microsoft Entra ID)

```mermaid
flowchart LR
    D1["1. Acceso (/login)<br/>Microsoft Entra ID (PKCE)<br/>Redirección inicial a /tracking"] --> D2["2. Consola de Despachos (/tracking)<br/>Busca por guía, orden o destinatario<br/>y filtra por estado logístico"]
    D2 --> D3["3. Actualización Logística<br/>Avanza estados:<br/>PEDIDO_CONFIRMADO -> PREPARANDO_PAQUETE<br/>-> EN_TRANSITO -> ENTREGADO"]
    D2 --> D4["4. Órdenes (/pedidos)<br/>Revisa listado global de pedidos<br/>y salta a la guía en /tracking<br/>(Sin Webpay, sin CRUD catálogo ni Consola TI)"]
```

### 3.3. Rol Administrador (`Administrador` — Microsoft Entra ID)

```mermaid
flowchart LR
    A1["1. Acceso (/login)<br/>Microsoft Entra ID (PKCE)<br/>Acceso total protegido por adminGuard"] --> A2["2. Maestro de Productos (/productos)<br/>Crear, editar, eliminar productos<br/>y ajustar stock inline (- / +)"]
    A1 --> A3["3. Gestión Comercial (/pedidos)<br/>Listado global, filtro por estado<br/>y administración de órdenes"]
    A1 --> A4["4. Despachos y Resumen<br/>Control logístico (/tracking)<br/>y panel ejecutivo (/home)"]
    A1 --> A5["5. Consola TI (/ti-console)<br/>1) Topología y CRUD RabbitMQ<br/>2) Analytics WebSocket + Antifraude<br/>3) Kafka Admin, Carga y .DLT<br/>4) Cupones v1 | 5) Mini-Postman"]
```

---

## 4. Rutas y Control de Acceso

| Ruta | Vista | Roles con Acceso | Propósito |
|---|---|---|---|
| **`/productos`** | Tienda / Maestro Productos | Público, Cliente, Admin | Catálogo, recomendaciones y carrito para clientes; vista CRM con alta, edición, eliminación y ajuste rápido de stock (`-`/`+`) para `Administrador`. |
| **`/pedidos`** | Mis Compras / Órdenes | Autenticados (`authGuard`) | Clientes ven solo sus propias órdenes (aisladas en backend) y pueden pagar o reintentar con **Webpay Plus**. Staff (`Administrador` / `Despachador`) ve la consola global de órdenes. |
| **`/tracking`** | Seguimiento / Despachos | Público, Cliente, Staff | Consulta pública por guía (`TRACK-...`) para clientes; consola logística completa con cambio de estado para `Despachador` y `Administrador`. |
| **`/home`** | Resumen Operativo | `Administrador` (`adminGuard`) | Vista general de arquitectura y accesos rápidos de administración. |
| **`/ti-console`** | Consola TI | `Administrador` (`adminGuard`) | Herramienta técnica en vivo: Topología RabbitMQ (CRUD + pausa/reanudación de listeners), métricas AWS WebSocket y antifraude, Kafka Admin + inspector `.DLT`, Cupones `v1` y Mini-Postman. Todas las tablas son ordenables (`⇅`/`▲`/`▼`). |
| **`/ws-live`** | Monitor WebSocket AWS | Público | Monitor en tiempo real conectado por `wss://` a **AWS API Gateway WebSocket** (DynamoDB Streams + Lambda), mostrando Top-3, eventos Kafka y alertas antifraude sin refrescar. |
| **`/login` / `/logout`** | Autenticación | Todos | Login dual (Entra ID / Cognito), flujo de recuperación de contraseña Cognito y cierre de sesión. |

---

## 5. Ejecución Local y Pruebas

1. **Instalar dependencias:**
   ```bash
   pnpm install
   ```
2. **Ejecutar pruebas unitarias (Vitest / Angular 21):**
   ```bash
   npx ng test --watch=false
   ```
3. **Compilar build de producción:**
   ```bash
   npx ng build --configuration production
   ```
4. **Levantar servidor de desarrollo local (`http://localhost:4200`):**
   ```bash
   pnpm start
   ```

---

## 6. Despliegue en Producción (Docker + Nginx SPA + 3 AWS API Gateways)

- **Nginx (`nginx.conf`):** escucha en `:80` y sirve **exclusivamente** el bundle estático de Angular con fallback SPA (`try_files $uri $uri/ /index.html`), sin proxy `/api`.
- **Separación de API Gateways (AWS):**
  - **Frontend HTTP API (`m202vrscr7`):** sirve la SPA por HTTPS desde Nginx `:80`.
  - **Backend HTTP API (`0uaxmvlwf2`):** recibe todas las llamadas REST (`environment.prod.ts`) con 54 rutas explícitas, CORS nativo y `lambda-dual-authorizer`.
  - **WebSocket API (`gl5nl8079b`):** conexión segura `wss://.../prod` hacia las Lambdas de DynamoDB Streams sin bloqueo de Mixed Content.
- **Configuración en tiempo de ejecución:** el contenedor genera `/assets/runtime-config.json` al iniciar desde variables de entorno (`COGNITO_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_DOMAIN`, `COGNITO_REDIRECT_URI`).

---

<div align="center">

*Nota: la infraestructura AWS opera sobre AWS Academy Learner Lab; las instancias pueden encontrarse detenidas entre sesiones de demostración.*

**Héctor Aguila** · [GitHub](https://github.com/HecAguilaV) · [Backend](https://github.com/HecAguilaV/pedidos360-backend)

</div>
