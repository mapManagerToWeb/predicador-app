package com.predicador.reporting.controller;

import com.predicador.reporting.dto.PruebaWhatsAppRequest;
import com.predicador.reporting.dto.ResultadoPruebaWhatsApp;
import com.predicador.reporting.service.PruebaWhatsApp;
import com.predicador.shared.security.AuthorizationService;
import com.predicador.shared.security.RequestTokens;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Prueba de envío de WhatsApp del panel: solo el administrador. Espera la
 * respuesta de Meta (unos 3 s) para decir cuánto tardó cada paso.
 */
@RestController
@RequestMapping("/api/v1/reports/admin/whatsapp")
public class PruebaWhatsAppController {

    private final PruebaWhatsApp prueba;
    private final AuthorizationService authorization;

    public PruebaWhatsAppController(PruebaWhatsApp prueba, AuthorizationService authorization) {
        this.prueba = prueba;
        this.authorization = authorization;
    }

    @PostMapping("/prueba")
    public ResponseEntity<ResultadoPruebaWhatsApp> probar(@RequestBody(required = false) PruebaWhatsAppRequest body,
                                                          HttpServletRequest request) {
        authorization.requireAdmin(RequestTokens.token(request));
        String telefono = body == null ? null : body.telefono();
        String foto = body == null ? null : body.foto();
        return ResponseEntity.ok(prueba.enviar(telefono, foto));
    }
}
