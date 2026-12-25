package com.predicador.reporting.service;

import com.predicador.reporting.config.WhatsAppProperties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class WhatsAppEntranteTest {

    private static final String SECRETO = "un-secreto-de-sesion-de-32-bytes-o-mas!!";
    private static final WhatsAppProperties PROPS = new WhatsAppProperties(
            "v21.0", "https://graph.facebook.com", "111", "token-de-meta", "asignacion_territorio", "es_CL", "", "");

    private MockRestServiceServer meta;
    private RestClient http;
    private MutableClock reloj;
    private WhatsAppEntrante entrante;

    /** Un reloj que se puede adelantar. */
    static final class MutableClock extends Clock {
        Instant ahora = Instant.parse("2026-12-25T15:00:00Z");
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return ahora; }
    }

    @BeforeEach
    void setUp() {
        RestClient.Builder builder = RestClient.builder();
        meta = MockRestServiceServer.bindTo(builder).build();
        http = builder.build();
        reloj = new MutableClock();
        entrante = new WhatsAppEntrante(http, PROPS, SECRETO, reloj);
    }

    private static String aviso(String mensaje) {
        return """
                {"object":"whatsapp_business_account","entry":[{"id":"999","changes":[{"field":"messages","value":{
                  "messaging_product":"whatsapp","metadata":{"display_phone_number":"56900000000","phone_number_id":"111"},
                  "contacts":[{"profile":{"name":"Facebook"},"wa_id":"15550001234"}],
                  "messages":[%s]}}]}]}
                """.formatted(mensaje);
    }

    @Test
    void guardaElMensajeYEncuentraElCodigo() {
        entrante.recibir(aviso("""
                {"from":"15550001234","id":"wamid.HBgL123456789","timestamp":"1798210000","type":"text",
                 "text":{"body":"482913 es tu código de confirmación de Facebook"}}"""));

        List<WhatsAppEntrante.Mensaje> mensajes = entrante.recientes();
        assertEquals(1, mensajes.size());
        WhatsAppEntrante.Mensaje m = mensajes.getFirst();
        assertEquals("15550001234", m.de());
        assertEquals("Facebook", m.nombre());
        assertEquals("text", m.tipo());
        assertEquals("482913 es tu código de confirmación de Facebook", m.texto());
        assertEquals("482913", m.codigo());
        assertTrue(m.crudo().contains("wamid"));
    }

    @Test
    void encuentraElCodigoAunqueNoVengaComoTexto() {
        // Un mensaje de un tipo que Meta no sabe mostrar: el código se busca en todo el mensaje,
        // sin confundirlo con el número, la hora o el id.
        entrante.recibir(aviso("""
                {"from":"15550001234","id":"wamid.HBgL20261225","timestamp":"1798210000","type":"unsupported",
                 "errors":[{"code":131051,"title":"Message type unknown"}],"button":{"payload":"copiar 123-456"}}"""));

        WhatsAppEntrante.Mensaje m = entrante.recientes().getFirst();
        assertEquals("unsupported", m.tipo());
        assertEquals("123456", m.codigo());
    }

    @Test
    void buscaCodigosDe6a8Digitos() {
        assertEquals("12345678", WhatsAppEntrante.buscarCodigo("Código: 12345678."));
        assertEquals("123456", WhatsAppEntrante.buscarCodigo("Tu código es 123 456"));
        assertNull(WhatsAppEntrante.buscarCodigo("Llama al 56912345678"));
        assertNull(WhatsAppEntrante.buscarCodigo("Hola"));
        assertNull(WhatsAppEntrante.buscarCodigo(null));
    }

    @Test
    void ignoraLosEstadosDeEnvioYLoIlegible() {
        entrante.recibir("""
                {"entry":[{"changes":[{"value":{"statuses":[{"id":"wamid.X","status":"delivered"}]}}]}]}""");
        entrante.recibir("esto no es json");
        entrante.recibir(null);
        assertTrue(entrante.recientes().isEmpty());
    }

    @Test
    void guardaLosUltimosYLosOlvidaConElTiempo() {
        for (int i = 0; i < WhatsAppEntrante.MAXIMO + 5; i++) {
            entrante.recibir(aviso("{\"from\":\"1\",\"type\":\"text\",\"text\":{\"body\":\"mensaje " + i + "\"}}"));
        }
        List<WhatsAppEntrante.Mensaje> mensajes = entrante.recientes();
        assertEquals(WhatsAppEntrante.MAXIMO, mensajes.size());
        assertEquals("mensaje " + (WhatsAppEntrante.MAXIMO + 4), mensajes.getFirst().texto());

        reloj.ahora = reloj.ahora.plus(WhatsAppEntrante.VIGENCIA).plusSeconds(1);
        assertTrue(entrante.recientes().isEmpty());
    }

    @Test
    void laClaveEsSiempreLaMismaYNoSeAdivina() {
        WhatsAppEntrante otro = new WhatsAppEntrante(http, PROPS, SECRETO, reloj);
        assertEquals(entrante.clave(), otro.clave());
        assertEquals(40, entrante.clave().length());
        assertTrue(entrante.claveValida(otro.clave()));
        assertFalse(entrante.claveValida("otra"));
        assertFalse(entrante.claveValida(null));
        assertNotEquals(entrante.clave(), new WhatsAppEntrante(http, PROPS, "otro-secreto-distinto-de-32-bytes!!!!", reloj).clave());
    }

    @Test
    void activar_suscribeLaCuentaConLaDireccionDeLaApp() {
        String clave = entrante.clave();
        meta.expect(requestTo("https://graph.facebook.com/v21.0/debug_token?input_token=token-de-meta"))
                .andExpect(method(HttpMethod.GET))
                .andExpect(header("Authorization", "Bearer token-de-meta"))
                .andRespond(withSuccess("""
                        {"data":{"granular_scopes":[{"scope":"whatsapp_business_management","target_ids":["555"]}]}}""",
                        MediaType.APPLICATION_JSON));
        meta.expect(requestTo("https://graph.facebook.com/v21.0/555/subscribed_apps"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(jsonPath("$.override_callback_uri").value(
                        "https://terryapp.vercel.app/api/v1/reports/public/whatsapp/entrante?k=" + clave))
                .andExpect(jsonPath("$.verify_token").value(clave))
                .andRespond(withSuccess("{\"success\":true}", MediaType.APPLICATION_JSON));
        meta.expect(requestTo("https://graph.facebook.com/v21.0/111?fields=webhook_configuration"))
                .andRespond(withSuccess("""
                        {"webhook_configuration":{"whatsapp_business_account":"https://terryapp.vercel.app/api/v1/reports/public/whatsapp/entrante?k=%s"}}"""
                        .formatted(clave), MediaType.APPLICATION_JSON));

        WhatsAppEntrante.Resultado r = entrante.activar("https://terryapp.vercel.app/");

        meta.verify();
        assertTrue(r.ok(), r.detalle());
        assertTrue(r.detalle().contains("\"success\":true"));
        assertFalse(r.detalle().contains(clave), "la clave no se muestra en el panel");
    }

    @Test
    void activar_sinCuentaLoPideParaElNumero() {
        meta.expect(requestTo("https://graph.facebook.com/v21.0/debug_token?input_token=token-de-meta"))
                .andRespond(withSuccess("{\"data\":{}}", MediaType.APPLICATION_JSON));
        meta.expect(requestTo("https://graph.facebook.com/v21.0/111"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(jsonPath("$.webhook_configuration.verify_token").value(entrante.clave()))
                .andRespond(withSuccess("{\"success\":true}", MediaType.APPLICATION_JSON));
        meta.expect(requestTo("https://graph.facebook.com/v21.0/111?fields=webhook_configuration"))
                .andRespond(withSuccess("{}", MediaType.APPLICATION_JSON));

        assertTrue(entrante.activar("https://terryapp.vercel.app").ok());
        meta.verify();
    }

    @Test
    void activar_cuandoMetaLoRechazaDiceQueRespondio() {
        meta.expect(requestTo("https://graph.facebook.com/v21.0/debug_token?input_token=token-de-meta"))
                .andRespond(withSuccess("{\"data\":{\"granular_scopes\":[{\"scope\":\"whatsapp_business_messaging\",\"target_ids\":[\"555\"]}]}}",
                        MediaType.APPLICATION_JSON));
        meta.expect(requestTo("https://graph.facebook.com/v21.0/555/subscribed_apps"))
                .andRespond(withStatus(HttpStatus.BAD_REQUEST).contentType(MediaType.APPLICATION_JSON)
                        .body("{\"error\":{\"message\":\"(#2200) Callback verification failed\"}}"));

        WhatsAppEntrante.Resultado r = entrante.activar("https://terryapp.vercel.app");

        assertFalse(r.ok());
        assertTrue(r.detalle().contains("HTTP 400"));
        assertTrue(r.detalle().contains("Callback verification failed"));
    }

    @Test
    void activar_soloConUnaDireccionHttps() {
        assertThrows(IllegalArgumentException.class, () -> entrante.activar("http://terryapp.vercel.app"));
        assertThrows(IllegalArgumentException.class, () -> entrante.activar("https://x.app/otra?ruta"));
        assertThrows(IllegalArgumentException.class, () -> entrante.activar(null));
    }

    @Test
    void desactivar_quitaLaDireccion() {
        meta.expect(requestTo("https://graph.facebook.com/v21.0/debug_token?input_token=token-de-meta"))
                .andRespond(withSuccess("{\"data\":{\"granular_scopes\":[{\"scope\":\"whatsapp_business_management\",\"target_ids\":[\"555\"]}]}}",
                        MediaType.APPLICATION_JSON));
        meta.expect(requestTo("https://graph.facebook.com/v21.0/555/subscribed_apps"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(content().json("{}"))
                .andRespond(withSuccess("{\"success\":true}", MediaType.APPLICATION_JSON));

        assertTrue(entrante.desactivar().ok());
        meta.verify();
    }
}
