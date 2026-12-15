/**
 * Bitácora · cargador (se pega UNA sola vez en tu Apps Script)
 * Tu clave vive aquí. La lógica (lector de Pichincha/Chase, reglas, guardado en Drive)
 * se descarga de tu app en cada uso, así los cambios llegan solos sin tocar este archivo.
 */

// 1) Cambia esto por tu clave de siempre (la misma que tienes en la app, la del ?k=...).
const TOKEN = "CAMBIA-ESTA-CLAVE";

const URL_LOGICA = "https://bitacora-david.vercel.app/apps-script/Logica.js";

function logica_() {
  const cache = CacheService.getScriptCache();
  let src = cache.get("logica");
  if (!src) {
    const r = UrlFetchApp.fetch(URL_LOGICA + "?t=" + Date.now(), { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error("No pude bajar la lógica: HTTP " + r.getResponseCode());
    src = r.getContentText();
    if (src.indexOf("function doGet") < 0) throw new Error("La lógica descargada no es válida");
    cache.put("logica", src, 120);          // 2 min de caché, así un cambio nuevo llega rápido
  }
  return src;
}

function correr_(nombre, e) {
  if (!(e && e.parameter && e.parameter.k === TOKEN)) {
    return ContentService.createTextOutput(JSON.stringify({ error: "clave incorrecta" })).setMimeType(ContentService.MimeType.JSON);
  }
  return new Function("TOKEN", "e", logica_() + "\nreturn " + nombre + "(e);")(TOKEN, e);
}

function doGet(e) { return correr_("doGet", e); }
function doPost(e) { return correr_("doPost", e); }

// Ejecuta esta función UNA vez desde el editor (▶) para dar los permisos; luego publica versión nueva.
function autorizar() {
  UrlFetchApp.fetch(URL_LOGICA, { muteHttpExceptions: true });
  GmailApp.getInboxThreads(0, 1);
  DriveApp.getRootFolder();
  LockService.getScriptLock();
  Logger.log("Listo: permisos concedidos");
}
