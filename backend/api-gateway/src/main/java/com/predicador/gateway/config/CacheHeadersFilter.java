package com.predicador.gateway.config;

import org.springframework.core.Ordered;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Mono;

import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Adds Cache-Control headers to territory read endpoints.
 *
 * <p>Replaces the {@code setResponseHeader} route filters that caused
 * {@code UnsupportedOperationException} when the circuit breaker fallback
 * committed the response before the header filter ran. Uses
 * {@code beforeCommit()} so headers are only set if the response reaches
 * the commit phase normally (i.e. not already committed by a fallback).</p>
 *
 * <p>La cabecera solo se escribe en respuestas 2xx: un 503 del fallback no
 * puede quedar cacheado por el navegador ni por el service worker, o el panel
 * seguiría viendo el error aunque el servicio volviera.</p>
 *
 * <p><strong>No volver a agregar una guarda {@code !isCommitted()}:</strong> en
 * Spring Framework 7 {@code isCommitted()} devuelve {@code true} ya en el
 * estado {@code COMMITTING} (antes solo en {@code COMMITTED}), así que dentro
 * de {@code beforeCommit()} esa condición nunca se cumplía y la cabecera nunca
 * salía (hallazgo A-06 de la auditoría 2026-12-13).</p>
 */
@Component
public class CacheHeadersFilter implements WebFilter, Ordered {

    private static final Map<String, CacheControl> CACHE_POLICIES = Map.of(
            "/api/v1/territories/colors",
            CacheControl.maxAge(600, TimeUnit.SECONDS),
            "/api/v1/territories/all/geojson",
            CacheControl.maxAge(300, TimeUnit.SECONDS)
    );

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        String path = exchange.getRequest().getURI().getPath();
        CacheControl cc = CACHE_POLICIES.get(path);

        if (cc != null) {
            exchange.getResponse().beforeCommit(() -> {
                HttpStatusCode status = exchange.getResponse().getStatusCode();
                if (status == null || status.is2xxSuccessful()) {
                    exchange.getResponse().getHeaders().setCacheControl(cc.getHeaderValue());
                }
                return Mono.empty();
            });
        }

        return chain.filter(exchange);
    }

    @Override
    public int getOrder() {
        // Run after SecurityHeadersFilter so cache headers don't conflict.
        return Ordered.LOWEST_PRECEDENCE - 5;
    }
}
