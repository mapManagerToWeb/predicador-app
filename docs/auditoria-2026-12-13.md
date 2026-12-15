# Auditoría profesional — `predicador-app`

**Fecha:** 2026-12-13 (hora local -03) · **Rama auditada:** `main` @ `d86c0c4` · **Alcance:** fases 1–3 del encargo (medir → auditar → informe). No se modificó código en esta auditoría.
**Entorno de medición:** macOS arm64, Docker Desktop 29.10.1 con **3,825 GiB** de RAM asignada, Java 25, Node 26.13.1, pnpm 9.15.0. Sin `mvn` en el `PATH` y sin `k6` instalado (por eso la carga se midió con ráfagas concurrentes de `curl`, no con k6).
**Host real del backend:** **VPS de Oracle Cloud free-tier** (`docs/adr/0012-respaldo-bdd-fuera-del-vps.md:10-11`; `docs/adr/0006-self-hosted-postgres-replaces-neon.md:10-11`) con **6 GB de RAM, 1 vCPU y 29 GB de disco** (dato provisto por el usuario el 2026-12-13; a confirmar con `free -h`, `nproc` y `df -h`). **Meta declarada del proyecto: convertirlo en un SaaS.** Los valores absolutos de RAM y disco de §2.1 son de **Docker Desktop local, no del VPS**; en §2.9 se separa qué se transfiere al VPS y qué no, y se corrigen los hallazgos que dependían del tamaño del host.

---

## 1. Resumen ejecutivo

1. El sistema **funciona** y la lógica de negocio está bien cubierta en tests (cobertura real 86,78 % statements), pero el despliegue en un host nuevo está roto: dos historiales Flyway comparten el esquema `public` y el segundo servicio en migrar falla siempre.
2. Las 5 JVM del stack **no tienen límite de memoria ni política de reinicio**: la ergonomía de Java las deja pedir **25 % de la RAM del host cada una** → hasta el **125 % de la RAM del VPS** solo en heap. Un OOM las mata y **no vuelven solas** (ver A-03 y A-18).
3. El GeoJSON de territorios viaja **sin compresión**: 227.941 B medidos; con gzip serían 17.770 B. A 200 kbps eso son **9,1 s frente a 0,7 s** de descarga.
4. **RabbitMQ ocupa 0,5 GB y 148 % de CPU en el arranque en frío**, no transporta ningún mensaje (no hay `@RabbitListener`), pero `reporting-service` **no arranca sin él** (`UnknownHostException: rabbitmq`).
5. La documentación publica **cifras falsas** (cobertura 64,84 % vs 86,78 % real; bundle 347,33 kB vs 374,21 kB; umbrales 60/58/55/50 vs 80/78/76/70) y eso ya induce decisiones equivocadas.
6. El gateway **no envía `Cache-Control`** pese a que el código lo declara; y devuelve el GeoJSON como `text/plain`.
7. No hay evidencia de saturación por queries: con 3.000 reportes el estado público se resuelve en **1,2–2,7 ms**.
8. Con 20 peticiones simultáneas el p95 fue **181 ms con 0 errores** en 400 requests: la app no se rompe por concurrencia.
9. La app va lenta, no se rompe: el perfil medido apunta a **RAM sin topes + arranque en frío**, no a las consultas.
10. Con el VPS real (**6 GB de RAM, 1 vCPU, 29 GB de disco**) y la meta declarada de **convertirlo en SaaS**, el orden cambia: primero estabilizar el host (1 núcleo no tolera 5 JVM + RabbitMQ), después **monolito modular** (es el prerrequisito del multi-tenant, no un lujo), y recién ahí aislamiento por tenant.

### Los 5 cambios de mayor impacto

| # | Cambio | Impacto medible esperado | Esfuerzo |
|---|---|---|---|
| 1 | Topes de RAM/CPU por contenedor + heap explícito por JVM + `restart: unless-stopped` | Techo de heap: 125 % de la RAM del VPS → ≤1,9 GiB con `-Xmx384m`; los 5 servicios vuelven solos tras un reinicio del VPS | S |
| 2 | Habilitar compresión HTTP (gzip/Brotli) en el gateway | GeoJSON 227.941 B → ~17.770 B; descarga en 4G de 9,1 s → 0,7 s | S |
| 3 | Separar los esquemas Flyway (`territory` / `reporting`) y versionar la `V3` de territorio | Despliegue en host nuevo deja de depender de un dump de Neon | M |
| 4 | Quitar RabbitMQ (conservando la tabla de idempotencia) | −0,5 GB, −1 proceso, −148 % de CPU en arranque | M |
| 5 | Ruta al SaaS: monolito modular → `tenant_id` + RLS → billing | 5 JVM → 1 JVM → 1 historial Flyway → aislamiento por tenant posible | L (E-2 + E-3) |

---

## 2. Tabla de línea base (fase 1)

Todas las cifras son **medidas**, no estimadas. Stack efímero `predicador-audit` (8 contenedores, `mem_limit` 768 MiB / `cpus` 1,5 por JVM, `-Xmx384m`, Postgres 768 MiB, RabbitMQ 512 MiB) con **datos sintéticos**: 800 manzanas (20 territorios × 40) y 3.000 reportes. Es una cota baja respecto de producción (ver H5).

### 2.1 Consumo por contenedor (reposo, `docker stats --no-stream`)

| Contenedor | CPU | Memoria | % de su tope | PIDs |
|---|---|---|---|---|
| `audit-config-server` | 0,32 % | 201,7 MiB | 26,26 % | 29 |
| `audit-discovery-server` | 13,35 % | 241,1 MiB | 31,40 % | 61 |
| `audit-api-gateway` | 10,08 % | 237,8 MiB | 30,97 % | 36 |
| `audit-territory-service` | 1,03 % | 316,2 MiB | 41,17 % | 37 |
| `audit-reporting-service` | 0,25 % | 337,6 MiB | 43,96 % | 40 |
| `audit-postgres` | 0,02 % | 73,88 MiB | 9,62 % | 9 |
| `audit-rabbitmq` | 19,84 % | 190,7 MiB | 37,25 % | 71 |
| **Suma** | — | **1.599 MiB (1,56 GiB)** | — | — |

**Pico de RabbitMQ en arranque en frío:** 492,7 MiB = **96,23 %** de su tope de 512 MiB, **148,69 % de CPU** y **372 PIDs** (medido). Con el broker detenido, Postgres bajó a 5,35 % de CPU y config-server a 0,62 %.

**Heap por defecto de la imagen de producción** (sin `-Xmx`, con `docker run ... -XX:+PrintFlagsFinal -version`):

```
MaxHeapSize      = 1027604480   (≈980 MiB)
MaxRAMPercentage = 25.000000
InitialHeapSize  = 65011712     (62 MiB)
```

5 servicios × 980 MiB = **4,8 GiB de techo** en el host local de 3,825 GiB. La cifra que importa no es esa, sino la fórmula: **cada JVM puede pedir el 25 % de la RAM del host** (`MaxRAMPercentage = 25`) → con 5 JVM, el techo de heap es el **125 % de la RAM del VPS**, sea cual sea su tamaño. No hay `mem_limit`, `cpus` ni `JAVA_TOOL_OPTIONS` en `docker-compose.yml` (servicios en `:2`, `:42`, `:59`, `:127`, `:169`).

### 2.2 Arranque en frío (con `-Xmx384m`, cadena `config → discovery → gateway → servicios`)

| Servicio | Tiempo hasta `Started …` |
|---|---|
| config-server | 23,9 s |
| discovery-server | 4,8 s |
| api-gateway | 8,0 s |
| territory-service | 16,7 s |
| reporting-service | 23,6 s |
| **Cadena completa** | **≈77 s** |

### 2.3 Latencias (10 iteraciones, mismo cliente `curl` desde el host)

| Endpoint | Gateway (mediana) | Servicio directo (mediana) | Delta gateway | Bytes |
|---|---|---|---|---|
| `GET /territories/all/geojson` | 38,1 ms | 15,4 ms | **+22,7 ms** | 227.941 |
| `GET /reports/public/estado` | 23,4 ms | 10,8 ms | **+12,6 ms** | 5.739 |
| `GET /territories/colors` | 9,4 ms | 10,6 ms | −1,2 ms (ruido) | 292 |
| `GET /reports` (admin, carga del panel/S-13) | 20,6 ms | 17,5 ms | +3,1 ms | 22.662 |
| `POST /reports` (escritura real, body array) | 18,4 ms | 10,6 ms | +7,8 ms | 438 |

Picos observados: `max` de 1.824,9 ms (gateway GeoJSON) y 1.059,7 ms (gateway POST) en las primeras peticiones — JIT y caché fría, no consultas lentas.

### 2.4 Carga concurrente (ráfagas de `curl` contra el gateway)

| Concurrencia | Requests | p50 | p95 | max | Errores |
|---|---|---|---|---|---|
| 1 | 20 | 24 ms | 221 ms | 777 ms | 0 |
| 5 | 100 | 24 ms | 93 ms | 127 ms | 0 |
| 20 | 400 | 88 ms | 181 ms | 210 ms | 0 |

No hubo un solo error HTTP. **La app no se rompe por concurrencia**; con 15 usuarios la concurrencia real es una fracción de esto.

### 2.5 Peso y transporte del GeoJSON

| Métrica | Valor medido |
|---|---|
| Payload crudo (800 manzanas) | 227.941 B |
| Mismo payload con `gzip -9` | **17.770 B** (12,8× menos) |
| `Content-Encoding` en la respuesta | **ausente** (gateway y servicio directo) |
| `Content-Type` | `text/plain;charset=UTF-8` (no `application/json`) |
| `Cache-Control` | **ausente** (el filtro lo declara: ver A-06) |
| `ETag` | presente; con `If-None-Match` → `304 Not Modified` sin cuerpo |
| Descarga a 200 kbps (4G débil) | **9,1 s** sin compresión / **0,7 s** con gzip |

### 2.6 Consultas (`EXPLAIN (ANALYZE, BUFFERS)` con 3.000 reportes)

| Consulta | Plan | Tiempo |
|---|---|---|
| Estado público, completados por territorio (`EstadoPublicoService.java:41-47`) | Seq Scan (3.000) → HashAggregate | **1,218 ms** |
| Estado público, último reporte por territorio (`:50-68`, `DISTINCT ON`) | Seq Scan → Sort 3.000 filas (448 kB) → Unique | **2,684 ms** |
| `ST_AsGeoJSON` sobre 800 polígonos | Seq Scan (800) → Aggregate | **11,282 ms** (11,3 ms) |
| Tamaño de `registro_predicacion` | 3.000 filas | 1.240 kB (≈423 B/fila: el JSON va en texto) |
| Tamaño de `manzanas_territorio` | 800 filas | 312 kB |

Índices existentes y correctos: `idx_manzanas_territorio_geometry_gist` (GIST), `idx_manzanas_territorio_padre`, `idx_registro_predicacion_{encargado,fecha,territorio,territorio_fecha,vigentes}` (parcial `WHERE anulado_en IS NULL`).

### 2.7 Frontend (build de producción local)

| Métrica | Valor medido |
|---|---|
| Bundle inicial | **374,21 kB raw / 105,83 kB transfer** (budget aviso: 320 kB) |
| Chunks lazy principales | `maplibre-gl` 1,07 MB (236,20 kB transfer), `map` 86,01 kB, `resumen` 60,62 kB, `s13` 53,45 kB, `reportes` 47,77 kB, `territorios` 46,92 kB, `encargados` 33,77 kB, `admin` 27,64 kB, `visor` 21,94 kB, `sistema` 14,51 kB, `login` 11,99 kB |
| Cobertura Vitest real | statements **86,78 %** (6205/7150) · branches **78,94 %** (2879/3647) · functions **85,01 %** · lines **88,12 %** |
| Umbrales reales (`vitest.config.ts:49-53`) | 80 / 78 / 76 / 70 |
| LCP en 4G emulado (150 ms RTT, 200 kbps, CPU 4×) sobre SSR `/login` | **648–684 ms** (3 corridas) |
| CLS | 0,0118 |
| DCL / load | 8.236–8.310 ms / ~8,24–8,33 s |
| Recursos de la navegación | 15 → **191.728 B transfer / 187.228 B encoded**; pared ~10,6–10,9 s |
| INP | no observado (0 `interactionId` en la navegación medida) |
| `POST /api/v1/rum` | **501** contra el servidor estático (no hay backend): la telemetría real no es medible localmente |

### 2.8 Imágenes y CI

| Imagen | Tamaño (`docker image inspect`) |
|---|---|
| `config-server` | 488,0 MiB |
| `discovery-server` | 528,7 MiB |
| `api-gateway` | 587,6 MiB |
| `territory-service` | 663,1 MiB |
| `reporting-service` | 670,6 MiB |
| `imresamu/postgis:18-3.6` | 919,5 MiB |
| `rabbitmq:4.3.4-management` | 381,8 MiB |
| `haproxy:3.2.26-alpine` | 56,0 MiB |
| **Suma** | **≈4,30 GiB** (el consumo real es menor por capas compartidas) |

Workflows (medianas de los últimos 100 runs vía API de GitHub): CI Backend 110 s (n=4) · CI Frontend 107,5 s (n=16) · Docker Build 80 s · Respaldo BDD 11 s (n=19) · Security Scans 122 s (n=21) · SonarCloud 264 s (n=18) · opencode 1 s (n=14). **27 PRs abiertos**, 25 de Dependabot, 2 humanos; ninguno con `mergeable_state: clean`; los tres más antiguos son del 2026-09-07 (#52, #54, #55).

---

### 2.9 Entorno de hosting (VPS de Oracle) y qué se transfiere de esta línea base

**Confirmado en el repo**

| Dato | Evidencia |
|---|---|
| El backend corre en un **VPS de Oracle Cloud free-tier** | `docs/adr/0012-respaldo-bdd-fuera-del-vps.md:10-11`: «The free plan can change or the machine can be reclaimed at any time» |
| **Oracle puede reclamar la máquina en cualquier momento** | `docs/adr/0012:10-11` y `.github/workflows/respaldo-bdd.yml:3` («si Oracle da de baja la máquina, la base sigue a salvo») |
| Compose sobre un VPS con «spare capacity» (sin cuantificar) y BD pequeña (~18 MB, 708 manzanas) | `docs/adr/0006-self-hosted-postgres-replaces-neon.md:10-11` |
| Único puerto público del backend: **gateway 8080**; Postgres solo en loopback (`127.0.0.1:5432:5432`) | `docker-compose.yml:64`, `docker-compose.yml:229-230` |
| **RabbitMQ publica `5672` y `15672` en todas las interfaces** (sin `127.0.0.1`) con `guest/guest` | `docker-compose.yml:263-271` |
| Despliegue manual: `docker compose up -d`; sin script ni unidad systemd de arranque | `README.md:56,206-207`; no hay `systemctl` ni units en el repo |
| El panel «Sistema» ya lee la RAM, el disco y los cores **del VPS real** (`/proc/meminfo`, `statvfs`, `/proc/cpuinfo`) | `backend/api-gateway/src/main/java/com/predicador/gateway/sistema/EstadoSistema.java:150-154,171-190`; contenedor con `/containers/<id>/stats` vía `docker-lectura/haproxy.cfg:24` |

**No documentado en el repo (hay que medirlo en el VPS)**

| Dato | Por qué importa | Cómo medirlo |
|---|---|---|
| RAM total y disponible | Define el techo de heap (125 %) y si hay OOM | `free -h` o Resumen → «Sistema» en el panel |
| Núcleos y modelo de CPU | Define el techo de CPU y si el arranque de ≈77 s es tolerable | `nproc`, `lscpu` |
| **Swap** | Sin swap, un OOM es un kill inmediato; con swap, es degradación | `swapon --show` |
| Espacio en disco y `/var/lib/docker` | Imágenes ≈4,3 GiB + 14 copias de backup + WAL de Postgres | `df -h`, `docker system df` |
| Arquitectura (ARM Ampere vs x86) | Cambia las imágenes a compilar y el rendimiento | `uname -m` |
| Terminación de TLS y dominio | El gateway espera cookies `Secure`; no hay proxy inverso ni certificados en el repo | `ss -ltnp`, `docker compose logs api-gateway` |
| Latencia Vercel → VPS | La app del teléfono pega a Vercel (SSR) y desde ahí al VPS: tramo **no medido** | RUM ya implementado (`core/services/rum.ts`) |

**Qué de §2.1–§2.8 se transfiere al VPS y qué no**

| Medida | ¿Se transfiere? | Motivo |
|---|---|---|
| Techo de heap = 25 % de RAM por JVM (5 × 25 % = 125 %) | **Sí** | Propiedad de la ergonomía de Java 25 y de la ausencia de `mem_limit`, no del tamaño del host |
| RabbitMQ: 0,5 GB y 148 % de CPU en arranque | **Sí** | Consumo del broker, idéntico en cualquier máquina |
| GeoJSON 227.941 B sin compresión; gzip 17.770 B | **Sí** | Tamaño del payload, no de la máquina |
| Consultas: 1,2–2,7 ms con 3.000 reportes | **Sí como cota** | Con los datos reales (~18 MB de BD) cambia poco |
| Gateway +22,7 ms sobre el servicio directo | **Sí como cota** | Coste de Eureka + circuit breaker + retry, no del hardware |
| **1.599 MiB de RAM en reposo** | **No** | Suma medida en Docker Desktop (con topes de 768 MiB que el compose real no tiene) |
| **3,825 GiB de RAM del host** | **No** | Límite de Docker Desktop, no del VPS |
| Arranque ≈77 s | **Parcial** | Depende del disco del VPS (H8) |
| p95 181 ms con 20 concurrentes | **Parcial** | La concurrencia real es mucho menor; el número local no dice nada del VPS saturado |

### 2.10 Réplica del VPS: el stack limitado a **1 vCPU** (`cpus: 1.0` en los 7 servicios)

Réplica del VPS real (**1 vCPU / 6 GB**) con el mismo stack efímero, limitando cada servicio a un núcleo (`docker compose … -f /tmp/predicador-audit-1cpu.yml`). Limitación honesta: mi host tenía otros contenedores de otros proyectos (inactivos, 0,3–5 % de CPU) compartiendo ese núcleo, así que estas cifras son **ligeramente optimistas** para el VPS.

**Arranque en cadena con 1 núcleo** (los 4 servicios seCompeten por el único núcleo durante el arranque):

| Servicio | `Started …` con varios núcleos | `Started …` con **1 vCPU** |
|---|---|---|
| config-server | 23,9 s | 9,6 s |
| discovery-server | 4,8 s | 13,2 s |
| api-gateway | 8,0 s | **46,6 s** |
| territory-service | 16,7 s | **58,1 s** |
| reporting-service | 23,6 s | **35,4 s** |
| **Cadena completa** | **≈77 s** | **≈163 s** (2,1×) |

**Latencias con 1 vCPU y RabbitMQ en pie** (10 iteraciones, `curl`):

| Llamada | p50 | p95 | max |
|---|---|---|---|
| gateway → `/territories/all/geojson` | **38,9 ms** | **132,3 ms** | **4.329,9 ms** |
| directo → `/territories/all/geojson` | 4,8 ms | 5,4 ms | 6,1 ms |
| gateway → `/reports/public/estado` | 18,3 ms | 48,6 ms | 1.354,9 ms |
| directo → `/reports/public/estado` | 5,4 ms | 6,6 ms | 7,0 ms |

→ **El gateway multiplica por ~8× la mediana del GeoJSON en 1 núcleo** (Eureka + circuit breaker + retry + Netty + JIT compitiendo con las otras 4 JVM). Los picos de 4,3 s son el efecto “cola” de un único núcleo.

**Carga concurrente con 1 vCPU y RabbitMQ en pie vs. broker detenido** (el broker **no** se usa en runtime):

| Escenario | Broker en pie (p50 / p95) | Broker detenido (p50 / p95) |
|---|---|---|
| GeoJSON, 1 cliente | 11,4 ms / 36,8 ms | **6,4 ms / 9,7 ms** |
| GeoJSON, 5 clientes | 63,0 ms / 158,8 ms | **16,1 ms / 50,4 ms** |
| GeoJSON, 10 clientes | 66,4 ms / 147,7 ms | 63,4 ms / 264,8 ms |
| Estado, 1 cliente | 17,8 ms / 55,5 ms | — |
| Estado, 5 clientes | 32,8 ms / 81,7 ms | — |

→ Con el broker detenido, el gateway mejora **×2–×4×** con 1–5 clientes (el caso real de una congregación). Con 10 clientes el resultado se invierte: es ruido de una máquina compartida y una sola corrida, no una inversión estable — queda como medición a repetir (H15).

**El backend sigue sirviendo sin RabbitMQ**: con el broker detenido, `GET /api/v1/reports/public/estado` y `GET /api/v1/territories/all/geojson` responden **200**; el único error en el log es el `UnknownHostException: rabbitmq` **del arranque**, sin spam posterior. Confirma A-04: el broker no transporta nada y su coste es de CPU/RAM, no de funcionalidad.

### 2.11 Compresión y caché: qué llega realmente al cliente (verificado con y sin `Accept-Encoding`)

La medición original de A-05 se hizo con `curl -D -`, que **no envía `Accept-Encoding: gzip`** por defecto: el servidor no tenía por qué comprimir. Repetida contra el stack real (800 manzanas, 3.000 reportes), **con y sin** la cabecera:

| Petición | Sin `Accept-Encoding` | Con `Accept-Encoding: gzip` |
|---|---|---|
| territory directo `/all/geojson` | 241.405 B, `Content-Length: 241405`, `text/plain`, **sin** `Content-Encoding` | **idéntico**: sin comprimir |
| gateway `/all/geojson` | 241.405 B, `text/plain`, **sin** `Cache-Control` | **idéntico**: sin comprimir (el gateway no tenía compresión) |
| gateway `/all/geojson` **con la compresión habilitada** | — | **`Content-Encoding: gzip`, 241.405 B → 22.109 B (10,9×)** |
| reporting directo `/reports/public/estado` (respuesta *chunked*) | 4.363 B, `Cache-Control: max-age=60, public` | **`Content-Encoding: gzip`, 4.363 B → 388 B (11,2×)** |
| gateway `/reports/public/estado` (servicio + gateway comprimiendo) | — | `Content-Encoding: gzip`, **388 B** → **no hay doble compresión** |
| gateway `/territories/colors` (292 B) | sin `Content-Encoding` | sin `Content-Encoding` (por debajo del umbral de 1 KB) |

**Tres causas, todas distintas:**
1. **El gateway no tenía compresión habilitada** → los navegadores (que sí envían `Accept-Encoding`) recibían los 241 kB sin comprimir. Es el A-05 real.
2. **El `server.compression.enabled: true` del *territory-service* era inoperante para ese endpoint**: en Spring Boot 4 la compresión no es un filtro sino un *customizer* del conector (`CompressionConnectorCustomizer` → `AbstractHttp11Protocol.setCompression("gzip")`), y **Tomcat no comprime una respuesta que ya trae `Content-Length`** — el `ResponseEntity<String>` del controlador la produce. Por eso la compresión del gateway (Netty) sí funciona: comprime la respuesta proxied aunque venga con `Content-Length`.
3. **`Cache-Control` nunca se escribía**: la guarda `if (!response.isCommitted())` de `CacheHeadersFilter` está dentro de `beforeCommit()`, y en **Spring Framework 7.1.0** `isCommitted()` devuelve `true` ya en el estado `COMMITTING` (el bytecode devuelve `false` solo para `NEW` y `COMMIT_ACTION_FAILED`). La condición nunca se cumplía → la cabecera nunca salía. A-06 confirmado, con causa raíz.

**Precedencia de configuración (verificada):** `spring.config.import: optional:configserver:` hace que **la configuración del config-server gane sobre el `application.yml` del servicio** (documentado en Spring Cloud Config: “The Config Server will take precedence by default”). Comprobado con `/actuator/env`: la propiedad efectiva `server.compression.enabled` venía del `application.yml` del propio servicio (el config-server no la define, así que no la pisaba). Aun así, **los dos archivos deben coincidir**: si mañana el config-server define `server.compression.*`, ese valor gana.

**Efecto colateral observado:** con `restart: unless-stopped` (T1), un servicio que falla al arrancar entra en **crash loop** en vez de quedar caído: `reporting-service` repitió el fallo de Flyway (A-01, `relation "registro_predicacion" does not exist`) hasta que se aplicó su `V0` a mano. La política de reinicio es correcta; el crash loop es el síntoma de A-01, no de la política.

**Verificado tras el arreglo (2026-12-15, rama `feat/fase-a-estabilizacion-vps`, commits 9e35100/3214522/80611ce/73e6ba4):** GeoJSON por gateway: `Content-Type: application/json`, `Cache-Control: max-age=300`, **241.405 B → 22.109 B con gzip (10,9×)**; `/colors`: `Cache-Control: max-age=600`, 292 B sin comprimir; `/reports/public/estado`: `max-age=60, public` + gzip **4.363 → 388 B**, sin doble compresión; ETag/304 intactos. Suite shared+gateway+territory: **227 tests, 0 fallos** (tras pinar surefire 3.6.1: la 3.5.6 no podía ejecutar ningún test con JUnit Platform 6.0.3). Topes de memoria verificados con `docker inspect` y `MaxHeapSize = 402.653.184 B` con `--memory=768m`.


## 3. Hallazgos

Severidad: **Crítica** = impide desplegar o recuperar · **Alta** = caída probable o coste medido relevante · **Media** = deuda con impacto real · **Baja** = limpieza.

### 3.1 Backend e infraestructura

| ID | Área | Problema | Evidencia | Severidad | Impacto esperado medible | Esfuerzo | Riesgo |
|---|---|---|---|---|---|---|---|
| **A-01** | Datos / despliegue | **Dos historiales Flyway sobre el mismo esquema `public`: el segundo servicio en migrar siempre falla.** `baseline-on-migrate: true` + `baseline-version: 0` hacen que, sobre un esquema no vacío, Flyway registre baseline v0, **se salte su propia V0** y falle en V1 | `backend/config-server/src/main/resources/config/territory-service.yml:43-49` y `reporting-service.yml:43-50`; `docker-compose.yml:220` (misma BD para los dos). Reproducido con la config del repo: `ERROR: relation "registro_predicacion" does not exist` al migrar `1 - add indexes`; con `baseline-on-migrate=false`: `Found non-empty schema(s) "public" but no schema history table` → el servicio no arranca | **Crítica** | En un host nuevo o al restaurar un backup nuevo, **el despliegue falla y no se recupera sin intervención manual**; hoy solo funciona porque la BD viene del dump de Neon (`db-import` es no-op sin `NEON_URL`, `docker-compose.yml:247-249`) | M | Medio: exige mover tablas a esquemas separados y migrar datos (con dump previo) |
| **A-02** | Datos / despliegue | La migración `V3__add_s2_dissolved_and_meta` de territory está **aplicada en producción pero no versionada** en el repo (solo V0–V2) | `backend/territory-service/src/main/resources/db/migration/` (V0, V1, V2); `AGENTS.md` §Migraciones; `validate-on-migrate: true` en `territory-service/application.yml:66` | **Crítica** | Todo despliegue de `territory-service` contra la BD actual falla en validación de Flyway | S | Bajo: portar la V3 sin tocar datos (es idempotente por diseño) |
| **A-03** | Infra / recursos | **Sin límites de memoria ni CPU** en los 5 servicios: cada JVM dimensiona su heap al **25 % de la RAM del host**, así que el techo combinado es el **125 % de la RAM del VPS**. Con los **6 GB reales** del VPS ese techo es **7,5 GiB > 6 GB**: el OOM no es un riesgo remoto, es el estado por defecto | `docker-compose.yml:2,42,59,127,169` (sin `mem_limit`, `cpus` ni `JAVA_TOOL_OPTIONS`); `MaxRAMPercentage = 25.000000` y `MaxHeapSize = 1.027.604.480 B` medidos con `-XX:+PrintFlagsFinal` en la imagen de producción; RAM del VPS = 6 GB (dato del usuario) | **Alta** | Con `-Xmx384m` el techo pasa de 125 % de la RAM del VPS a ≤1,9 GiB; sin swap, el OOM killer del kernel mata una JVM y el servicio queda caído (A-18) | S | Bajo: añadir límites; probar en el VPS antes |
| **A-04** | Mensajería / CPU | **RabbitMQ no transporta nada pero cuesta 0,5 GB y CPU, y bloquea el arranque** — en un VPS de **1 vCPU** su 148,69 % de CPU medido compite por el único núcleo con las 5 JVM | Sin `@RabbitListener` en el repo; solo beans sin uso `DirectExchange`/`Queue`/`RabbitTemplate` (`RabbitMQConfig.java:24-26`); el flujo real va por `RestClient` (`WhatsAppMessageClient.java:19`). Con el broker parado, `reporting-service` falla: `UnknownHostException: rabbitmq`; en arranque en frío el broker consumió **492,7 MiB y 148,69 % de CPU**; con 1 vCPU, **detenerlo mejoró el gateway ×2–×4×** (GeoJSON p95 158,8 → 50,4 ms con 5 clientes) y el backend siguió respondiendo 200 (§2.10) | **Alta** | −0,5 GB, −1 proceso y **liberación del único núcleo**; se elimina una dependencia de despliegue | M | Medio: hay que conservar la idempotencia (`Idempotency-Key` + tabla `whatsapp_delivery_idempotency`) |
| **A-05** | Red / 4G | **El gateway no comprime**: el GeoJSON viaja sin `Content-Encoding` | `curl -D -` contra gateway y servicio directo: sin `Content-Encoding`; 227.941 B vs 17.770 B con `gzip -9`. **Corrección (2026-12-15):** la medición original no enviaba `Accept-Encoding: gzip` (curl no lo manda por defecto), así que el dato era correcto pero la evidencia estaba mal tomada; repetida **con** `Accept-Encoding: gzip` contra el stack real: el gateway **tampoco** comprimía (241.405 B sin comprimir) porque **no tenía la compresión habilitada**, y el `server.compression.enabled: true` del *territory-service* tampoco bastaba porque Tomcat no comprime respuestas con `Content-Length` (§2.11) | **Alta** | 9,1 s → 0,7 s de descarga a 200 kbps; menos datos en la red débil | S | Bajo: activar compresión del servidor |
| **A-06** | Red / caché | **`Cache-Control` nunca llega al cliente**, aunque el código lo declara; además el GeoJSON sale como `text/plain` | `CacheHeadersFilter.java:27-45` declara `max-age=300`/`600`; respuesta observada **sin `Cache-Control`** en `/api/v1/territories/all/geojson` y `/colors`; contradice `AGENTS.md` («el gateway sigue enviando max-age=300 en /all/geojson»). **Causa raíz (2026-12-15):** la guarda `if (!response.isCommitted())` dentro de `beforeCommit()` ya no se cumple en Spring Framework 7 (`isCommitted()` devuelve `true` en el estado `COMMITTING`, no solo en `COMMITTED`) → la cabecera nunca se escribía (§2.11) | **Media-Alta** | El navegador y el SW no aplican la política prevista; con `ETag`/`304` el efecto queda mitigado para recargas | S | Bajo: mover el `setCacheControl` a un filtro que corra antes del commit |
| **A-07** | Gateway / latencia | El gateway añade **+22,7 ms** (mediana) al GeoJSON y **+12,6 ms** al estado público | §2.3: 38,1 ms vs 15,4 ms y 23,4 ms vs 10,8 ms. Causa: Eureka (`lb://`), circuit breaker y *retry* en GET (`RouteConfig.java:57-115`) | **Media-Alta** | ~10 ms menos por petición en el mapa (el mapa hace varias) | M | Medio: tocar rutas y *fallbacks* |
| **A-08** | PWA / privacidad | El service worker **cachea APIs autenticadas** y `logout()` no purga la Cache Storage | `ngsw-config.json:48-53` (`api-fresh` cubre `/api/v1/reports/**` y `/api/v1/encargados/**`, `freshness` 30 m); `auth-token.ts:50-56` solo borra `localStorage` y llama `POST /auth/logout`; 0 usos de `caches.*` en el repo | **Media** | En un teléfono compartido, datos del usuario anterior servidos desde la caché hasta 30 min | S | Bajo: purgar cachés en `logout()` y excluir endpoints autenticados |
| **A-09** | PWA / datos | `territory-geo` usa `freshness` con `maxAge: 7d` → el mapa puede mostrar hasta 7 días de datos viejos | `ngsw-config.json:38-43` | **Media** | Datos de territorio desactualizados en el mapa sin aviso | S | Bajo: bajar a minutos y confiar en `freshness` |
| **A-10** | API / errores | Un body con la forma equivocada devuelve **500** en vez de 400 | `POST /api/v1/reports` con objeto en vez de array → `500 "Error interno del servidor"`; log: `HttpMessageNotReadableException` → `GlobalExceptionHandler` | **Media** | Errores de cliente disfrazados de caída del servidor (ruido en alertas y soporte) | S | Bajo: mapear `HttpMessageNotReadableException` a 400 |
| **A-11** | API / código muerto | `DELETE /api/v1/reports` **nadie puede llamarlo**: la regla solo habilita GET/POST | `ReportController.java:85` (endpoint) vs `SecurityRules.java:60` (`GET`,`POST` únicamente) | **Media** | Código muerto que se lee como capacidad; si alguien habilita la regla, habilita un borrado de reports | S | Bajo: borrar el endpoint o documentar la intención |
| **A-12** | CI / datos | CI usa **PostGIS 16-3.4** y producción **18-3.6** | `.github/workflows/ci-backend.yml:29`, `.github/workflows/sonarcloud.yml:39` vs `docker-compose.yml:221` | **Media** | Un dump de producción (PostGIS 18) no se restaura limpio en CI (16) | S | Bajo: alinear la versión en CI |
| **A-13** | Tests | 6 tests de integración **se saltan en silencio** sin Docker y el gate JaCoCo del 40 % depende de ellos | `backend/territory-service/src/test/.../PostgisIntegrationTest.java:48`, `TerritoryAdminIntegrationTest.java:40`, `reporting/.../ReportRepositoryIntegrationTest.java:41`, `EstadoPublicoServiceIntegrationTest.java:28`, `CicloServiceIntegrationTest.java:37`, `EncargadoRaceConditionTest.java:49` | **Media** | Una regresión en SQL/PostGIS puede llegar a producción sin que nadie la vea | S | Bajo: hacer que el skip sea visible (no verde) |
| **A-14** | Backend / estilo | Inyección por campo en dos servicios | `territory-service/.../TerritoryService.java:44`, `reporting-service/.../EncargadoService.java:43` | **Media-Baja** | Testeabilidad y riesgo de dependencia circular | S | Bajo |
| **A-15** | Observabilidad | OpenTelemetry instalado en 3 servicios pero **sin destino por defecto** (`exporter: none`); sin el perfil `observability` no sale ninguna traza | `territory-service/pom.xml:58-60`, `api-gateway/pom.xml:59-60`, `reporting-service/pom.xml:63-64`; `config-server/.../api-gateway.yml` (`otel.*.exporter: none`) | **Media** | Sin trazas del host real, el diagnóstico de lentitud depende solo de los logs | S | Bajo: activar el exportador o quitar el starter |
| **A-16** | Backend / recursos | Pool Hikari dimensionado para Neon (`maximum-pool-size: 6`, `minimum-idle: 0`) en una BD local | `territory-service/application.yml:20,27` y `reporting-service/application.yml:20,27` | **Media-Baja** | 12 conexiones Potenciales para ≤15 usuarios | S | Bajo: bajar a 3–4 por servicio |
| **A-17** | Frontend / deps | `zone.js` en `devDependencies` sin uso | `territory-frontend/package.json:68`; `angular.json` con `polyfills: []` | **Baja** | Dependencia muerta en el lockfile | S | Bajo |
| **A-18** | Infra / disponibilidad | **Los 5 servicios JVM y RabbitMQ no tienen política de reinicio**: solo `docker-lectura` y `postgres` la tienen (`unless-stopped`) | `docker-compose.yml:125` (docker-lectura), `docker-compose.yml:241` (postgres), `docker-compose.yml:261` (db-import = `no`); sin `restart:` en `:2,42,59,127,169,263` | **Alta** | En un VPS que se reinicia o que mata un contenedor por OOM, **solo Postgres y el proxy vuelven solos**: config-server, discovery, gateway, territory, reporting y RabbitMQ quedan caídos hasta un `docker compose up -d` manual | S | Bajo: `restart: unless-stopped` en los servicios que quedan |
| **A-19** | Seguridad / exposición | **RabbitMQ publica `5672` y `15672` en todas las interfaces del VPS** con credenciales `guest/guest`, mientras Postgres sí está limitado a loopback | `docker-compose.yml:266-268` (`"5672:5672"`, `"15672:15672"`, sin `127.0.0.1`) vs `docker-compose.yml:229-230` (`127.0.0.1:5432:5432`); credenciales en `docker-compose.yml:270-271` | **Alta** | La consola de administración de RabbitMQ queda **alcanzable desde internet** en un VPS público (RabbitMQ rechaza el login `guest` desde fuera por defecto, pero expone banner y superficie de ataque; ver H12). Con A-04 (quitar el broker) el problema desaparece entero | S (con A-04) | Bajo |
| **A-20** | Disponibilidad | **La instancia es de Oracle free-tier y puede ser reclamada en cualquier momento**; no hay runbook de reprovisión ni script de despliegue en el repo | `docs/adr/0012-respaldo-bdd-fuera-del-vps.md:10-11`; `.github/workflows/respaldo-bdd.yml:3`; `README.md:56,206-207` (despliegue manual `docker compose up -d`) | **Alta** | Si Oracle retira la máquina, la app (frontend en Vercel) queda sin backend hasta que alguien levante una instancia nueva y despliegue a mano | M | Bajo: documentar el procedimiento (reprovisión → `.env` → `docker compose up -d` → restaurar backup) |
| **A-21** | CPU / 1 vCPU | **Con 1 solo núcleo, la topología actual se vuelve inviable**: el arranque en cadena medido con `cpus: 1` es de **≈163 s** (2,1× vs 77 s multi-núcleo) y el gateway multiplica por **~8×** la latencia mediana del GeoJSON (**38,9 ms** vs **4,8 ms** directo), con picos de **4,3 s** | Réplica del VPS con `cpus: 1.0` en los 7 servicios (§2.10): arranques 9,6 + 13,2 + 46,6 + 58,1 + 35,4 s; gateway p50 38,9 ms / p95 132,3 ms / max 4.329,9 ms | **Alta** | En cada reinicio del VPS (o cuelgue por OOM, A-03/A-18) el backend queda **~2,7 min sin servicio** y sin nadie que lo levante; con 5 JVM + RabbitMQ compitiendo por 1 núcleo, la latencia se degrada de forma no lineal bajo carga | M | Alto: consolidar en 1 JVM (E-2) y levantar el stack con `restart: unless-stopped` (A-18) |

### 3.2 Frontend, PWA y rendimiento

| ID | Área | Problema | Evidencia | Severidad | Impacto esperado medible | Esfuerzo | Riesgo |
|---|---|---|---|---|---|---|---|
| **F-01** | Frontend / SSR | **SSR no aporta nada salvo `/login`**: el resto de rutas es `Client`, pero el build arrastra servidor Express 5 en el host débil | `territory-frontend/src/app/app.routes.server.ts` (solo `login` prerenderizado); `README.md:85,165,176,180`; `territory-frontend/vercel.json` (468 B) | **Media** | Un proceso Node extra en un host de 3,825 GiB; el LCP de `/login` (648–684 ms) no depende de SSR | M | Medio: cambiar el modo de render y revalidar |
| **F-02** | Frontend / bundle | Bundle inicial **374,21 kB** > budget de aviso 320 kB | `angular.json` (`maximumWarning: 320kB`); build medido | **Media** | ~54 kB por encima del umbral (no rompe CI: el límite de error es 600 kB) | M | Bajo: dividir `main`/`chunk` inicial |
| **F-03** | Frontend / tests | `mapa-vista.ts` y `editor-map.ts` **sin un solo test** y excluidos del coverage en Sonar | No existen `mapa-vista.spec.ts` / `editor-map.spec.ts`; `sonar-project.properties:26` los excluye; contradice `AGENTS.md` («testearlo con un fake map / un contexto 2D») | **Media** | Cambios en el dibujo del mapa sin red de seguridad | M | Bajo: tests de helpers puros (hay precedente: `core/map/captura.spec.ts`) |
| **F-04** | Frontend / capas | Import **feature → feature** (`admin` → `map`) | `territory-frontend/src/app/features/admin/pages/territorios/territorios.ts:16` (`import { TERRITORY_COLORS } from '../../../map/utils/territory-colors'`) | **Media-Baja** | Deuda de capa ya señalada en `AGENTS.md`; el siguiente que llegue lo agrava | S | Bajo: promover el helper a `core/` |
| **F-05** | Frontend / perf | El mapa descarga 228 KB **sin comprimir** en cada carga válida del service worker | §2.5; `ngsw-config.json:38-43` | **Alta** | 9,1 s de descarga a 200 kbps | S | Bajo (mismo PR que A-05) |
| **F-06** | Frontend / estado | `mapa.store.ts` y `mapa-vista.ts` concentran la lógica del mapa (≈430 líneas el segundo) | `territory-frontend/src/app/features/map/mapa.store.ts`, `.../mapa-vista.ts` | **Media** | Todo cambio en el mapa es riesgoso y poco testeable | M | Medio: extraer helpers puros, sin tocar geometría ni estados |

### 3.3 CI/CD, herramientas y documentación

| ID | Área | Problema | Evidencia | Severidad | Impacto esperado medible | Esfuerzo | Riesgo |
|---|---|---|---|---|---|---|---|
| **D-01** | Documentación | **Las métricas publicadas son falsas**: cobertura, umbrales, bundle y migraciones | `README.md:332` (60/58/55/50) y `docs/ai/metrics/build.md:53,58` (64,84 %) vs `vitest.config.ts:49-53` (80/78/76/70) y cobertura real 86,78 %; `docs/ai/metrics/build.md:39,45` (347,33 kB) vs 374,21 kB medidos; `README.md:248-249` dice reporting `V0–V9` y el repo llega a `V10` + `V1_1` | **Alta** | Decisiones de cobertura, presupuesto y migraciones tomadas sobre números que no existen | S | Bajo: regenerar desde el build real |
| **D-02** | Documentación | `AGENTS.md` pesa 43.999 B y mezcla reglas vigentes con historial y anécdotas; cita `publisher/`/`listener/` (no existen) y `openspec/specs/` (no existe) | `AGENTS.md` (161 líneas, 43.999 B) | **Media** | Contexto obsoleto que guía a la IA y a las personas | M | Bajo (fase 5 del encargo) |
| **D-03** | Documentación | `openspec/changes/harden-authorization-and-path-canonicalization/` está **100 % `[x]` sin archivar**; `CHANGES.md` (2026-11-10) desactualizado en la raíz | `openspec/changes/` (42 archivos en `openspec/`), `CHANGES.md` | **Media-Baja** | Ruido: cambios “pendientes” ya terminados | S | Bajo: archivar o borrar con lista previa |
| **D-04** | CI / seguridad | **OWASP dependency-check no bloquea**: `continue-on-error: true` | `.github/workflows/security.yml:35,48-49,52` | **Media** | CVEs altos no frenan el merge (Trivy/Semgrep sí bloquean) | S | Bajo: quitar `continue-on-error` y activar el cache del plugin |
| **D-05** | CI / coste | **SonarCloud re-ejecuta toda la suite** (frontend y backend) antes de analizar | `.github/workflows/sonarcloud.yml:66,83` | **Media** | ~264 s de CI duplicados por push | S | Bajo: reutilizar artefactos |
| **D-06** | CI / ruido | **27 PRs abiertos, 25 de Dependabot**, ninguno `mergeable_state: clean`; los más antiguos del 2026-09-07 (#52, #54, #55) | API de GitHub, 2026-12-13 | **Media** | Revisión humana sobre ruido; PRs de 3 meses sin movimiento | S | Bajo: triage y cierre masivo |
| **D-07** | Datos / continuidad | **Backups diarios sin ninguna restauración probada** | `.github/workflows/respaldo-bdd.yml` (cron `30 7 * * *`); `scripts/db/restaurar.sh` sin invocación en CI | **Media** | Un backup no restaurable es un backup inexistente | M | Bajo: drill mensual sobre una BD desechable |
| **D-08** | CI / permisos | El workflow `opencode` pide `id-token: write` | `.github/workflows/opencode.yml` | **Media-Baja** | Permisos excesivos para un workflow opcional de IA | S | Bajo: quitar el permiso o el workflow (fase 4) |
| **D-09** | Repo / higiene | `.gitignore` conserva rutas muertas (`predicador-frontend/`) y rastrea `opencode.json`/`skills-lock.json` | `.gitignore` (bloque “AI-generated scaffolding”) | **Baja** | Ruido y confusión de rutas | S | Bajo (fase 4) |
| **D-10** | CI | `docker.yml` construye **5 imágenes por push**; Dependabot limitado a 10×3 | `.github/workflows/docker.yml:27`, `.github/dependabot.yml:8-36` | **Baja** | Minutos de CI y de runner | S | Bajo |

---

## 4. Lo que **no** conviene tocar

| Elemento | Por qué no |
|---|---|
| **Migrar a Spring Modulith o a un monolito ahora** | El problema medido no es la latencia de las queries (1,2–2,7 ms) ni la concurrencia (p95 181 ms, 0 errores): es RAM sin topes, arranque en frío y un broker inútil. Una consolidación de 5 JVM a 1 es un proyecto de semanas con migración de datos, reescritura de despliegue y riesgo alto; el beneficio medible es ~443 MiB (config-server + discovery-server) y unos segundos de arranque. **Primero** A-03, A-04 y A-05; la consolidación se reevalúa con números, no antes. |
| **Activar virtual threads** | No hay saturación que lo justifique: 400 requests concurrentes sin errores y p95 de 181 ms. Virtual threads sin acotar el acceso a la BD pueden empeorar el caso real (15 usuarios, pool Hikari de 6). `spring.threads.virtual.enabled` queda como opción a medir, no como cambio. |
| **Subir los budgets de bundle** | El presupuesto de 320 kB es una alarma, no un error (600 kB es el límite de error). Subirlo esconde el problema; primero comprimir y medir el bundle inicial de nuevo. |
| **Tocar tipografía, zoom o tamaños táctiles** | Restricción explícita del encargo y de `AGENTS.md`: hay usuarios con baja visión. Ningún PR de esta auditoría lo modifica. |
| **Quitar la idempotencia de WhatsApp al sacar RabbitMQ** | La garantía de “no enviar dos veces” está en la tabla `whatsapp_delivery_idempotency` y en la cabecera `Idempotency-Key`. A-04 propone conservar ambas cosas; solo se elimina el broker. |
| **Reescribir `mapa.store.ts` en un PR grande** | Es el archivo con más riesgo de regresión visual (marcación, calles, colores). La vía correcta es extraer funciones puras ya testeadas (`core/map/lados.ts`, `features/map/utils/salida.ts`) y añadir tests, sin cambiar geometría ni estados en el mismo PR. |
| **Implementar multi-tenancy antes del monolito** | La meta es SaaS, así que el aislamiento por tenant **sí** está en el horizonte (fase E-3), pero sobre 5 microservicios con 2 historiales Flyway el costo se multiplica: `tenant_id` + RLS atraviesa gateway, territory, reporting, auth, backups y onboarding. La prerrequisición correcta es **un backend con un solo historial Flyway** (monolito modular, E-2). |
| **Subir `@analogjs/vite-plugin-angular` a 2.9.x** | `AGENTS.md` documenta 4/10 corridas intermitentes rojas con 2.9.x frente a 0/7 con 2.8.1. No es un cambio de auditoría. |
| **Borrar `docs/ai` o `AGENTS.md` en bloque** | Son la fuente de varias reglas vigentes (trampas de tests, Flyway, PostGIS, CSRF). La fase 4/5 exige migrar contenido a `CLAUDE.md`/ADR y **mostrar la lista antes de borrar** (S2). |
| **Activar el perfil `observability` en producción** | Levaría 4 contenedores más (Jaeger, Prometheus, Grafana, collector) en un host de 3,8 GiB. El camino barato es exportar logs con nivel y medir. |

---

## 5. Hipótesis sin verificar (con el comando que las confirmaría)

| # | Hipótesis | Cómo confirmarla |
|---|---|---|
| H1 | El `Cache-Control` no sale porque el guard `isCommitted()` de `CacheHeadersFilter.java:41` ya ve la respuesta confirmada cuando corre `beforeCommit` | Añadir un test de integración del gateway que afirme la cabecera, o registrar en `beforeCommit` el valor de `isCommitted()` y observar el log |
| H2 | La lentitud que reporta el usuario es **OOM o reinicio del host**, no consultas lentas | En el VPS: `docker stats` durante el uso y `journalctl -k \| grep -iE 'oom\|killed process'` en el reinicio; comparar con `free -m` y `dmesg -T \| tail` |
| H3 | El INP real en el mapa es alto (interacciones de marcado y zoom) | Instrumentar con Web Vitals en un dispositivo real (el RUM ya existe: `core/services/rum.ts`) y leer `POST /api/v1/rum` en producción |
| H4 | El pico de 492 MiB de RabbitMQ se repite en cada arranque en frío | Tres arranques seguidos con `docker stats --no-stream` muestreando durante los primeros 60 s |
| H5 | El GeoJSON real pesa más que los 227.941 B medidos (800 manzanas sintéticas) | En la BD real: `SELECT count(*) FROM manzanas_territorio;` y `SELECT pg_size_pretty(pg_total_relation_size('mananzas_territorio'));` + `curl -s -o /dev/null -w '%{size_download}\n' https://<host>/api/v1/territories/all/geojson` |
| H6 | Las “118 ramas” de la auditoría previa no son verificables con la primera página de la API | Recorrer `GET /branches?per_page=100` paginando con el header `Link` hasta el final y contar |
| H7 | Los 25 PRs de Dependabot son seguros de fusionar | `gh pr checks <n>` + `mvn -Pcoverage verify` + `pnpm audit --prod --audit-level=high`; hoy ninguno reporta `mergeable_state: clean` |
| H8 | El arranque de 77 s se nota más en el VPS que en local (disco lento) | Cronometrar `docker compose up -d` en el VPS real y comparar con §2.2 |
| H9 | La verdad oficial sobre ergonomía de contenedores/CDS en Java 25 sigue sin confirmar (la fuente consultada quedó con confianza 0,30 “unclear”) | Consultar la documentación oficial de Java 25 (`docs.oracle.com/en/java/javase/25/`) y `java -Xshare:on -XX:+UseAppCDS` con medición de RSS |
| H10 | **La RAM del VPS es 6 GB y tiene 1 núcleo** (dato del usuario) → el techo de heap de las 5 JVM (125 % = 7,5 GiB) supera la RAM total: el OOM es probable, no hipotético | Confirmar con `free -h; nproc; swapon --show; df -h` en el VPS, o Resumen → «Sistema» (`EstadoSistema.java:150-151`) |
| H11 | **El OOM killer es lo que provoca la lentitud** que reportan los usuarios | `journalctl -k \| grep -iE 'oom\|killed process'` en el VPS, y `dmesg -T \| tail -50` |
| H12 | La caída de `guest/guest` en RabbitMQ desde internet se debe a la restricción de RabbitMQ a localhost (no a un firewall) | `ss -ltnp \| grep -E '5672\|15672'` y `sudo nft list ruleset \| grep 5672` en el VPS; probar `nc -vz <ip-vps> 15672` |
| H13 | La latencia real del teléfono incluye un tramo **Vercel → VPS** no medido | Medir desde el teléfono con el RUM ya implementado (`core/services/rum.ts`) o con `curl -w '%{time_total}' https://<dominio>/api/v1/reports/public/estado` desde una red 4G |
| H14 | El arranque con **1 vCPU real** en el VPS será igual de malo que la réplica con `cpus: 1` (≈163 s, picos de 4,3 s) | En el VPS: `time docker compose up -d` y revisar los `Started … in … seconds` de los 5 servicios; `docker stats --no-stream` durante 10 minutos de uso real |
| H15 | Cuántos tenants (congregaciones) caben en 1 vCPU con el monolito modular | Prueba de carga en el VPS con el stack real: `k6` o `tests/load/api-gateway.js` con 2, 5 y 10 usuarios concurrentes por tenant, registrando p95 y errores; el criterio es p95 < 300 ms y 0 errores con 20 usuarios totales |
| H16 | Si el VPS tiene swap o no (afecta la reacción ante presión de RAM) | `swapon --show; free -h` en el VPS |

---

## 6. Comparación con la auditoría anterior (`docs/auditoria-tecnica-2026-12-02.md`)

| Hallazgo previo | Estado real | Evidencia |
|---|---|---|
| 5 JVM sin `-Xmx`/`mem_limit`/`cpus` | **Pendiente**, y ahora **cuantificado**: techo de 980 MiB por JVM | §2.1 |
| 8 contenedores en runtime para 15 usuarios | **Pendiente**: 1,56 GiB en reposo medidos | §2.1 |
| RabbitMQ provisionado sin consumidor | **Pendiente pero mal diagnosticado**: existe un bean `RabbitTemplate` sin uso (`RabbitMQConfig.java:24-26`); el impacto real es de **arranque** (`UnknownHostException: rabbitmq`), no de cola ociosa | A-04 |
| Flyway V3 de territorio aplicada y ausente del repo | **Pendiente** (y se agrega un problema más grave: A-01) | A-01, A-02 |
| Auth HMAC propia, sin CSP | **Pendiente** (decisión deliberada, documentada en `SecurityHeadersFilter.java:14-16`) | — |
| Sin multi-tenancy | **Pendiente**, pero **ahora es objetivo de producto** (SaaS): pasa a ser la fase E-3, con el monolito modular (E-2) como prerrequisito | §7 Fase E |
| Dos historiales Flyway sobre la misma BD | **Pendiente**, pero la auditoría previa no detectó que **rompe el despliegue en frío** | A-01 |
| Gate JaCoCo 40 % | **Pendiente**: los 6 IT se saltan en silencio | A-13 |
| Focos de complejidad (`mapa.store`, `mapa-vista`, `territorios`) | **Pendiente** (las cifras de líneas no se re-verificaron; sí se verificó la ausencia de tests) | F-03, F-06 |
| Pool Hikari para Neon | **Pendiente** | A-16 |
| SSR sin retorno | **Pendiente**, con corrección: `territory-frontend/vercel.json` **sí existe** (468 B) y solo `/login` prerenderiza | F-01 |
| SW cachea APIs autenticadas sin purgar en logout | **Pendiente, con dato corregido**: la estrategia es `freshness` (7 d para territorios, 30 m para APIs), no `performance`/1 h | A-08, A-09 |
| Bundle 347,33 kB > 320 kB | **Pendiente con cifra actualizada**: 374,21 kB raw / 105,83 kB transfer | F-02 |
| Cobertura 64,84 % | **Superada**: 86,78 % statements / 78,94 % branches / 85,01 % functions / 88,12 % lines; umbrales reales 80/78/76/70 | D-01 |
| `zone.js` sin uso | **Pendiente** | A-17 |
| CI PostGIS 16-3.4 vs producción 18-3.6 | **Pendiente** | A-12 |
| SonarCloud repite los tests | **Pendiente** | D-05 |
| OWASP dependency-check no bloquea | **Pendiente** | D-04 |
| Backups sin drill de restauración | **Pendiente** | D-07 |
| Suites k6/traza sin correr en CI | **Pendiente**: `k6` no está instalado ni en CI; la auditoría actual midió carga con ráfagas de `curl` | §2.4 |
| 27 PRs / 118 ramas | **27 PRs confirmados** por API (25 Dependabot, 2 humanos, ninguno `clean`); **“118 ramas” sigue sin verificar** (la API entrega 100 por página) | D-06, H6 |
| 541 tests backend | **No verificable** aquí: sin `mvn` en el `PATH` | H7 |
| `AGENTS.md` con afirmaciones falsas | **Pendiente**: 43.999 B, cita rutas inexistentes | D-02 |
| `docs/ai` con métricas obsoletas | **Pendiente** | D-01 |
| `openspec/` con cambio 100 % `[x]` y `CHANGES.md` obsoleto | **Pendiente** | D-03 |
| Agentes Copilot obsoletos (Leaflet) | **Resuelto**: `territory-frontend/.github/agents/*.agent.md` ya no existen | — |
| `opencode.json` / `skills-lock.json` sin uso | **Parcialmente resuelto**: `opencode.json` y `skills-lock.json` ya no están; el workflow `.github/workflows/opencode.yml` **sigue** | D-08, D-09 |

| Consolidación a monolito modular | **Coincide en destino, difiere en momento y alcance**: la previa ya lo ponía como **Fase 3**, “después de estabilizar y limpiar” (`docs/auditoria-tecnica-2026-12-02.md:201`), no como siguiente paso. Sus números eran **estimaciones** (“hipótesis calculada, no medida”, `:193`); los míos son mediciones | §7 Fase E |

**Corrección de la auditoría anterior:** este informe **no** da por inexistente `vercel.json`; verificado en `territory-frontend/vercel.json` (468 B).

---

## 7. Plan por fases (PRs pequeños, reversibles, ordenados por impacto/esfuerzo)

> Ningún PR de este plan está autorizado todavía. Requiere la aprobación humana de este informe (fase 3 → T6 del encargo). Cada PR se despliega y se revierte por separado.

### Fase A — Despliegue y estabilidad (1 día, riesgo de datos controlado)

| PR | Alcance | Reversibilidad | Verificación |
|---|---|---|---|
| **PR-1** | Topes de recursos: `mem_limit`, `cpus` y `JAVA_TOOL_OPTIONS=-Xmx384m -XX:MaxRAMPercentage=50` por servicio, **más `restart: unless-stopped` en los 5 servicios JVM** (hoy solo lo tienen `postgres` y `docker-lectura`) | Revert del compose | `docker stats` → suma en reposo < 1 GiB; arranque completo < 90 s; `docker kill` un servicio y comprobar que vuelve solo |
| **PR-2** | Separar esquemas Flyway: `flyway.schemas=territory\|reporting` + esquemas en el JDBC + `currentSchema` por servicio; documentar el procedure de migración de datos | **Requiere dump previo y script de copia reversible** | Instalación en limpio: ambos servicios `healthy` con `mvn verify -Pcoverage -Ddocker.available=true` |
| **PR-3** | Versionar la `V3__add_s2_dissolved_and_meta` de territory (idempotente) y documentar el procedimiento de reconciliación | Revert si el checksum no coincide | Arranque de `territory-service` contra una BD con V3 aplicada |

### Fase B — 4G y caché (1 día, riesgo bajo)

| PR | Alcance | Reversibilidad | Verificación |
|---|---|---|---|
| **PR-4** | Compresión HTTP en el gateway (gzip/Brotli para `application/json` y `text/*`) | Flag de configuración | `curl -H 'Accept-Encoding: gzip'` → `Content-Encoding: gzip` y tamaño ≤ 20 % del crudo; replay del Playwright 4G |
| **PR-5** | Corregir `Cache-Control` (moverlo a un filtro previo al commit) y `Content-Type: application/json` del GeoJSON; bajar `territory-geo` de 7 d a minutos | Revert | Test de integración que afirme `Cache-Control: max-age=300` |

### Fase C — Recursos y mensajes (2–3 días, riesgo medio)

| PR | Alcance | Reversibilidad | Verificación |
|---|---|---|---|
| **PR-6** | Quitar RabbitMQ: `spring-boot-starter-amqp`, `RabbitMQConfig`, servicio y `depends_on` del compose; **conservar** la tabla de idempotencia y la cabecera `Idempotency-Key` | Revert del PR; el broker puede volver a levantarse | `reporting-service` arranca sin broker; envío de WhatsApp con reintento devuelve el mismo resultado (idempotencia) |
| **PR-7** | Hikari a 3–4 conexiones por servicio; `spring.main.lazy-initialization=true` en discovery/config (verificado en documentación oficial) | Flag por servicio | `docker stats` → menor memoria en reposo; p95 de `/reports/public/estado` sin empeorar |
| **PR-8** | Purga de Cache Storage en `logout()` y exclusión de endpoints autenticados del `dataGroup` `api-fresh` | Revert | Test: tras logout, `caches` no contiene respuestas de `/api/v1/reports/**` |

### Fase D — Calidad y documentación (2 días, riesgo bajo)

| PR | Alcance | Verificación |
|---|---|---|
| **PR-9** | Regenerar las métricas reales en `README.md` y `docs/ai/metrics/*` (cobertura, bundle, migraciones) y corregir `AGENTS.md` (fase 5 del encargo, <150 líneas en `CLAUDE.md`) | Diff legible; cifras = salida del build |
| **PR-10** | Tests de los helpers de mapa (fake map / contexto 2D) y retirada de las exclusiones de `sonar-project.properties:26` | `pnpm test -- --run --coverage` + gate de Sonar |
| **PR-11** | Limpieza de configuración de IA (fase 4 del encargo) **con lista previa mostrada y aprobada** | `git diff --stat` = solo lo listado |
| **PR-12** | Archivar `openspec/changes/*` completado, decidir `CHANGES.md`, alinear PostGIS de CI a 18, quitar `continue-on-error` del dependency-check, reutilizar artefactos en SonarCloud, triage de los 27 PRs | CI verde en los dos stacks |

### Fase E — Ruta al SaaS (monolito modular → multi-tenant)

**Con los números reales del VPS (6 GB de RAM, 1 vCPU, 29 GB de disco) y la meta declarada de convertir el proyecto en SaaS, esta fase deja de ser “decisiones de arquitectura” y pasa a ser parte del camino de producto.** El orden queda: **E-1 (borrar lo que sobra) → E-2 (monolito modular) → E-3 (aislamiento por tenant + billing)**.

#### E.1/E.2 Monolito modular: qué dicen las auditorías previas y qué cambia con las mediciones

La auditoría de 2026-12-02 ya recomendaba el monolito modular, pero **como Fase 3** de cuatro fases, después de “estabilizar el servidor” y “limpiar repo y GitHub” (`docs/auditoria-tecnica-2026-12-02.md:201`). Su diagnóstico del problema era correcto: «el problema real no es “microservicios vs monolito” sino que hoy cada proceso paga JVM + heap sin límite» (`:175`). La diferencia con este informe no es de dirección, es de **números y de alcance**:

| Afirmación previa | Previo (estimado) | Medido en esta auditoría | Efecto en la decisión |
|---|---|---|---|
| Consumo de las 5 JVM | “5 GB con 4 GB de RAM” / “10 GB con 8 GB” (`:193`, techo de heap) | En reposo, 5 JVM = **1.334 MiB** (201,7 + 241,1 + 237,8 + 316,2 + 337,6); el techo de 125 % de la RAM es real, el consumo **no** | El beneficio RAM del monolito es de ~**800 MiB**, no de GB: la premisa “OOM seguro” dependía de la RAM real del VPS (H10) |
| Borrar config-server + discovery-server | Incluido en la Fase 3 | **442,8 MiB** en reposo y **28,7 s** de arranque medidos | **No requiere monolito**: son borrados independientes y reversibles (PR-7) |
| Borrar RabbitMQ | Incluido en la Fase 3 | **492,7 MiB** y 148,69 % de CPU en arranque frío; con 1 vCPU, detenerlo mejoró el gateway **×2–×4×** (§2.10) | Igual: no requiere monolito (PR-6) |
| Gateway embebido o nginx (`:177`) | Una línea | El gateway es **WebFlux/Netty** y los servicios son **servlet**; además emite y rota la cookie CSRF (`CsrfProtectionFilter.java:45-47`), aplica *rate limit* (Bucket4j) y *fallbacks* | Es el **costo real** del monolito: elegir un stack, migrar CSRF/rate-limit/fallbacks y rehacer el ruteo con `lb://` |
| Un solo historial Flyway (`:178`) | Incluido | A-01: hoy **el despliegue en frío está roto** | Punto **fuerte** del monolito: un solo historial resuelve A-01 mejor que separar esquemas (PR-2) |
| SPA estática en vez de SSR | Incluido en la Fase 2 | Solo `/login` prerenderiza; F-01 | Independiente del monolito (PR de frontend) |
| Multi-tenant con `tenant_id` + RLS | Fase 4 | **Ahora es objetivo de producto** (SaaS), pero sobre 5 microservicios con 2 historiales Flyway el costo se multiplica | **E-3**, y solo **después** de E-2 |

**Dato de contexto que ninguna auditoría anterior recogió:** **no existe ningún ADR que decida la topología de microservicios**. Los 22 ADRs cubren mapas (0001, 0002, 0010), pools (0003), CI (0004), gateway (0005), base (0006), panel (0007), el visor (0009), S-13 (0011), backups (0012), WhatsApp (0013–0016), doc de IA (0017) y reportes (0018, 0021, 0022): ninguno documenta «elegimos 5 servicios + Eureka + Config Server». Consolidar, por tanto, **no deja atrás una decisión registrada que haya que justificar**: se escribe un ADR nuevo (que hoy no existe) y se retira la topología sin contradecir un ADR previo.

**Camino recomendado, en dos pasos y con el criterio numérico explícito**

| Paso | Qué hace | Beneficio medido | Reversibilidad | Coste |
|---|---|---|---|---|
| **E-1 (sin reescritura)** | PR-6 (RabbitMQ) + PR-7 (config-server y discovery-server fuera; el gateway pasa a `uri:` directo en vez de `lb://`) + PR-1 (topes y `restart`) | **8 → 4 contenedores**; RAM en reposo 1,56 GiB → **~0,8 GiB**; arranque ≈77 s → **~45 s**; un solo despliegue real | PR por PR, con `git revert` | S/M |
| **E-2 (con reescritura)** | Fusionar gateway + territory + reporting en **una** app Spring Boot con módulos (Spring Modulith **2.1.3**, el que encaja con Boot 4.1.x; `ApplicationModules.verify()`), migrando CSRF/rate-limit/fallbacks y dejando **un solo historial Flyway** | −1 JVM más (≈−300 MiB), **A-01 resuelto de raíz**, 1 unidad de despliegue, 1 proceso que reiniciar | Rama propia, no se fusiona hasta que A–D estén en producción | L (20–30 días-persona, la estimación de la previa) |

**Criterio de decisión (resuelto con los números reales del VPS)**
- El VPS tiene **6 GB de RAM y 1 vCPU** (dato del usuario; H10). Con 5 JVM, el techo de heap es el **125 % de la RAM = 7,5 GiB** → **el OOM deja de ser hipotético**: es el estado actual. Y con un solo núcleo, RabbitMQ (148,69 % de CPU medido) compite directamente con la app.
- → **E-2 entra en el plan** (no es opcional): no por rendimiento de queries (1,2–2,7 ms) sino por **RAM, CPU, unidades de despliegue y factibilidad del aislamiento por tenant**.
- **E-1 va igual primero**: captura ~80 % del beneficio medido **sin reescribir una línea de negocio**, y deja el terreno listo para que E-2 sea un diff acotado (mover código, no reescribirlo).

#### E.3 Ruta SaaS (3 etapas, criterios de aceptación medibles)

| Etapa | Qué entra | Aislamiento | Criterio de aceptación |
|---|---|---|---|
| **E-2 — Monolito modular** | Una app Spring Boot con módulos `territory`, `reporting`, `auth`, `common`; `ApplicationModules.verify()` como red de seguridad; gateway embebido o nginx; **un solo historial Flyway** | Un solo esquema, un solo proceso, un solo despliegue | 1 JVM en el VPS; RAM en reposo del stack ≤ 1,2 GiB; **arranque completo < 60 s** (hoy: ≈163 s con 1 vCPU, §2.10); A-01 y A-18 resueltos de raíz |
| **E-3a — `tenant_id` + RLS** | `tenant_id` en todas las tablas de negocio + backfill de la congregación actual; políticas RLS por tenant; sesión ligada al tenant | **Esquema compartido + RLS** (no base por tenant: cada Postgres adicional cuesta ≥ 74 MiB medidos y el free tier da 1 instancia) | Test que prueba que un tenant no lee datos de otro; `EXPLAIN` sin fuga entre tenants |
| **E-3b — Producto SaaS** | Onboarding de tenant, billing (Stripe), métricas por tenant, backups y restore drill por tenant, límites por tenant (usuarios,olume) | Identidad y cobro por tenant | Restore drill automatizado que restaura un tenant concreto |

**Economía por tenant en este hardware (por qué el monolito es la forma correcta de escalar aquí)**
- El límite **no es la RAM, es el único núcleo**: 6 GB bastan para muchas congregaciones en esquema compartido (Postgres medido en 73,88 MiB en reposo + 1 JVM), pero 1 vCPU se satura con pocas peticiones simultáneas.
- Por eso, en el SaaS cada tenant debe costar **filas, no procesos**: 5 JVM por tenant (o por grupo de tenants) multiplica el coste de RAM y CPU por el número de tenants, y con el free tier de Oracle (1 instancia) no hay margen.
- Consecuencias de diseño que ya se pueden anticipar: el envío de WhatsApp **no puede ser síncrono en el request** (de ahí el outbox en base de datos en lugar de RabbitMQ, PR-6), la caché Caffeine del GeoJSON debe servir a todos los tenants (hoy es por instancia, sin `tenant_id`), y el RUM debe segmentar por tenant.
- La sesión actual ya es **stateless** (cookie HMAC firmada, `SessionTokenService`), lo cual permite escalar horizontalmente el monolito (varias VMs detrás de un balanceador) sin rehacer auth: es una ventaja que conviene preservar en E-2.

**Qué NO hay que hacer para llegar al SaaS**: multi-tenant sobre la topología actual (5 servicios, 2 historiales Flyway, `SecurityRules` repartidas en tres listas) y sin el monolito. Cada etapa de E-3 toca gateway, territory, reporting, auth, backups y onboarding: con un backend y un historial, es trabajo acotado; con 5 servicios, es trabajo multiplicado.

#### E.2 Arquitectura objetivo: no es “Clean Architecture”, es monolito modular con verificación de límites

**Lo que hay hoy** es una **arquitectura por capas técnicas** (`controller → service → repository → model + dto`), empaquetada por *tipo* dentro de cada microservicio (lo describe `AGENTS.md` §Backend Conventions). Eso **no es Clean Architecture**: no hay inversión de dependencias, el modelo de dominio está atado a JPA y los `service` dependen del framework. Es un patrón correcto y probado para este tamaño — el problema no es el patrón, es que está duplicado en 5 procesos con 2 historiales de base de datos.

**Lo que se propone** es un **monolito modular, organizado por feature (vertical slices)**, no por capa:

```
com.predicador
├── shared/        kernel mínimo: contexto de tenant, errores, seguridad,-clock, phone
├── territory/     módulos: manzanas · lados · territorio · estados públicos
├── reporting/     módulos: reportes · ciclos · salidas · whatsapp · configuración
└── auth/          módulos: sesiones · encargados · registro · administración
```

Reglas que se hacen **verificables por máquina**, no por convención:
- Cada módulo expone una **API pública** (`…territory.api`) y su interior es privado: `ApplicationModules.verify()` falla el build si un módulo importa el interior de otro. Hoy esa frontera solo existe en el `.gitignore` de la cabeza (`AGENTS.md`).
- **Ningún import de feature a feature** en el frontend (elimina F-04 con una regla de lint, no con una nota).
- Un **único historial de migraciones** y un único esquema por base (elimina A-01 por construcción, no por configuración).
- El **contexto de tenant** entra por un filtro (`TenantContext`) que resuelve el tenant una vez por request y lo fija en la transacción (`SET LOCAL app.tenant_id`); la RLS de PostgreSQL es la **red de seguridad** para que ninguna consulta se escape sin filtro. La regla es: **el `tenant_id` no se escribe a mano en cada repositorio** (eso se olvida en el segundo CRUD nuevo); lo impone la base.

**¿Clean Architecture, entonces? No, y deliberadamente.** Se adopta **lo que aporta** y se descarta **el ceremony**:

| Principio de Clean Architecture | ¿Se adopta? | Motivo en este repo |
|---|---|---|
| Dominio sin framework (entidades sin anotaciones JPA) | **Sí, en las reglas de negocio** (`Ciclo`, `Salida`, `EstadoTerritorio`): sin setters públicos, invariantes en el constructor, `ProblemDetail` en los bordes | Hoy las reglas están pegadas a los servicios y a la base; es donde aparecen los bugs de ciclo/estado |
| Inversión de dependencias en los bordes externos | **Sí**: WhatsApp (Graph API), Docker (`docker-lectura`), backups, email → puerto + adaptador | Son integraciones que van a cambiar (Meta v21→v22, backups a S3) y a testear sin red |
| Casos de uso explícitos | **Sí, en las operaciones de negocio** (cerrar ciclo, registrar salida, enviar resumen): un caso de uso = una transacción | El negocio ya vive en `service`; se le da nombre y frontera, no se le agrega una capa |
| Separación estricta `domain/` + `application/` + `adapters/` en **todos** los módulos | **No** | Doble capa de DTOs, mappers y tests de mocks sin valor en un dominio de reportes/manzanas |
| Repositorios abstractos + mappers para todo | **No** | El 80 % del CRUD es directo; la abstracción se paga solo en el borde externo |
| feature-first / vertical slices | **Sí** | Es lo que hace que “un congregación” y “un mapa” no se mezclen al crecer a multi-tenant |

**Nombre correcto de la arquitectura objetivo:** *modular monolith, feature-first, con ports & adapters selectivos en los bordes y verificación automática de módulos*. Es la forma que hoy recomienda Spring para un backend que va a crecer por dominios, y encaja con el hardware: 1 proceso = 1 JVM = 1 unidad de despliegue.

**Lo que esto NO resuelve** (y sigue en el plan): la latencia en 4G (compresión), la caché (headers + SW), la caída del host (topes + `restart`) y el aislamiento por tenant (RLS). La arquitectura organiza el código; el rendimiento lo arreglan las mediciones de §2.

#### E.3 ¿Las soluciones del plan están en la práctica vigente? (verificado contra los artefactos 4.1.1 del repo)

**Cómo se verificó**: (a) **propiedades de configuración leídas de los 57 jars de Spring Boot 4.1.1** del `~/.m2` del propio repo (1.536 propiedades en `META-INF/spring-configuration-metadata.json`) → evidencia de primera mano, no de documentación de otra versión; (b) **Maven Central** para el emparejamiento de versiones de Spring Modulith; (c) documentación oficial (Spring, Redgate/Flyway, Docker, Oracle JDK, PostgreSQL) para lo que no vive en un artefacto. Las fuentes web de Spring son de la línea **3.x**, así que toda propiedad citada se revalidó contra los metadatos de 4.1.1.

| Solución del plan | ¿Práctica vigente? | Mecanismo exacto (verificado en 4.1.1) | Caveat para 1 vCPU |
|---|---|---|---|
| Límites de memoria/CPU por contenedor | **Sí** | Compose v2: `deploy.resources.limits.memory` / `.cpus` (`mem_limit`/`cpus` son sintaxis v1 heredada); `restart: unless-stopped`; `healthcheck` + `depends_on.condition: service_healthy` | `cpus: '0.50'` no evita el thrashing: con 1 núcleo hay que **repartir**, no limitar a medias |
| Heap de la JVM en contenedor | **Sí, con matiz** | `-XX:MaxRAMPercentage` leyendo el cgroup (`UseContainerSupport` por defecto) **en lugar de** `-Xmx` fijo, que ignora el límite de Docker | Default 25 % del límite: con 5 JVM y 6 GB el techo es 125 % → bajar a **10–15 % por contenedor** + límite de memoria |
| Compresión HTTP | **Sí, y en gzip** | `server.compression.enabled` (default `false`), `.mime-types` (default ya incluye `application/json`), `.min-response-size` (default `2KB`) | **No existe property de Brotli en Spring Boot**: Brotli solo pre-comprimido o en proxy. En 1 vCPU, gzip es el equilibrio; comprimir 228 kB cuesta CPU que el 1 núcleo no tiene de sobra |
| Caché HTTP | **Sí** | `spring.web.resources.cache.cachecontrol.max-age` / `.cache-public` / `.no-store`; `CacheControl` y `WebContentGenerator` para `ETag`/`If-None-Match` → 304 | ETag/304 ahorran ancho de banda, no CPU: es la palanca correcta para 4G |
| Flyway | **Sí, con matiz** | `spring.flyway.schemas`, `.default-schema`, `.create-schemas`, `.baseline-on-migrate`, `.baseline-version` (default `1`) | Regla vigente: **un esquema + un historial por servicio**, nunca un historial compartido. Si se mantiene microservicios → esquemas separados; con el monolito → un único historial |
| Spring Modulith | **Sí** | `ApplicationModules.of(App.class).verify()` (DAG sin ciclos); `@ApplicationModuleListener` (eventos con soporte JDBC en la misma transacción); `spring-modulith-starter-test` + `@Modulithic` | **Pin de versión obligatorio**: Modulith **2.1.3** → Spring Boot **4.1.3** (compatible con el 4.1.1 del repo); Modulith **2.2.0** → Boot **4.2.0** (exige subir Boot en el mismo PR) |
| Virtual threads | **Sí, con matiz** | `spring.threads.virtual.enabled` (default `false`), `Threading.VIRTUAL` | No añaden CPU: sirven para I/O bloqueante (WhatsApp), no para CPU-bound; el JDBC bloqueante puede fijar carrier threads → pool Hikari dimensionado (`spring.datasource.hikari.maximum-pool-size`) |
| Arranque más liviano | **Sí, con matiz** | `spring.main.lazy-initialization` (default `false`) | **`spring.main.module-path` no existe en Spring Boot**: no inventar esa property. `jlink` es una herramienta de Oracle externa a Spring, y retrasa el coste del arranque a la primera petición |
| RLS multi-tenant | **Sí** | `ENABLE/FORCE ROW LEVEL SECURITY` + `CREATE POLICY … USING (tenant_id = current_setting('app.tenant_id', true))` + `SET LOCAL app.tenant_id` **por transacción** | `SET` de sesión filtra el tenant entre peticiones del pool; políticas sin subconsultas (coste por fila en 1 vCPU) |
| Outbox transaccional | **Sí, con matiz** | Tabla `outbox` escrita en la misma transacción + *polling publisher* o *transaction log tailing* (`LISTEN`/`pg_notify`) | Aquí no se “migra de RabbitMQ a outbox”: **no se introduce otro sistema de mensajería**. El flujo real va por `RestClient` a Meta (A-04), así que la cola pendiente es el **envío asíncrono**, y un scheduler con polling espaciado basta |
| webmvc + webflux en un mismo servicio | **Desaconsejada** | Spring recomienda elegir **un** stack por aplicación (MVC para la mayoría, WebFlux para E/S no bloqueante) | El gateway es WebFlux y los servicios son servlet: al fundirlos, el gateway **no** se embebide tal cual → la opción simple es **nginx delante** (y esa es la línea de la auditoría previa) |

**Cinco puntos donde la práctica vigente difiere de la solución “estándar” sin verificar** (el errorTypical que repetiría cualquiera que aplique estas recetas de memoria):
1. `-Xmx` fijo en un contenedor con límite → ignora el cgroup y provoca OOM kill o subaprovechamiento; lo oficial es `MaxRAMPercentage` **acotado por contenedor**.
2. “Meter Brotli porque comprime más” → en Spring Boot no hay property de Brotli y la compresión dinámica es cara: en 1 vCPU, gzip con umbral de 2 KB.
3. `spring.main.module-path` → no existe; la property real es `spring.main.lazy-initialization`.
4. “Una herramienta de migraciones para toda la base” → lo oficial es un esquema con su propio `flyway_schema_history` por servicio, sin historial compartido.
5. “Activar virtual threads y listo” → con JDBC bloqueante pueden fijarse carrier threads y anular la ganancia; en 1 vCPU no son el cuello de botella.

**Antes de decidir E-2, un spike medido (no estimado)**: 2 horas para levantar **una** JVM que sirva los módulos `territory` y `reporting` (sin gateway embebido todavía) y medir RAM en reposo, heap, arranque y p95 de `/reports/public/estado`. Convierte la estimación de 20–30 días-persona en un número verificado, como exige el criterio de este encargo.

---

## 8. Cómo reproducir la línea base

```bash
# 1) Stack efímero aislado (NO toca el stack real: proyecto, puertos y contenedores propios)
export DB_PASSWORD='audit-db-password' \
  SESSION_SECRET='0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' \
  ADMIN_USERNAME='audit-admin' ADMIN_PASSWORD='audit-only' \
  ADMIN_PASSWORD_BCRYPT='$2y$10$Ytj0HG1dxG9SrVjM4j6HOuoS8JL1uY8ezu7QbHWRteu3ENzIkaO3u'
docker compose -p predicador-audit -f docker-compose.yml -f /tmp/predicador-audit-compose.yml up -d

# 2) Recursos y arranque
docker stats --no-stream
docker logs audit-territory-service | grep 'Started .* in'

# 3) Heap por defecto de la imagen de producción
docker run --rm --entrypoint java predicador-audit-territory-service:latest \
  -XX:+PrintFlagsFinal -version | grep -E 'MaxHeapSize|MaxRAMPercentage'

# 4) Latencias gateway vs servicio directo (mismo cliente)
curl -s -o /dev/null -w '%{http_code} %{time_total}\n' http://127.0.0.1:18080/api/v1/territories/all/geojson
curl -s -o /dev/null -w '%{http_code} %{time_total}\n' http://127.0.0.1:18081/api/v1/territories/all/geojson

# 5) Compresión ausente + cabecera ausente
curl -s -D - -o /dev/null http://127.0.0.1:18080/api/v1/territories/all/geojson | grep -iE 'content-encoding|cache-control'

# 6) Consultas
docker exec -i audit-postgres psql -U predicador -d predicador \
  -c "EXPLAIN (ANALYZE, BUFFERS) SELECT DISTINCT ON (territorio_numero) ... ORDER BY territorio_numero, fecha DESC NULLS LAST, id DESC;"

# 7) Limpieza (no toca otros proyectos)
docker compose -p predicador-audit -f docker-compose.yml -f /tmp/predicador-audit-compose.yml down --volumes --remove-orphans
```

**Limitaciones declaradas de esta línea base**
- Datos **sintéticos** (800 manzanas, 3.000 reportes): las consultas están optimizadas para tablas vacías o pequeñas; con datos reales el planner puede cambiar de plan (ver H5).
- Se midió en Docker Desktop con **3,825 GiB** de RAM, **no en el VPS de Oracle**; §2.9 separa qué cifras se transfieren y cuáles no (H8, H10, H11).
- **No se ejecutó `mvn verify -Pcoverage`**: no hay `mvn` en el `PATH` de este entorno; los tests de backend no fueron re-ejecutados (H7).
- **No se ejecutó k6**: no está instalado; la carga se simuló con ráfagas concurrentes de `curl` (400 requests a 20 simultáneos, 0 errores).
- El LCP/CLS se midió en `/login` (única ruta prerenderizada); **no** se midió el mapa real (H3).
- El stack efímero y sus volúmenes fueron eliminados al terminar; los contenedores de otros proyectos del equipo quedaron intactos.
