package com.predicador.reporting.dto;

/**
 * Resultado de la prueba de envío del panel: qué respondió Meta y cuánto tardó
 * cada paso en nuestro servidor. Lo que tarde después en llegar al teléfono lo
 * mide el administrador mirando su WhatsApp.
 *
 * @param enviado    Meta aceptó el mensaje (devolvió su id).
 * @param estadoMeta lo que Meta dijo del mensaje: {@code accepted}, o
 *                   {@code held_for_quality_assessment} si lo retiene para revisar la plantilla.
 * @param msFoto     subir la foto a Meta (0 si fue con la imagen fija por enlace).
 * @param msMensaje  mandar el mensaje hasta que Meta lo aceptó.
 * @param msTotal    todo el trabajo del servidor.
 * @param destino    últimos 4 dígitos del número.
 * @param hora       hora de Chile escrita en el mensaje («enviada a las …»).
 * @param conFoto    la imagen se subió a Meta, como en los reportes.
 * @param error      por qué no salió, si no salió.
 */
public record ResultadoPruebaWhatsApp(
        boolean enviado,
        String estadoMeta,
        long msFoto,
        long msMensaje,
        long msTotal,
        String destino,
        String hora,
        boolean conFoto,
        String error
) {}
