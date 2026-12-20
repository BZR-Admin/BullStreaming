import { requireAuth } from "./auth.js";
import { supabase } from "./supabase.js";

let ventas = [];
let clientesMap = {};
let serviciosMap = {};
let cuentasPropiasList = [];
let cuentasPropiasSet = new Set();

const TABLAS_CONF_SERVICIOS = [
  "conf_venta_cuenta_propia",
  "conf_venta_perfiles_independientes"
];

// ===================== INIT =====================
async function init() {
  const user = await requireAuth();
  if (!user) return;

  setupFilters();

  await Promise.all([
    loadClientes(),
    loadServicios(),
    loadCuentasPropias()
  ]);

  await loadVentas();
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

function escapeHtml(value) {
  const div = document.createElement("div");
  div.textContent = safe(value);
  return div.innerHTML.replaceAll('"', '');
}

function getVentaById(id) {
  return ventas.find(v => safe(v.id_venta) === safe(id));
}

// ===================== CLIENTES =====================
async function loadClientes() {
  const { data, error } = await supabase.from("clientes").select("*");
  if (error) {
    console.error("Error clientes:", error);
    return;
  }

  clientesMap = {};
  if (!Array.isArray(data)) return;

  data.forEach(c => {
    const id = normalizeId(c.id_cliente);
    clientesMap[id] = {
      nombre: safe(c.nombre) || "Sin cliente",
      whatsapp: safe(c.whatsapp)
    };
  });
}

// ===================== SERVICIOS =====================
async function loadServicios() {
  serviciosMap = {};

  for (const tabla of TABLAS_CONF_SERVICIOS) {
    const { data, error } = await supabase.from(tabla).select("*");
    if (error) {
      console.warn(`No se pudo cargar la tabla ${tabla}:`, error.message);
      continue;
    }

    if (!Array.isArray(data)) continue;

    data.forEach(s => {
      const id = normalizeId(s.id_servicio);
      if (!id) return;

      serviciosMap[id] = {
        plataforma: safe(s.plataforma),
        servicio: safe(s.servicio),
        reglas: safe(s.reglas)
      };
    });
  }
}

// ===================== CUENTAS PROPIAS =====================
async function loadCuentasPropias() {
  cuentasPropiasSet = new Set();
  cuentasPropiasList = [];

  const { data, error } = await supabase
    .from("cuentas_propias")
    .select("correo_cuenta, id_servicio, contrasena");

  if (error) {
    console.warn("No se pudo cargar cuentas_propias:", error.message);
    return;
  }

  if (!Array.isArray(data)) return;

  cuentasPropiasList = data;
  data.forEach(c => {
    const correo = normalizeId(c.correo_cuenta).toLowerCase();
    if (correo) cuentasPropiasSet.add(correo);
  });
}

function esCuentaPropia(correo) {
  return cuentasPropiasSet.has(normalizeId(correo).toLowerCase());
}

function buscarContrasenaCuenta(venta) {
  const correoNorm = normalizeId(venta.usuario_correo).toLowerCase();
  const idServ = normalizeId(venta.id_servicio);

  const exacta = cuentasPropiasList.find(c =>
    normalizeId(c.correo_cuenta).toLowerCase() === correoNorm &&
    normalizeId(c.id_servicio) === idServ &&
    safe(c.contrasena)
  );
  if (exacta) return safe(exacta.contrasena);

  const porCorreo = cuentasPropiasList.find(c =>
    normalizeId(c.correo_cuenta).toLowerCase() === correoNorm &&
    safe(c.contrasena)
  );
  return porCorreo ? safe(porCorreo.contrasena) : "";
}

// ===================== VENTAS =====================
async function loadVentas() {
  const { data, error } = await supabase.from("ventas").select("*");
  if (error) {
    console.error("Error ventas:", error);
    return;
  }

  ventas = Array.isArray(data) ? data : [];
  setupPlatformOptions();
  applyCurrentView();
}

// ===================== PLATAFORMAS =====================
function setupPlatformOptions() {
  const select = document.getElementById("filterPlatform");
  if (!select) return;

  const currentValue = select.value;
  const set = new Set();

  ventas.forEach(v => {
    if (v.plataforma) set.add(v.plataforma);
  });

  select.innerHTML = `<option value="">Todas las plataformas</option>`;

  [...set].sort().forEach(p => {
    select.innerHTML += `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`;
  });

  const exists = [...select.options].some(opt => opt.value === currentValue);
  if (exists) select.value = currentValue;
}

// ===================== SERVICIO / CLIENTE POR ID =====================
function getServicioNombre(v) {
  const id = normalizeId(v.id_servicio);
  const conf = serviciosMap[id];
  if (conf?.servicio) return conf.servicio;
  if (v.servicio_nombre) return v.servicio_nombre;
  if (v.servicio) return v.servicio;
  if (v.plan) return v.plan;
  return "Servicio";
}

function getCliente(v) {
  const idCliente = normalizeId(v.id_cliente);
  return clientesMap[idCliente] || { nombre: "Sin cliente", whatsapp: "" };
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

// ===================== COLOR =====================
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

// ===================== RENDER =====================
function render(data) {
  const container = document.getElementById("container");
  if (!container) return;

  container.innerHTML = "";

  if (!data.length) {
    container.innerHTML = `
      <div class="card">
        <h3>Sin ventas encontradas</h3>
        <p>No hay resultados para la búsqueda o filtro actual.</p>
      </div>
    `;
    return;
  }

  data.forEach(v => {
    const cliente = getCliente(v);
    const servicioNombre = getServicioNombre(v);
    const dias = diffDays(v.fecha_vencimiento);
    const color = getColor(dias);
    const fechaVencimiento = formatDate(v.fecha_vencimiento);

    const correoHtml = esCuentaPropia(v.usuario_correo)
      ? `<a href="cuentas.html?correo=${encodeURIComponent(normalizeId(v.usuario_correo))}"
           onclick="event.stopPropagation()"
           style="color:#00c6ff; text-decoration:none; font-weight:600;">${escapeHtml(v.usuario_correo)}</a>`
      : escapeHtml(v.usuario_correo || "");

    const card = document.createElement("div");
    card.className = `card ${color}`;
    card.dataset.idVenta = safe(v.id_venta);

    card.innerHTML = `
      <div class="card-header">
        <div>
          <h3>${escapeHtml(cliente.nombre)}</h3>
          <p>${escapeHtml(v.plataforma)} / ${escapeHtml(servicioNombre)}</p>
          <p>${correoHtml}</p>
          <p><b>Vence:</b> ${escapeHtml(fechaVencimiento)}</p>
        </div>
        <div class="status-badge">
          <span>${escapeHtml(getDiasText(dias))}</span>
        </div>
      </div>

      <div class="card-body hidden">
        <div class="info-grid">
          <p><b>Cliente:</b> ${escapeHtml(cliente.nombre)}</p>
          <p><b>WhatsApp:</b> ${escapeHtml(cliente.whatsapp || "-")}</p>
          <p><b>Plataforma:</b> ${escapeHtml(v.plataforma)}</p>
          <p><b>Servicio:</b> ${escapeHtml(servicioNombre)}</p>
          <p><b>Usuario:</b> ${correoHtml}</p>
          <p><b>Perfil:</b> ${escapeHtml(v.perfil)}</p>
          <p><b>Vencimiento:</b> ${escapeHtml(fechaVencimiento)}</p>
        </div>

        <div class="btn-grid">
          <button type="button" data-action="whatsapp" data-id="${escapeHtml(v.id_venta)}">
            💬 WhatsApp
          </button>

          <button type="button" data-action="renovar" data-id="${escapeHtml(v.id_venta)}">
            🔁 Renovar y Entregar
          </button>

          <button type="button" data-action="editar" data-id="${escapeHtml(v.id_venta)}">
            ✏️ Editar
          </button>

          <button type="button" data-action="eliminar" data-id="${escapeHtml(v.id_venta)}">
            🗑️ Eliminar
          </button>
        </div>
      </div>
    `;

    container.appendChild(card);
  });
}

// ===================== TOGGLE =====================
function toggleCard(card) {
  if (!card) return;
  const body = card.querySelector(".card-body");
  if (body) body.classList.toggle("hidden");
}
window.toggleCard = toggleCard;

// ===================== WHATSAPP (RECORDATORIO) =====================
window.sendWhatsApp = (idVenta) => {
  const venta = getVentaById(idVenta);
  if (!venta) return;

  const cliente = getCliente(venta);
  const servicioNombre = getServicioNombre(venta);
  const tel = safe(cliente.whatsapp).replace(/\D/g, "");

  if (!tel) {
    alert("Este cliente no tiene WhatsApp registrado.");
    return;
  }

  const msg = `*¡Hola!* Bull Streaming te informa que está por vencer tu servicio de *${servicioNombre}*.

Usuario: ${safe(venta.usuario_correo)}
Perfil: ${safe(venta.perfil)}
*Fecha de vencimiento: Hoy*

¿Puedes confirmar si deseas renovar?`;

  window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
};

// ===================== FORMATO DE ENTREGA (RENOVACIÓN) =====================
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

function construirFormatoRenovacion(venta, nuevaFecha, contrasena) {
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

📅 _Vence:_ ${formatearFechaBonita(nuevaFecha)}
🛡️ _Estado:_ Con Garantía
━━━━━━━━━━━━━━━━━━━
📌 _Importante:_
${reglas}
━━━━━━━━━━━━━━━━━━━
🍿 _GRACIAS POR CONFIAR EN BULL STREAMING_`;
}

// ===================== RENOVAR Y ENTREGAR =====================
window.renovar = (id) => {
  const venta = getVentaById(id);
  if (!venta) return;

  document.getElementById("renovarVentaId").value = id;
  document.getElementById("renovarFecha").value   = formatDate(venta.fecha_vencimiento) || "";
  document.getElementById("renovarContrasena").value = buscarContrasenaCuenta(venta);
  document.getElementById("modalRenovar").showModal();
};

window.confirmarRenovar = async (entregar = true) => {
  const id         = document.getElementById("renovarVentaId").value;
  const nuevaFecha = document.getElementById("renovarFecha").value;
  const contrasena = document.getElementById("renovarContrasena").value.trim();

  if (!id || !nuevaFecha) {
    alert("Selecciona la nueva fecha de vencimiento.");
    return;
  }

  const venta = getVentaById(id);
  if (!venta) return;

  const { error } = await supabase
    .from("ventas")
    .update({ fecha_vencimiento: nuevaFecha })
    .eq("id_venta", id);

  if (error) {
    alert("Error al renovar: " + error.message);
    return;
  }

  document.getElementById("modalRenovar").close();
  await loadVentas();

  if (entregar) {
    const cliente = getCliente(venta);
    const tel = safe(cliente.whatsapp).replace(/\D/g, "");
    const msg = construirFormatoRenovacion(venta, nuevaFecha, contrasena);

    if (!tel) {
      try { await navigator.clipboard.writeText(msg); } catch {}
      alert("✔ Renovación guardada.\n⚠️ Este cliente no tiene WhatsApp registrado; el formato ya se copió al portapapeles.");
      return;
    }

    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
  }
};

// ===================== EDITAR =====================
window.editar = async (id) => {
  const venta = getVentaById(id);
  if (!venta) return;

  const nuevoPerfil = prompt(
    `Perfil actual: ${venta.perfil}\n\nEscribe el nuevo perfil:`,
    venta.perfil
  );
  if (!nuevoPerfil) return;

  const nuevaFecha = prompt(
    "Escribe la fecha en formato YYYY-MM-DD o déjalo igual:",
    formatDate(venta.fecha_vencimiento)
  );
  if (!nuevaFecha) return;

  await supabase
    .from("ventas")
    .update({
      perfil: nuevoPerfil,
      fecha_vencimiento: nuevaFecha
    })
    .eq("id_venta", id);

  await loadVentas();
};

// ===================== ELIMINAR + TOAST ROJO =====================
window.eliminar = async (id) => {
  const venta = getVentaById(id);
  if (!venta) return;

  if (!confirm("¿Eliminar este registro?")) return;

  const cliente = getCliente(venta);
  const { error } = await supabase
    .from("ventas")
    .delete()
    .eq("id_venta", id);

  if (error) {
    alert("Error al eliminar: " + error.message);
    return;
  }

  await loadVentas();

  mostrarToastEliminado({
    cliente: cliente.nombre,
    cuenta: `${safe(venta.plataforma)} (${safe(venta.usuario_correo)})`,
    fecha: formatDate(venta.fecha_vencimiento)
  });
};

function mostrarToastEliminado({ cliente, cuenta, fecha }) {
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    document.body.appendChild(container);
  }

  const toast = document.createElement("div");
  toast.className = "sale-toast danger";
  toast.innerHTML = `
    <div class="sale-toast-icon">✕</div>
    <div class="sale-toast-body">
      <div class="sale-toast-title">Registro eliminado</div>
      <div class="sale-toast-meta">
        <b>${escapeHtml(cliente || "Sin cliente")}</b> · ${escapeHtml(cuenta || "-")}<br>
        Vencía: ${escapeHtml(fecha || "-")}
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

  let startX = 0;
  let deltaX = 0;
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
    if (deltaX > 70) {
      cerrar();
    } else {
      toast.style.transform = "";
      toast.style.opacity = "";
    }
  });

  setTimeout(cerrar, 5000);
}

// ===================== FILTROS + SEARCH + SORT =====================
function setupFilters() {
  const search = document.getElementById("search");
  const platform = document.getElementById("filterPlatform");
  const sort = document.getElementById("sortBy");
  const container = document.getElementById("container");

  search?.addEventListener("input", applyCurrentView);
  platform?.addEventListener("change", applyCurrentView);
  sort?.addEventListener("change", applyCurrentView);

  container?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");

    if (btn) {
      e.stopPropagation();

      const action = btn.dataset.action;
      const id = btn.dataset.id;

      if (action === "whatsapp") window.sendWhatsApp(id);
      if (action === "renovar") window.renovar(id);
      if (action === "editar") window.editar(id);
      if (action === "eliminar") window.eliminar(id);

      return;
    }

    const header = e.target.closest(".card-header");
    if (header) toggleCard(header.closest(".card"));
  });
}

function applyCurrentView() {
  const search = document.getElementById("search");
  const platform = document.getElementById("filterPlatform");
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
        v.id_venta,
        v.tipo_venta,
        v.id_cliente,
        v.plataforma,
        v.id_servicio,
        servicioNombre,
        v.usuario_correo,
        v.perfil,
        formatDate(v.fecha_registro),
        formatDate(v.fecha_vencimiento),
        v.ganancia,
        v.estado
      ]
        .map(safe)
        .join(" ")
        .toLowerCase();

      return texto.includes(q);
    });
tá por vencer tu servicio de *${servicioNombre}*.

Usuario: ${safe(venta.usuario_correo)}
Perfil: ${safe(venta.perfil)}
*Fecha de vencimiento: Hoy*

¿Puedes confirmar si deseas renovar?`;

  window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
};

// ===================== FORMATO DE ENTREGA (RENOVACIÓN) =====================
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

function construirFormatoRenovacion(venta, nuevaFecha, contrasena) {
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

📅 _Vence:_ ${formatearFechaBonita(nuevaFecha)}
🛡️ _Estado:_ Con Garantía
━━━━━━━━━━━━━━━━━━━
📌 _Importante:_
${reglas}
━━━━━━━━━━━━━━━━━━━
🍿 _GRACIAS POR CONFIAR EN BULL STREAMING_`;
}

// ===================== RENOVAR Y ENTREGAR =====================
window.renovar = (id) => {
  const venta = getVentaById(id);
  if (!venta) return;

  document.getElementById("renovarVentaId").value = id;
  document.getElementById("renovarFecha").value   = formatDate(venta.fecha_vencimiento) || "";
  document.getElementById("renovarContrasena").value = buscarContrasenaCuenta(venta);
  document.getElementById("modalRenovar").showModal();
};

window.confirmarRenovar = async (entregar = true) => {
  const id         = document.getElementById("renovarVentaId").value;
  const nuevaFecha = document.getElementById("renovarFecha").value;
  const contrasena = document.getElementById("renovarContrasena").value.trim();

  if (!id || !nuevaFecha) {
    alert("Selecciona la nueva fecha de vencimiento.");
    return;
  }

  const venta = getVentaById(id);
  if (!venta) return;

  const { error } = await supabase
    .from("ventas")
    .update({ fecha_vencimiento: nuevaFecha })
    .eq("id_venta", id);

  if (error) {
    alert("Error al renovar: " + error.message);
    return;
  }

  document.getElementById("modalRenovar").close();
  await loadVentas();

  if (entregar) {
    const cliente = getCliente(venta);
    const tel = safe(cliente.whatsapp).replace(/\D/g, "");
    const msg = construirFormatoRenovacion(venta, nuevaFecha, contrasena);

    if (!tel) {
      try { await navigator.clipboard.writeText(msg); } catch {}
      alert("✔ Renovación guardada.\n⚠️ Este cliente no tiene WhatsApp registrado; el formato ya se copió al portapapeles.");
      return;
    }

    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
  }
};

// ===================== EDITAR =====================
window.editar = async (id) => {
  const venta = getVentaById(id);
  if (!venta) return;

  const nuevoPerfil = prompt(
    `Perfil actual: ${venta.perfil}\n\nEscribe el nuevo perfil:`,
    venta.perfil
  );
  if (!nuevoPerfil) return;

  const nuevaFecha = prompt(
    "Escribe la fecha en formato YYYY-MM-DD o déjalo igual:",
    formatDate(venta.fecha_vencimiento)
  );
  if (!nuevaFecha) return;

  await supabase
    .from("ventas")
    .update({
      perfil: nuevoPerfil,
      fecha_vencimiento: nuevaFecha
    })
    .eq("id_venta", id);

  await loadVentas();
};

// ===================== ELIMINAR + TOAST ROJO =====================
window.eliminar = async (id) => {
  const venta = getVentaById(id);
  if (!venta) return;

  if (!confirm("¿Eliminar este registro?")) return;

  const cliente = getCliente(venta);
  const { error } = await supabase
    .from("ventas")
    .delete()
    .eq("id_venta", id);

  if (error) {
    alert("Error al eliminar: " + error.message);
    return;
  }

  await loadVentas();

  mostrarToastEliminado({
    cliente: cliente.nombre,
    cuenta: `${safe(venta.plataforma)} (${safe(venta.usuario_correo)})`,
    fecha: formatDate(venta.fecha_vencimiento)
  });
};

function mostrarToastEliminado({ cliente, cuenta, fecha }) {
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    document.body.appendChild(container);
  }

  const toast = document.createElement("div");
  toast.className = "sale-toast danger";
  toast.innerHTML = `
    <div class="sale-toast-icon">✕</div>
    <div class="sale-toast-body">
      <div class="sale-toast-title">Registro eliminado</div>
      <div class="sale-toast-meta">
        <b>${escapeHtml(cliente || "Sin cliente")}</b> · ${escapeHtml(cuenta || "-")}<br>
        Vencía: ${escapeHtml(fecha || "-")}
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

  let startX = 0;
  let deltaX = 0;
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
    if (deltaX > 70) {
      cerrar();
    } else {
      toast.style.transform = "";
      toast.style.opacity = "";
    }
  });

  setTimeout(cerrar, 5000);
}

// ===================== FILTROS + SEARCH + SORT =====================
function setupFilters() {
  const search = document.getElementById("search");
  const platform = document.getElementById("filterPlatform");
  const sort = document.getElementById("sortBy");
  const container = document.getElementById("container");

  search?.addEventListener("input", applyCurrentView);
  platform?.addEventListener("change", applyCurrentView);
  sort?.addEventListener("change", applyCurrentView);

  container?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");

    if (btn) {
      e.stopPropagation();

      const action = btn.dataset.action;
      const id = btn.dataset.id;

      if (action === "whatsapp") window.sendWhatsApp(id);
      if (action === "renovar") window.renovar(id);
      if (action === "editar") window.editar(id);
      if (action === "eliminar") window.eliminar(id);

      return;
    }

    const header = e.target.closest(".card-header");
    if (header) toggleCard(header.closest(".card"));
  });
}

function applyCurrentView() {
  const search = document.getElementById("search");
  const platform = document.getElementById("filterPlatform");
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
        v.id_venta,
        v.tipo_venta,
        v.id_cliente,
        v.plataforma,
        v.id_servicio,
        servicioNombre,
        v.usuario_correo,
        v.perfil,
        formatDate(v.fecha_registro),
        formatDate(v.fecha_vencimiento),
        v.ganancia,
        v.estado
      ]
        .map(safe)
        .join(" ")
        .toLoweo)}
Perfil: ${safe(venta.perfil)}
*Fecha de vencimiento: Hoy*

¿Puedes confirmar si deseas renovar?`;

  window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
};

// ===================== FORMATO DE ENTREGA (RENOVACIÓN) =====================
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

function construirFormatoRenovacion(venta, nuevaFecha, contrasena) {
  const idServ     = normalizeId(venta.id_servicio);
  const servObj    = serviciosMap[idServ];
  const plataforma = safe(venta.plataforma || servObj?.plataforma || "STREAMING");
  const nombreServ = getServicioNombre(venta);
  const esCompleta = /completa|privada/i.test(nombreServ);
  const esChatGPT  = /chatgpt|openai/i.test(plataforma);
  const esSpotify  = /spotify/i.test(plataforma);

  const emoji  = emojiPlataforma(plataforma);
  const titulo = esCompleta ? `${plataforma.toUpperCase()} Completa` : plataforma.toUpperCase();

  const lineasCaja = [];
  lineasCaja.push(`  👤 _USUARIO:_\n  \`${safe(venta.usuario_correo)}\``);

  if (contrasena) {
    lineasCaja.push(`  🔐 _CONTRASEÑA:_\n  \`${contrasena}\``);
  }

  if (safe(venta.perfil)) {
    const etiquetaPerfil = esChatGPT ? "📂 _PROYECTO:_" : "👤 _PERFIL:_";
    lineasCaja.push(`  ${etiquetaPerfil} ${safe(venta.perfil)}`);
  }

  if (safe(venta.pin)) {
    lineasCaja.push(`  🔢 _PIN:_ \`${safe(venta.pin)}\``);
  }

  let reglas = safe(servObj?.reglas);
  if (!reglas) {
    if (esSpotify) {
      reglas = `- Cuenta privada, no compartir.\n- Ingresa _solo_ con los datos asignados.\n- No cambiar correo.\n- Uso en 1 dispositivo a la vez.\n- Soporte directo por este medio.`;
    } else if (esCompleta) {
      reglas = `- Cuenta privada\n- No cambiar correo (8$ por pérdida)\n- Soporte directo por este medio.`;
    } else {
      reglas = `- Ingresa _solo_ en tu perfil asignado.\n- No cambiar nombre, PIN ni clave.\n- Uso en 1 dispositivo a la vez.\n- Soporte directo por este medio.`;
    }
  }

  return `${emoji} *${titulo}* | _Renovación confirmada_
━━━━━━━━━━━━━━━━━━━
┏━━━━━━━━━━━━━━━━━━┓
${lineasCaja.join("\n\n")}
┗━━━━━━━━━━━━━━━━━━┛

📅 _Vence:_ ${formatearFechaBonita(nuevaFecha)}
🛡️ _Estado:_ Con Garantía
━━━━━━━━━━━━━━━━━━━
📌 _Importante:_
${reglas}
━━━━━━━━━━━━━━━━━━━
🍿 _GRACIAS POR CONFIAR EN BULL STREAMING_`;
}

// ===================== RENOVAR Y ENTREGAR (CON CALENDARIO) =====================
window.renovar = (id) => {
  const venta = getVentaById(id);
  if (!venta) return;

  document.getElementById("renovarVentaId").value    = id;
  document.getElementById("renovarFecha").value      = formatDate(venta.fecha_vencimiento) || "";
  document.getElementById("renovarContrasena").value = buscarContrasenaCuenta(venta);
  document.getElementById("modalRenovar").showModal();
};

function setupRenovarForm() {
  document.getElementById("formRenovar")?.addEventListener("submit", async (e) => {
    e.preventDefault();

    const id         = document.getElementById("renovarVentaId").value;
    const nuevaFecha = document.getElementById("renovarFecha").value;
    const contrasena = document.getElementById("renovarContrasena").value.trim();
    if (!id || !nuevaFecha) return;

    const venta = getVentaById(id);
    if (!venta) return;

    const { error } = await supabase
      .from("ventas")
      .update({ fecha_vencimiento: nuevaFecha })
      .eq("id_venta", id);

    if (error) {
      alert("Error al renovar: " + error.message);
      return;
    }

    document.getElementById("modalRenovar").close();
    await loadVentas();

    const cliente = getCliente(venta);
    const msg = construirFormatoRenovacion(venta, nuevaFecha, contrasena);
    const tel = safe(cliente.whatsapp).replace(/\D/g, "");

    if (!tel) {
      try { await navigator.clipboard.writeText(msg); } catch {}
      alert("✔ Renovación guardada.\n⚠️ Este cliente no tiene WhatsApp registrado; el formato ya se copió al portapapeles.");
      return;
    }

    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
  });
}

// ===================== EDITAR =====================
window.editar = async (id) => {
  const venta = getVentaById(id);
  if (!venta) return;

  const nuevoPerfil = prompt(
    `Perfil actual: ${venta.perfil}\n\nEscribe el nuevo perfil:`,
    venta.perfil
  );
  if (!nuevoPerfil) return;

  const nuevaFecha = prompt(
    "Escribe la fecha en formato YYYY-MM-DD o déjalo igual:",
    formatDate(venta.fecha_vencimiento)
  );
  if (!nuevaFecha) return;

  await supabase
    .from("ventas")
    .update({ perfil: nuevoPerfil, fecha_vencimiento: nuevaFecha })
    .eq("id_venta", id);

  await loadVentas();
};

// ===================== ELIMINAR (CON TOAST ROJO) =====================
window.eliminar = async (id) => {
  const venta = getVentaById(id);
  if (!confirm("¿Eliminar venta?")) return;

  const { error } = await supabase.from("ventas").delete().eq("id_venta", id);
  if (error) {
    alert("Error al eliminar: " + error.message);
    return;
  }

  await loadVentas();

  const cliente = venta ? getCliente(venta).nombre : "Sin cliente";
  const cuenta  = venta ? `${safe(venta.plataforma)} (${safe(venta.usuario_correo)})` : "-";
  const fecha   = venta ? formatDate(venta.fecha_vencimiento) : "-";

  mostrarToast({
    tipo: "danger",
    titulo: "Registro eliminado",
    cliente,
    cuenta,
    fecha
  });
};

// ===================== TOAST FLOTANTE =====================
function mostrarToast({ tipo = "success", titulo = "Venta registrada", cliente, cuenta, fecha }) {
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    document.body.appendChild(container);
  }

  const toast = document.createElement("div");
  toast.className = `sale-toast${tipo === "danger" ? " danger" : ""}`;
  toast.innerHTML = `
    <div class="sale-toast-icon">${tipo === "danger" ? "✕" : "✓"}</div>
    <div class="sale-toast-body">
      <div class="sale-toast-title">${escapeHtml(titulo)}</div>
      <div class="sale-toast-meta">
        <b>${escapeHtml(cliente || "Sin cliente")}</b> · ${escapeHtml(cuenta || "-")}<br>
        Vence: ${escapeHtml(fecha || "-")}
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

  let startX = 0;
  let deltaX = 0;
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
    if (deltaX > 70) {
      cerrar();
    } else {
      toast.style.transform = "";
      toast.style.opacity = "";
    }
  });

  setTimeout(cerrar, 5000);
}

// ===================== FILTROS + SEARCH + SORT =====================
function setupFilters() {
  const search = document.getElementById("search");
  const platform = document.getElementById("filterPlatform");
  const sort = document.getElementById("sortBy");
  const container = document.getElementById("container");

  search?.addEventListener("input", applyCurrentView);
  platform?.addEventListener("change", applyCurrentView);
  sort?.addEventListener("change", applyCurrentView);

  container?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");

    if (btn) {
      e.stopPropagation();
      const action = btn.dataset.action;
      const id = btn.dataset.id;

      if (action === "whatsapp") window.sendWhatsApp(id);
      if (action === "renovar")  window.renovar(id);
      if (action === "editar")   window.editar(id);
      if (action === "eliminar") window.eliminar(id);
      return;
    }

    const header = e.target.closest(".card-header");
    if (header) toggleCard(header.closest(".card"));
  });
}

function applyCurrentView() {
  const search = document.getElementById("search");
  const platform = document.getElementById("filterPlatform");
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
        v.id_venta,
        v.tipo_venta,
        v.id_cliente,
        v.plataforma,
        v.id_servicio,
        servicioNombre,
        v.usuario_correo,
        v.perfil,
        formatDate(v.fecha_registro),
        formatDate(v.fecha_vencimiento),
        v.ganancia,
        v.estado
      ].map(safe).join(" ").toLowerCase();

      return texto.includes(q);
    });
  }

  if (platform?.value) {
    data = data.filter(v => v.plataforma === platform.value);
  }

  if (sort?.value === "fecha_vencimiento") {
    data.sort((a, b) => (parseDate(a.fecha_vencimiento)?.getTime() || 0) - (parseDate(b.fecha_vencimiento)?.getTime() || 0));
  }

  if (sort?.value === "fecha_registro") {
    data.sort((a, b) => (parseDate(a.fecha_registro)?.getTime() || 0) - (parseDate(b.fecha_registro)?.getTime() || 0));
  }

  render(data);
}
    }

  if (platform?.value) {
    data = data.filter(v => v.plataforma === platform.value);
  }

  if (sort?.value === "fecha_vencimiento") {
    data.sort((a, b) => {
      const da = parseDate(a.fecha_vencimiento);
      const db = parseDate(b.fecha_vencimiento);
      return (da?.getTime() || 0) - (db?.getTime() || 0);
    });
  }

  if (sort?.value === "fecha_registro") {
    data.sort((a, b) => {
      const da = parseDate(a.fecha_registro);
      const db = parseDate(b.fecha_registro);
      return (da?.getTime() || 0) - (db?.getTime() || 0);
    });
  }

  render(data);
}

