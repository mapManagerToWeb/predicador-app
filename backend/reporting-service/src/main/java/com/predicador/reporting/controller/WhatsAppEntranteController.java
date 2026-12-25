package com.predicador.reporting.controller;

import com.predicador.reporting.service.WhatsAppEntrante;
import com.predicador.shared.security.AuthorizationService;
import com.predicador.shared.security.RequestTokens;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * Los WhatsApp que llegan al número de la app ({@link WhatsAppEntrante}).
 *
 * <p>{@code /public/whatsapp/entrante} lo llama Meta, sin sesión: el saludo
 * (GET) se acepta si trae la clave como {@code hub.verify_token}, y los avisos
 * (POST) solo si la dirección trae {@code ?k=<clave>}. Lo demás es del panel y
 * exige administrador.</p>
 */
@RestController
public class WhatsAppEntranteController {

    private final WhatsAppEntrante entrante;
    private final AuthorizationService authorization;

    public WhatsAppEntranteController(WhatsAppEntrante entrante, AuthorizationService authorization) {
        this.entrante = entrante;
        this.authorization = authorization;
    }

    /** Meta confirma la dirección: hay que devolverle el {@code hub.challenge}. */
    @GetMapping(value = "/api/v1/reports/public/whatsapp/entrante", produces = MediaType.TEXT_PLAIN_VALUE)
    public ResponseEntity<String> saludo(@RequestParam(name = "hub.mode", required = false) String modo,
                                         @RequestParam(name = "hub.verify_token", required = false) String clave,
                                         @RequestParam(name = "hub.challenge", required = false) String desafio) {
        if ("subscribe".equals(modo) && desafio != null && entrante.claveValida(clave)) {
            return ResponseEntity.ok(desafio);
        }
        return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
    }

    /** Un aviso de Meta. Se responde 200 enseguida (si no, Meta lo repite). */
    @PostMapping("/api/v1/reports/public/whatsapp/entrante")
    public ResponseEntity<Void> aviso(@RequestParam(name = "k", required = false) String clave,
                                      @RequestBody(required = false) String cuerpo) {
        if (!entrante.claveValida(clave)) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        entrante.recibir(cuerpo);
        return ResponseEntity.ok().build();
    }

    @GetMapping("/api/v1/reports/admin/whatsapp/entrantes")
    public ResponseEntity<List<WhatsAppEntrante.Mensaje>> mensajes(HttpServletRequest request) {
        authorization.requireAdmin(RequestTokens.token(request));
        return ResponseEntity.ok(entrante.recientes());
    }

    /** @param cuerpo {@code {"origen": "https://…"}}: la dirección pública de la app. */
    @PostMapping("/api/v1/reports/admin/whatsapp/entrantes/activar")
    public ResponseEntity<WhatsAppEntrante.Resultado> activar(@RequestBody(required = false) Map<String, String> cuerpo,
                                                              HttpServletRequest request) {
        authorization.requireAdmin(RequestTokens.token(request));
        return ResponseEntity.ok(entrante.activar(cuerpo == null ? null : cuerpo.get("origen")));
    }

    @PostMapping("/api/v1/reports/admin/whatsapp/entrantes/desactivar")
    public ResponseEntity<WhatsAppEntrante.Resultado> desactivar(HttpServletRequest request) {
        authorization.requireAdmin(RequestTokens.token(request));
        return ResponseEntity.ok(entrante.desactivar());
    }
}
