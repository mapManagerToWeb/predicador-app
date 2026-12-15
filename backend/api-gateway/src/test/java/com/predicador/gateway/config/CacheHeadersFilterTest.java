package com.predicador.gateway.config;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.reactive.server.WebTestClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * El gateway debe marcar las rutas públicas de lectura de territorios con su
 * política de caché (hallazgo A-06: la cabecera nunca llegaba al cliente).
 *
 * <p>La causa era la guarda {@code !isCommitted()} dentro de
 * {@code beforeCommit()}: en Spring Framework 7 {@code isCommitted()} ya
 * devuelve {@code true} en el estado {@code COMMITTING} (antes solo lo
 * devolvía en {@code COMMITTED}), así que la condición nunca se cumplía y la
 * cabecera no se escribía nunca.</p>
 */
class CacheHeadersFilterTest {

    private WebTestClient webTestClient;

    @BeforeEach
    void setUp() {
        webTestClient = WebTestClient
                .bindToController(new StubController())
                .webFilter(new CacheHeadersFilter())
                .build();
    }

    @Test
    void geojson_returnsCacheControl() {
        webTestClient.get()
                .uri("/api/v1/territories/all/geojson")
                .exchange()
                .expectStatus().isOk()
                .expectHeader().valueEquals("Cache-Control", "max-age=300");
    }

    @Test
    void colors_returnsCacheControl() {
        webTestClient.get()
                .uri("/api/v1/territories/colors")
                .exchange()
                .expectStatus().isOk()
                .expectHeader().valueEquals("Cache-Control", "max-age=600");
    }

    @Test
    void routeWithoutPolicy_hasNoCacheControl() {
        webTestClient.get()
                .uri("/api/v1/territories/1")
                .exchange()
                .expectStatus().isOk()
                .expectHeader().doesNotExist("Cache-Control");
    }

    @Test
    void errorResponse_hasNoCacheControl() {
        // Un 503 del fallback no puede quedar cacheado por el navegador ni por
        // el service worker: si lo quedara, el panel seguiría viendo el error
        // aunque el servicio volviera.
        webTestClient.get()
                .uri("/api/v1/territories/boom")
                .exchange()
                .expectStatus().is5xxServerError()
                .expectHeader().doesNotExist("Cache-Control");
    }

    @RestController
    static class StubController {

        @GetMapping(value = "/api/v1/territories/all/geojson", produces = MediaType.APPLICATION_JSON_VALUE)
        String geoJson() {
            return "{\"type\":\"FeatureCollection\",\"features\":[]}";
        }

        @GetMapping(value = "/api/v1/territories/colors", produces = MediaType.APPLICATION_JSON_VALUE)
        String colors() {
            return "{}";
        }

        @GetMapping("/api/v1/territories/1")
        String one() {
            return "{}";
        }

        @GetMapping("/api/v1/territories/boom")
        String boom() {
            throw new IllegalStateException("boom");
        }
    }
}
