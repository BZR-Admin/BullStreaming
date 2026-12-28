import { requireAuth } from "./auth.js";
import { supabase } from "./supabase.js";

let ventas = [];
let clientesMap = {};
let serviciosMap = {};
let cuentasPropiasList = [];
let cuentasPropiasSet = new Set();

// Estado de UI (sin lag + mantiene tarjetas abiertas y scroll)
const openCards = new Set();
const PAGE_SIZE = 50;
let currentFiltered = [];
let visibleLimit = PAGE_SIZE;
let searchTimer = null;

const TABLAS_CONF_SERVICIOS = [
  "conf_venta_cuenta_propia",
  "conf_venta_perfiles_independientes"
];

// ===================== INIT =====================
async function init() {
  const user = await requireAuth();
  if (!user) return;

  setupFilters();
  setupEditarForm();

  await Promise.all([
    loadClientes(),
    loadServicios(),
    loadCuentasPropias(),
    loadVentasDataOnly()
  ]);

  setupPlatformOptions();
  applyCurrentView(true);
}

init();

// ===================== HELPERS =====================
function safe(value) {
  return value === null || value === undefined ? "" : String(value);
}

function normalizeId(value) {
  return safe(value).trim();
}

function normalizar(str) {
  return (str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function getColorPlataforma(nombre) {
  const n = normalizar(nombre);
  if (n.includes("netflix"))    return "#ff3b47"; // Rojo Netflix
  if (n.includes("disney"))     return "#4d8bff"; // Azul Disney+
  if (n.includes("prime"))      return "#00c2ff"; // Cian Prime Video
  if (n.includes("max") || n.includes("hbo")) return "#b56bff"; // Morado Max
  if (n.includes("spotify"))    return "#1ed760"; // Verde Spotify
  if (n.includes("crunchy"))    return "#ff8533"; // Naranja Crunchyroll
  if (n.includes("chatgpt") || n.includes("openai")) return "#10b981"; // Verde agua ChatGPT
  if (n.includes("paramount"))  return "#3b82f6"; // Azul Paramount+
  if (n.includes("vix"))        return "#ff8c1a"; // Ámbar ViX
  if (n.includes("youtube"))    return "#ff334b"; // Rojo YouTube
  if (n.includes("canva"))      return "#00d4dd"; // Turquesa Canva
  if (n.includes("apple"))      return "#cbd5e1"; // Plata Apple TV
  if (n.includes("flujo"))      return "#facc15"; // Dorado Flujo TV
  if (n.includes("zapping"))    return "#f472b6"; // Fucsia Zapping
  return "#38bdf8";
}


function escapeHtml(value) {
  return safe(value)
    .replace(/&/g, "&" + "amp;")
    .replace(/</g, "&" + "lt;")
    .replace(/>/g, "&" + "gt;")
    .replace(/"/g, "&" + "quot;")
    .replace(/'/g, "&" + "#39;");
}

function getVentaById(id) {
  return ventas.find(v => safe(v.id_venta) === safe(id));
}

function esCuentaPropia(correo) {
  return cuentasPropiasSet.has(normalizeId(correo).toLowerCase());
}

function esVentaCuentaPropia(venta) {
  return safe(venta.tipo_venta).toUpperCase() === "VCP" || esCuentaPropia(venta.usuario_correo);
}

function buscarCuentaPropiaObj(venta) {
  const correoNorm = normalizeId(venta.usuario_correo).toLowerCase();
  const idServ = normalizeId(venta.id_servicio);

  const exacta = cuentasPropiasList.find(c =>
    normalizeId(c.correo_cuenta).toLowerCase() === correoNorm &&
    normalizeId(c.id_servicio) === idServ
  );
  if (exacta) return exacta;

  return cuentasPropiasList.find(c =>
    normalizeId(c.correo_cuenta).toLowerCase() === correoNorm
  ) || null;
}

function obtenerContrasenaVenta(venta) {
  if (esVentaCuentaPropia(venta)) {
    const cuenta = buscarCuentaPropiaObj(venta);
    if (cuenta && safe(cuenta.contrasena)) return safe(cuenta.contrasena);
  }
  return safe(venta.contrasena);
}

// ===================== CARGA DE DATOS =====================
async function loadClientes() {
  const { data, error } = await supabase.from("clientes").select("id_cliente, nombre, whatsapp");
  if (error) { console.error("Error clientes:", error); return; }

  clientesMap = {};
  (data || []).forEach(c => {
    const id = normalizeId(c.id_cliente);
    clientesMap[id] = {
      nombre: safe(c.nombre) || "Sin cliente",
      whatsapp: safe(c.whatsapp)
    };
  });
}

async function loadServicios() {
  serviciosMap = {};
  const results = await Promise.all(
    TABLAS_CONF_SERVICIOS.map(tabla => supabase.from(tabla).select("*"))
  );

  results.forEach(({ data, error }) => {
    if (error || !Array.isArray(data)) return;
    data.forEach(s => {
      const id = normalizeId(s.id_servicio);
      if (!id) return;
      serviciosMap[id] = {
        plataforma: safe(s.plataforma),
        servicio: safe(s.servicio),
        reglas: safe(s.reglas)
      };
    });
  });
}

async function loadCuentasPropias() {
  cuentasPropiasSet = new Set();
  cuentasPropiasList = [];

  const { data, error } = await supabase
    .from("cuentas_propias")
    .select("id_cuenta, correo_cuenta, id_servicio, contrasena");

  if (error || !Array.isArray(data)) return;

  cuentasPropiasList = data;
  data.forEach(c => {
    const correo = normalizeId(c.correo_cuenta).toLowerCase();
    if (correo) cuentasPropiasSet.add(correo);
  });
}

async function loadVentasDataOnly() {
  const { data, error } = await supabase.from("ventas").select("*");
  if (error) { console.error("Error ventas:", error); return; }
  ventas = Array.isArray(data) ? data : [];
}

async function reloadPreservingUI(reloadCuentas = false) {
  const scrollY = window.scrollY;
  if (reloadCuentas) {
    await Promise.all([loadVentasDataOnly(), loadCuentasPropias()]);
  } else {
    await loadVentasDataOnly();
  }
  setupPlatformOptions();
  applyCurrentView(false);
  requestAnimationFrame(() => window.scrollTo(0, scrollY));
}

// ===================== PLATAFORMAS =====================
function setupPlatformOptions() {
  const select = document.getElementById("filterPlatform");
  if (!select) return;

  const currentValue = select.value;
  const set = new Set();
  ventas.forEach(v => { if (v.plataforma) set.add(v.plataforma); });

  select.innerHTML = `<option value="">Todas las plataformas</option>` +
    [...set].sort().map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("");

  if ([...select.options].some(opt => opt.value === currentValue)) {
    select.value = currentValue;
  }
}

// ===================== SERVICIO / CLIENTE =====================
function getServicioNombre(v) {
  const conf = serviciosMap[normalizeId(v.id_servicio)];
  if (conf?.servicio) return conf.servicio;
  return v.servicio_nombre || v.servicio || v.plan || "Servicio";
}

function getCliente(v) {
  return clientesMap[normalizeId(v.id_cliente)] || { nombre: "Sin cliente", whatsapp: "" };
}

// ===================== FECHAS =====================
function parseDate(value) {
  if (!value) return null;
  if (typeof value === "number") {
    const excelEpoch = new Date(Date.UTC(1899, 11, 30));
    return new Date(excelEpoch.getTime() + value * 86400000);
  }
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const [y, m, d] = text.substring(0, 10).split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  const parsed = new Date(text);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function formatDate(value) {
  const date = parseDate(value);
  if (!date) return safe(value) || "-";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function diffDays(value) {
  const date = parseDate(value);
  if (!date) return 9999;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  date.setHours(0, 0, 0, 0);
  return Math.round((date - today) / 86400000);
}

function getColor(dias) {
  if (dias <= 0) return "red";
  if (dias <= 2) return "yellow";
  return "green";
}

function getDiasText(dias) {
  if (dias < 0) return `Vencido hace ${Math.abs(dias)} día(s)`;
  if (dias === 0) return "Vence hoy";
  if (dias === 1) return "Falta 1 día";
  return `Faltan ${dias} días`;
}

// ===================== RENDER (POR BLOQUES DE 50) =====================
function buildCardHtml(v) {
  const id = safe(v.id_venta);
  const cliente = getCliente(v);
  const servicioNombre = getServicioNombre(v);
  const dias = diffDays(v.fecha_vencimiento);
  const color = getColor(dias);
  const fechaVencimiento = formatDate(v.fecha_vencimiento);
  const passActual = obtenerContrasenaVenta(v);

  const tipoReg = safe(v.tipo_registro) === "Renovación" ? "Renovación" : "Nuevo";
  const tipoClase = tipoReg === "Renovación" ? "renovacion" : "nuevo";
  const isOpen = openCards.has(id);

  const correoHtml = esCuentaPropia(v.usuario_correo)
    ? `<a href="cuentas.html?correo=${encodeURIComponent(normalizeId(v.usuario_correo))}"
         onclick="event.stopPropagation()"
         style="color:#00c6ff; text-decoration:none; font-weight:600;">${escapeHtml(v.usuario_correo)}</a>`
    : escapeHtml(v.usuario_correo || "");

  return `
    <div class="card ${color}" data-id-venta="${escapeHtml(id)}">
      <div class="card-header">
        <div>
          <h3>${escapeHtml(cliente.nombre)}</h3>
          <p><b style="color:${getColorPlataforma(v.plataforma)};">${escapeHtml(v.plataforma)}</b> / ${escapeHtml(servicioNombre)}</p>
          <p>${correoHtml}</p>
          <p><b>Vence:</b> ${escapeHtml(fechaVencimiento)}</p>
        </div>
        <div class="status-col">
          <div class="status-badge"><span>${escapeHtml(getDiasText(dias))}</span></div>
          <span class="reg-badge ${tipoClase}">${tipoReg}</span>
        </div>
      </div>

      <div class="card-body ${isOpen ? "" : "hidden"}">
        <div class="info-grid">
          <p><b>Cliente:</b> ${escapeHtml(cliente.nombre)}</p>
          <p><b>WhatsApp:</b> ${escapeHtml(cliente.whatsapp || "-")}</p>
          <p><b>Plataforma:</b> ${escapeHtml(v.plataforma)}</p>
          <p><b>Servicio:</b> ${escapeHtml(servicioNombre)}</p>
          <p><b>Usuario:</b> ${correoHtml}</p>
          ${passActual ? `<p><b>Clave:</b> ${escapeHtml(passActual)}</p>` : ""}
          <p><b>Perfil:</b> ${escapeHtml(v.perfil || "-")}</p>
          ${safe(v.pin) ? `<p><b>PIN:</b> ${escapeHtml(v.pin)}</p>` : ""}
          ${safe(v.id_formato) ? `<p><b>ID:</b> ${escapeHtml(v.id_formato)}</p>` : ""}
          <p><b>Vencimiento:</b> ${escapeHtml(fechaVencimiento)}</p>
        </div>

        <div class="btn-grid">
          <button type="button" data-action="whatsapp" data-id="${escapeHtml(id)}">💬 Recordatorio</button>
          <button type="button" data-action="entregar" data-id="${escapeHtml(id)}">📲 Entregar</button>
          <button type="button" data-action="renovar" data-id="${escapeHtml(id)}">🔁 Renovar y Entregar</button>
          <button type="button" data-action="editar" data-id="${escapeHtml(id)}">✏️ Editar</button>
          <button type="button" data-action="eliminar" data-id="${escapeHtml(id)}">🗑️ Eliminar</button>
        </div>
      </div>
    </div>
  `;
}

function render(data) {
  const container = document.getElementById("container");
  if (!container) return;

  if (!data.length) {
    container.innerHTML = `
      <div class="card">
        <h3>Sin ventas encontradas</h3>
        <p>No hay resultados para la búsqueda o filtro actual.</p>
      </div>
    `;
    return;
  }

  const slice = data.slice(0, visibleLimit);
  let html = slice.map(buildCardHtml).join("");

  if (data.length > visibleLimit) {
    const restantes = data.length - visibleLimit;
    html += `<button type="button" id="btnLoadMore" class="btn-load-more">Mostrar más (${restantes} restantes)</button>`;
  }

  container.innerHTML = html;
}

// ===================== TOGGLE (MEMORIZA TARJETAS ABIERTAS) =====================
function toggleCard(card) {
  if (!card) return;
  const body = card.querySelector(".card-body");
  if (!body) return;
  const id = card.dataset.idVenta;
  const isNowHidden = body.classList.toggle("hidden");
  if (id) {
    if (isNowHidden) openCards.delete(id);
    else openCards.add(id);
  }
}

// ===================== WHATSAPP (RECORDATORIO) =====================
window.sendWhatsApp = (idVenta) => {
  const venta = getVentaById(idVenta);
  if (!venta) return;

  const cliente = getCliente(venta);
  const servicioNombre = getServicioNombre(venta);
  const tel = safe(cliente.whatsapp).replace(/\D/g, "");

  if (!tel) return alert("Este cliente no tiene WhatsApp registrado.");

  const msg = `*¡Hola!* Bull Streaming te informa que está por vencer tu servicio de *${servicioNombre}*.

Usuario: ${safe(venta.usuario_correo)}
Perfil: ${safe(venta.perfil)}
*Fecha de vencimiento: Hoy*

¿Puedes confirmar si deseas renovar?`;

  window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
};

// ===================== FORMATO DE ENTREGA =====================
function emojiPlataforma(plataforma) {
  const p = normalizar(plataforma);
  if (p.includes("chatgpt") || p.includes("openai")) return "🤖";
  if (p.includes("disney")) return "✨";
  if (p.includes("spotify")) return "🎵";
  if (p.includes("netflix")) return "🎬";
  if (p.includes("prime")) return "📦";
  if (p.includes("max") || p.includes("hbo")) return "🟣";
  if (p.includes("crunchy")) return "🟠";
  if (p.includes("youtube")) return "▶️";
  if (p.includes("canva")) return "🎨";
  if (p.includes("paramount")) return "⭐";
  if (p.includes("flujo") || p.includes("zapping") || p.includes("vix")) return "📺";
  return "🎬";
}

function formatearFechaBonita(isoDate) {
  if (!isoDate) return "-";
  const [y, m, d] = isoDate.split("-").map(Number);
  const meses = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
  if (!y || !m || !d) return isoDate;
  return `${d} ${meses[m - 1]} ${y}`;
}

function construirFormatoEntrega(venta, fechaIso, contrasena) {
  const conf = serviciosMap[normalizeId(venta.id_servicio)];
  const plataforma = safe(venta.plataforma || conf?.plataforma || "STREAMING");
  const nombreServ = getServicioNombre(venta);
  const esCompleta = /completa|privada/i.test(nombreServ);
  const esChatGPT  = /chatgpt|openai/i.test(plataforma);
  const esSpotify  = /spotify/i.test(plataforma);

  const emoji  = emojiPlataforma(plataforma);
  const titulo = esCompleta ? `${plataforma.toUpperCase()} Completa` : plataforma.toUpperCase();

  const lineasCaja = [];
  lineasCaja.push(`  👤 _USUARIO:_\n  \`${safe(venta.usuario_correo)}\``);

  if (safe(contrasena)) {
    lineasCaja.push(`  🔐 _CONTRASEÑA:_\n  \`${safe(contrasena)}\``);
  }
  if (safe(venta.perfil)) {
    const etiquetaPerfil = esChatGPT ? "📂 _PROYECTO:_" : "👤 _PERFIL:_";
    lineasCaja.push(`  ${etiquetaPerfil} ${safe(venta.perfil)}`);
  }
  if (safe(venta.pin)) {
    lineasCaja.push(`  🔢 _PIN:_ \`${safe(venta.pin)}\``);
  }
  if (safe(venta.id_formato)) {
    lineasCaja.push(`  🆔 _ID:_ \`${safe(venta.id_formato)}\``);
  }

  let reglas = safe(conf?.reglas);
  if (!reglas) {
    if (esSpotify) {
      reglas = `- Cuenta privada, no compartir.\n- Ingresa _solo_ con los datos asignados.\n- No cambiar correo.\n- Uso en 1 dispositivo a la vez.\n- Soporte directo por este medio.`;
    } else if (esCompleta) {
      reglas = `- Cuenta privada\n- No cambiar correo (8$ por pérdida)\n- Soporte directo por este medio.`;
    } else {
      reglas = `- Ingresa _solo_ en tu perfil asignado.\n- No cambiar nombre, PIN ni clave.\n- Uso en 1 dispositivo a la vez.\n- Soporte directo por este medio.`;
    }
  }

  return `${emoji} *${titulo}* | _Datos de acceso_
━━━━━━━━━━━━━━━━━━━
┏━━━━━━━━━━━━━━━━━━┓
${lineasCaja.join("\n\n")}
┗━━━━━━━━━━━━━━━━━━┛

📅 _Vence:_ ${formatearFechaBonita(fechaIso)}
🛡️ _Estado:_ Con Garantía
━━━━━━━━━━━━━━━━━━━
📌 _Importante:_
${reglas}
━━━━━━━━━━━━━━━━━━━
🍿 _GRACIAS POR CONFIAR EN BULL STREAMING_`;
}

window.entregarFormato = async (idVenta) => {
  const venta = getVentaById(idVenta);
  if (!venta) return;

  const cliente = getCliente(venta);
  const tel = safe(cliente.whatsapp).replace(/\D/g, "");
  const pass = obtenerContrasenaVenta(venta);
  const msg = construirFormatoEntrega(venta, formatDate(venta.fecha_vencimiento), pass);

  if (!tel) {
    try { await navigator.clipboard.writeText(msg); } catch {}
    alert("⚠️ Este cliente no tiene WhatsApp registrado; el formato se copió al portapapeles.");
    return;
  }
  window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
};

// ===================== RENOVAR Y ENTREGAR =====================
window.renovar = (id) => {
  const venta = getVentaById(id);
  if (!venta) return;

  document.getElementById("renovarVentaId").value    = id;
  document.getElementById("renovarFecha").value      = formatDate(venta.fecha_vencimiento) || "";
  document.getElementById("renovarContrasena").value = obtenerContrasenaVenta(venta);
  document.getElementById("modalRenovar").showModal();
};

window.confirmarRenovar = async (entregar = true) => {
  const id         = document.getElementById("renovarVentaId").value;
  const nuevaFecha = document.getElementById("renovarFecha").value;
  const contrasena = document.getElementById("renovarContrasena").value.trim();

  if (!id || !nuevaFecha) return alert("Selecciona la nueva fecha de vencimiento.");

  const venta = getVentaById(id);
  if (!venta) return;

  const nowIso = new Date().toISOString();
  const updatePayload = {
    fecha_vencimiento: nuevaFecha,
    tipo_registro: "Renovación",
    updated_at: nowIso,
    ultima_venta_at: nowIso
  };

  if (!esVentaCuentaPropia(venta) && contrasena) {
    updatePayload.contrasena = contrasena;
  }

  const { error } = await supabase
    .from("ventas")
    .update(updatePayload)
    .eq("id_venta", id);

  if (error) return alert("Error al renovar: " + error.message);

  document.getElementById("modalRenovar").close();
  await reloadPreservingUI(false);

  const cliente = getCliente(venta);
  mostrarToast({
    tipo: "success",
    titulo: "Venta renovada",
    cliente: cliente.nombre,
    cuenta: `${safe(venta.plataforma)} (${safe(venta.usuario_correo)})`,
    fecha: nuevaFecha
  });

  if (entregar) {
    const tel = safe(cliente.whatsapp).replace(/\D/g, "");
    const msg = construirFormatoEntrega(venta, nuevaFecha, contrasena);

    if (!tel) {
      try { await navigator.clipboard.writeText(msg); } catch {}
      alert("✔ Renovación guardada.\n⚠️ Este cliente no tiene WhatsApp registrado; el formato ya se copió al portapapeles.");
      return;
    }
    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
  }
};

// ===================== EDITAR COMPLETO =====================
window.editar = (id) => {
  const venta = getVentaById(id);
  if (!venta) return;

  document.getElementById("editVentaId").value          = id;
  document.getElementById("editCorreo").value           = safe(venta.usuario_correo);
  document.getElementById("editContrasena").value       = obtenerContrasenaVenta(venta);
  document.getElementById("editPerfil").value           = safe(venta.perfil);
  document.getElementById("editPin").value              = safe(venta.pin);
  document.getElementById("editIdFormato").value        = safe(venta.id_formato);
  document.getElementById("editFechaVencimiento").value = formatDate(venta.fecha_vencimiento);
  document.getElementById("editGanancia").value         = venta.ganancia ?? "";

  document.getElementById("modalEditar").showModal();
};

function setupEditarForm() {
  document.getElementById("formEditar")?.addEventListener("submit", async (e) => {
    e.preventDefault();

    const id         = document.getElementById("editVentaId").value;
    const correo     = document.getElementById("editCorreo").value.trim();
    const contrasena = document.getElementById("editContrasena").value.trim();
    const perfil     = document.getElementById("editPerfil").value.trim();
    const pin        = document.getElementById("editPin").value.trim();
    const idFormato  = document.getElementById("editIdFormato").value.trim();
    const fecha      = document.getElementById("editFechaVencimiento").value;
    const ganancia   = document.getElementById("editGanancia").value;

    const venta = getVentaById(id);
    if (!venta) return;

    const esVCP = esVentaCuentaPropia(venta);
    const passAnterior = obtenerContrasenaVenta(venta);
    let actualizoCuentaPropia = false;

    if (esVCP && contrasena !== passAnterior) {
      const confirmar = confirm(
        "⚠️ Esta venta pertenece a una Cuenta Propia (VCP).\n\n¿Estás de acuerdo en cambiar la contraseña de la CUENTA COMPLETA?"
      );
      if (!confirmar) return;

      const cuentaObj = buscarCuentaPropiaObj(venta);
      if (cuentaObj?.id_cuenta) {
        const { error: errPass } = await supabase
          .from("cuentas_propias")
          .update({ contrasena: contrasena || null })
          .eq("id_cuenta", cuentaObj.id_cuenta);

        if (errPass) return alert("Error al actualizar contraseña de la cuenta: " + errPass.message);
        actualizoCuentaPropia = true;
      }
    }

    const updatePayload = {
      usuario_correo: correo,
      perfil,
      pin: pin || null,
      id_formato: idFormato || null,
      fecha_vencimiento: fecha,
      ganancia: ganancia === "" ? venta.ganancia : parseFloat(ganancia),
      updated_at: new Date().toISOString()
    };

    if (!esVCP) {
      updatePayload.contrasena = contrasena || null;
    }

    const { error } = await supabase
      .from("ventas")
      .update(updatePayload)
      .eq("id_venta", id);

    if (error) return alert("Error al guardar cambios: " + error.message);

    document.getElementById("modalEditar").close();
    await reloadPreservingUI(actualizoCuentaPropia);
  });
}

// ===================== ELIMINAR + TOAST ROJO =====================
window.eliminar = async (id) => {
  const venta = getVentaById(id);
  if (!venta) return;

  if (!confirm("¿Eliminar este registro?")) return;

  const cliente = getCliente(venta);
  const { error } = await supabase.from("ventas").delete().eq("id_venta", id);
  if (error) return alert("Error al eliminar: " + error.message);

  openCards.delete(id);
  await reloadPreservingUI(false);

  mostrarToast({
    tipo: "danger",
    titulo: "Registro eliminado",
    cliente: cliente.nombre,
    cuenta: `${safe(venta.plataforma)} (${safe(venta.usuario_correo)})`,
    fecha: formatDate(venta.fecha_vencimiento)
  });
};

function mostrarToast({ tipo = "success", titulo = "Venta renovada", cliente, cuenta, fecha }) {
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    document.body.appendChild(container);
  }

  const esRojo = tipo === "danger";
  const toast = document.createElement("div");
  toast.className = `sale-toast${esRojo ? " danger" : ""}`;
  toast.innerHTML = `
    <div class="sale-toast-icon">${esRojo ? "✕" : "✓"}</div>
    <div class="sale-toast-body">
      <div class="sale-toast-title">${escapeHtml(titulo)}</div>
      <div class="sale-toast-meta">
        <b>${escapeHtml(cliente || "Sin cliente")}</b> · ${escapeHtml(cuenta || "-")}<br>
        ${esRojo ? "Vencía" : "Vence"}: ${escapeHtml(fecha || "-")}
      </div>
    </div>
    <button type="button" class="sale-toast-close" aria-label="Cerrar">✕</button>
  `;

  container.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add("show"));

  const cerrar = () => {
    if (toast.dataset.closing) return;
    toast.dataset.closing = "1";
    toast.classList.remove("show");
    toast.classList.add("hide");
    setTimeout(() => toast.remove(), 260);
  };

  toast.querySelector(".sale-toast-close").addEventListener("click", cerrar);

  let startX = 0, deltaX = 0;
  toast.addEventListener("touchstart", (e) => {
    startX = e.touches[0].clientX;
    deltaX = 0;
    toast.style.transition = "none";
  }, { passive: true });

  toast.addEventListener("touchmove", (e) => {
    deltaX = e.touches[0].clientX - startX;
    if (deltaX > 0) {
      toast.style.transform = `translateX(${deltaX}px)`;
      toast.style.opacity = String(Math.max(0.2, 1 - deltaX / 180));
    }
  }, { passive: true });

  toast.addEventListener("touchend", () => {
    toast.style.transition = "transform 0.25s ease, opacity 0.25s ease";
    if (deltaX > 70) cerrar();
    else { toast.style.transform = ""; toast.style.opacity = ""; }
  });

  setTimeout(cerrar, 5000);
}

// ===================== FILTROS + SEARCH + SORT =====================
function setupFilters() {
  const search = document.getElementById("search");
  const platform = document.getElementById("filterPlatform");
  const tipoReg = document.getElementById("filterTipoRegistro");
  const sort = document.getElementById("sortBy");
  const container = document.getElementById("container");

  search?.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => applyCurrentView(true), 200);
  });

  platform?.addEventListener("change", () => applyCurrentView(true));
  tipoReg?.addEventListener("change", () => applyCurrentView(true));
  sort?.addEventListener("change", () => applyCurrentView(true));

  container?.addEventListener("click", (e) => {
    if (e.target.id === "btnLoadMore") {
      visibleLimit += PAGE_SIZE;
      render(currentFiltered);
      return;
    }

    const btn = e.target.closest("button[data-action]");
    if (btn) {
      e.stopPropagation();
      const { action, id } = btn.dataset;
      if (action === "whatsapp") window.sendWhatsApp(id);
      if (action === "entregar") window.entregarFormato(id);
      if (action === "renovar")  window.renovar(id);
      if (action === "editar")   window.editar(id);
      if (action === "eliminar") window.eliminar(id);
      return;
    }

    const header = e.target.closest(".card-header");
    if (header) toggleCard(header.closest(".card"));
  });
}

function applyCurrentView(resetLimit = false) {
  if (resetLimit) visibleLimit = PAGE_SIZE;

  const search = document.getElementById("search");
  const platform = document.getElementById("filterPlatform");
  const tipoReg = document.getElementById("filterTipoRegistro");
  const sort = document.getElementById("sortBy");

  let data = [...ventas];
  const q = safe(search?.value).trim().toLowerCase();

  if (q) {
    data = data.filter(v => {
      const cliente = getCliente(v);
      const servicioNombre = getServicioNombre(v);
      const texto = [
        cliente.nombre,
        cliente.whatsapp,
        v.plataforma,
        servicioNombre,
        v.usuario_correo,
        v.perfil,
        v.pin,
        v.id_formato,
        formatDate(v.fecha_registro),
        formatDate(v.fecha_vencimiento)
      ].map(safe).join(" ").toLowerCase();

      return texto.includes(q);
    });
  }

  if (platform?.value) {
    data = data.filter(v => v.plataforma === platform.value);
  }

  if (tipoReg?.value) {
    data = data.filter(v => {
      const tr = safe(v.tipo_registro) === "Renovación" ? "Renovación" : "Nuevo";
      return tr === tipoReg.value;
    });
  }

  if (sort?.value === "ultimas_ventas") {
    data.sort((a, b) => {
      const ta = new Date(a.ultima_venta_at).getTime() || parseDate(a.fecha_registro)?.getTime() || 0;
      const tb = new Date(b.ultima_venta_at).getTime() || parseDate(b.fecha_registro)?.getTime() || 0;
      return tb - ta;
    });
  } else if (sort?.value === "ultimos_cambios") {
    data.sort((a, b) => {
      const ta = new Date(a.updated_at || a.fecha_registro || 0).getTime();
      const tb = new Date(b.updated_at || b.fecha_registro || 0).getTime();
      return tb - ta;
    });
  } else if (sort?.value === "fecha_vencimiento") {
    data.sort((a, b) => (parseDate(a.fecha_vencimiento)?.getTime() || 0) - (parseDate(b.fecha_vencimiento)?.getTime() || 0));
  } else if (sort?.value === "fecha_registro") {
    data.sort((a, b) => (parseDate(b.fecha_registro)?.getTime() || 0) - (parseDate(a.fecha_registro)?.getTime() || 0));
  }

  currentFiltered = data;
  render(currentFiltered);
}
