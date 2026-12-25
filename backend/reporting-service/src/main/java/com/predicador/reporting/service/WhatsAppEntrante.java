package com.predicador.reporting.service;

import com.predicador.reporting.config.WhatsAppProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HexFormat;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Los WhatsApp que le llegan al número de la app (el de la API de Meta).
 *
 * <p>Ese número no se puede abrir en un teléfono: lo que le escriben solo lo
 * ve quien reciba los avisos (webhooks) de Meta. Hacía falta el 25-12-2026
 * para leer el código con que Facebook confirma el inicio de sesión (los SMS no
 * llegaban y había que cambiar la tarjeta de cobro). El administrador lo activa
 * desde el panel: el servidor le pide a Meta, con la misma clave con que envía
 * los reportes, que mande esos avisos a {@code /api/v1/reports/public/whatsapp/entrante}.</p>
 *
 * <p>Los mensajes se guardan solo en memoria (los últimos {@value #MAXIMO}, por
 * {@link #VIGENCIA}): no tocan la base de datos y se borran al reiniciar. Meta
 * llama sin sesión, así que la dirección lleva una clave secreta derivada de
 * {@code SESSION_SECRET} (la misma tras cada reinicio, sin variables nuevas).</p>
 */
@Service
public class WhatsAppEntrante {

    private static final Logger log = LoggerFactory.getLogger(WhatsAppEntrante.class);
    static final int MAXIMO = 30;
    static final Duration VIGENCIA = Duration.ofHours(12);
    static final String RUTA = "/api/v1/reports/public/whatsapp/entrante";
    /** Lo que se guarda del mensaje tal como llegó, para leer lo que no sea texto. */
    private static final int LARGO_CRUDO = 2000;
    private static final int LARGO_RESPUESTA_META = 600;
    /** Un código de verificación: 6 a 8 dígitos sueltos, o «123 456» / «123-456». */
    private static final Pattern CODIGO = Pattern.compile("(?<![\\w-])(\\d{6,8}|\\d{3}[ -]\\d{3})(?![\\w-])");
    private static final Pattern ORIGEN = Pattern.compile("^https://[A-Za-z0-9.-]+(:\\d+)?$");

    /** Un mensaje recibido. {@code codigo} es el número que parece un código de verificación, si hay. */
    public record Mensaje(Instant recibido, String de, String nombre, String tipo, String texto, String codigo,
                          String crudo) {}

    /** Lo que respondió Meta al activar o desactivar. */
    public record Resultado(boolean ok, String detalle) {}

    private final RestClient http;
    private final WhatsAppProperties props;
    private final Clock reloj;
    private final String clave;
    private final JsonMapper json = JsonMapper.builder().build();
    private final Deque<Mensaje> recientes = new ArrayDeque<>();

    @Autowired
    public WhatsAppEntrante(RestClient http, WhatsAppProperties props,
                            @Value("${app.session.secret:}") String secretoSesion) {
        this(http, props, secretoSesion, Clock.systemUTC());
    }

    WhatsAppEntrante(RestClient http, WhatsAppProperties props, String secretoSesion, Clock reloj) {
        this.http = http;
        this.props = props;
        this.reloj = reloj;
        this.clave = claveDesde(secretoSesion);
    }

    /** La clave de la dirección y del saludo de Meta. */
    String clave() {
        return clave;
    }

    public boolean claveValida(String candidata) {
        return candidata != null && MessageDigest.isEqual(
                clave.getBytes(StandardCharsets.UTF_8), candidata.getBytes(StandardCharsets.UTF_8));
    }

    /** Guarda los mensajes de un aviso de Meta; lo demás (estados de envío) se ignora. */
    public void recibir(String cuerpo) {
        JsonNode raiz;
        try {
            raiz = json.readTree(cuerpo == null ? "" : cuerpo);
        } catch (RuntimeException e) {
            log.warn("Aviso de WhatsApp ilegible causa={}", e.getClass().getSimpleName());
            return;
        }
        Instant ahora = reloj.instant();
        int guardados = 0;
        for (JsonNode entrada : raiz.path("entry")) {
            for (JsonNode cambio : entrada.path("changes")) {
                JsonNode valor = cambio.path("value");
                Map<String, String> nombres = new HashMap<>();
                for (JsonNode contacto : valor.path("contacts")) {
                    nombres.put(contacto.path("wa_id").asString(""), contacto.path("profile").path("name").asString(""));
                }
                for (JsonNode m : valor.path("messages")) {
                    guardar(mensajeDe(m, nombres, ahora));
                    guardados++;
                }
            }
        }
        if (guardados > 0) log.info("WhatsApp entrante outcome=received mensajes={}", guardados);
    }

    private Mensaje mensajeDe(JsonNode m, Map<String, String> nombres, Instant ahora) {
        String de = m.path("from").asString("");
        String tipo = m.path("type").asString("");
        String texto = textoDe(m);
        String crudo = m.toString();
        if (crudo.length() > LARGO_CRUDO) crudo = crudo.substring(0, LARGO_CRUDO) + "…";
        String codigo = buscarCodigo(texto);
        if (codigo == null) codigo = buscarCodigo(sinCamposDeMeta(m));
        return new Mensaje(ahora, de, nombres.getOrDefault(de, ""), tipo, texto, codigo, crudo);
    }

    /** El texto visible del mensaje según su tipo (texto, botón, respuesta de lista…). */
    private static String textoDe(JsonNode m) {
        List<String> partes = new ArrayList<>();
        agregar(partes, m.path("text").path("body"));
        agregar(partes, m.path("button").path("text"));
        agregar(partes, m.path("interactive").path("button_reply").path("title"));
        agregar(partes, m.path("interactive").path("list_reply").path("title"));
        agregar(partes, m.path("image").path("caption"));
        agregar(partes, m.path("document").path("caption"));
        return String.join(" · ", partes);
    }

    private static void agregar(List<String> partes, JsonNode nodo) {
        String valor = nodo.asString("");
        if (!valor.isBlank()) partes.add(valor.strip());
    }

    /** Campos de Meta (número, id, hora, errores) que no pueden ser el código. */
    private static final List<String> CAMPOS_DE_META = List.of("from", "id", "timestamp", "context", "errors");

    /**
     * Los textos del mensaje, sin los campos de Meta y sin valores numéricos
     * (un código de error como 131051 no es un código de verificación).
     */
    private static String sinCamposDeMeta(JsonNode m) {
        StringBuilder texto = new StringBuilder();
        if (m.isObject()) {
            m.properties().forEach(campo -> {
                if (!CAMPOS_DE_META.contains(campo.getKey())) textos(campo.getValue(), texto);
            });
        }
        return texto.toString();
    }

    private static void textos(JsonNode nodo, StringBuilder texto) {
        if (nodo.isString()) {
            texto.append(nodo.asString()).append(' ');
        } else if (nodo.isContainer()) {
            for (JsonNode hijo : nodo) textos(hijo, texto);
        }
    }

    static String buscarCodigo(String texto) {
        if (texto == null || texto.isBlank()) return null;
        Matcher encontrado = CODIGO.matcher(texto);
        return encontrado.find() ? encontrado.group(1).replaceAll("[ -]", "") : null;
    }

    private synchronized void guardar(Mensaje mensaje) {
        recientes.addFirst(mensaje);
        while (recientes.size() > MAXIMO) recientes.removeLast();
    }

    /** Los mensajes de las últimas {@link #VIGENCIA}, el más nuevo primero. */
    public synchronized List<Mensaje> recientes() {
        Instant limite = reloj.instant().minus(VIGENCIA);
        recientes.removeIf(m -> m.recibido().isBefore(limite));
        return List.copyOf(recientes);
    }

    /**
     * Le pide a Meta que mande al servidor los mensajes que le lleguen al
     * número. Se hace a nivel de la cuenta de WhatsApp (suscribe la app y fija
     * la dirección); si no se encuentra la cuenta, a nivel del número.
     *
     * @param origen la dirección pública de la app, p. ej. {@code https://terryapp.vercel.app}.
     */
    public Resultado activar(String origen) {
        String base = origen == null ? "" : origen.strip().replaceAll("/+$", "");
        if (!ORIGEN.matcher(base).matches()) {
            throw new IllegalArgumentException("La dirección de la app debe empezar con https://");
        }
        String direccion = base + RUTA + "?k=" + clave;
        Map<String, String> aviso = Map.of("override_callback_uri", direccion, "verify_token", clave);
        try {
            String cuenta = cuentaDeWhatsApp();
            String respuesta = cuenta != null
                    ? post("/" + cuenta + "/subscribed_apps", aviso)
                    : post("/" + props.phoneNumberId(), Map.of("webhook_configuration", aviso));
            log.info("WhatsApp entrante outcome=activado nivel={}", cuenta != null ? "cuenta" : "numero");
            return new Resultado(true, "Meta respondió: " + recortar(respuesta) + configuracion());
        } catch (RestClientResponseException e) {
            log.warn("WhatsApp entrante outcome=rechazado status={}", e.getStatusCode().value());
            return new Resultado(false, "Meta rechazó el pedido (HTTP " + e.getStatusCode().value() + "): "
                    + recortar(e.getResponseBodyAsString()));
        } catch (RestClientException e) {
            return new Resultado(false, "No se pudo hablar con Meta: " + e.getClass().getSimpleName());
        }
    }

    /** Deja de recibir los mensajes: quita la dirección alternativa. */
    public Resultado desactivar() {
        try {
            String cuenta = cuentaDeWhatsApp();
            String respuesta = cuenta != null
                    ? post("/" + cuenta + "/subscribed_apps", Map.of())
                    : post("/" + props.phoneNumberId(), Map.of("webhook_configuration", Map.of("override_callback_uri", "")));
            log.info("WhatsApp entrante outcome=desactivado");
            return new Resultado(true, "Meta respondió: " + recortar(respuesta));
        } catch (RestClientResponseException e) {
            return new Resultado(false, "Meta rechazó el pedido (HTTP " + e.getStatusCode().value() + "): "
                    + recortar(e.getResponseBodyAsString()));
        } catch (RestClientException e) {
            return new Resultado(false, "No se pudo hablar con Meta: " + e.getClass().getSimpleName());
        }
    }

    /** El id de la cuenta de WhatsApp (WABA) a la que da acceso la clave; null si Meta no lo dice. */
    private String cuentaDeWhatsApp() {
        try {
            String cuerpo = http.get()
                    .uri(url("/debug_token?input_token={t}"), props.accessToken())
                    .headers(h -> h.setBearerAuth(props.accessToken()))
                    .retrieve()
                    .body(String.class);
            for (JsonNode permiso : json.readTree(cuerpo == null ? "{}" : cuerpo).path("data").path("granular_scopes")) {
                String alcance = permiso.path("scope").asString("");
                JsonNode cuentas = permiso.path("target_ids");
                if (alcance.startsWith("whatsapp_business") && cuentas.isArray() && !cuentas.isEmpty()) {
                    return cuentas.get(0).asString();
                }
            }
        } catch (RuntimeException e) {
            log.info("WhatsApp entrante: no se encontró la cuenta causa={}", e.getClass().getSimpleName());
        }
        return null;
    }

    /** Lo que Meta tiene configurado para el número, para mostrarlo al activar. */
    private String configuracion() {
        try {
            String cuerpo = http.get()
                    .uri(url("/" + props.phoneNumberId() + "?fields=webhook_configuration"))
                    .headers(h -> h.setBearerAuth(props.accessToken()))
                    .retrieve()
                    .body(String.class);
            return " · Configuración en Meta: " + recortar(cuerpo);
        } catch (RuntimeException e) {
            return "";
        }
    }

    private String post(String ruta, Object cuerpo) {
        return http.post()
                .uri(url(ruta))
                .headers(h -> {
                    h.setBearerAuth(props.accessToken());
                    h.setContentType(MediaType.APPLICATION_JSON);
                })
                .body(cuerpo)
                .retrieve()
                .body(String.class);
    }

    private String url(String ruta) {
        return props.baseUrl() + "/" + props.apiVersion() + ruta;
    }

    private String recortar(String texto) {
        if (texto == null) return "";
        String limpio = texto.replace(clave, "…").strip();
        return limpio.length() > LARGO_RESPUESTA_META ? limpio.substring(0, LARGO_RESPUESTA_META) + "…" : limpio;
    }

    private static String claveDesde(String secreto) {
        byte[] base;
        if (secreto == null || secreto.isBlank()) {
            // Sin secreto (perfil local): una clave al azar por arranque.
            base = new byte[32];
            new SecureRandom().nextBytes(base);
        } else {
            base = secreto.getBytes(StandardCharsets.UTF_8);
        }
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(base, "HmacSHA256"));
            byte[] firma = mac.doFinal("whatsapp-entrante".getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(firma).substring(0, 40);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("No se pudo derivar la clave del aviso de WhatsApp", e);
        }
    }
}
