import { requireAuth } from "./auth.js";
import { supabase } from "./supabase.js";

let cuentas = [];
let ventas = [];
let clientes = [];
let proveedores = [];
let servicios = [];
let boots = [];

let clientesMap = {};
let proveedoresMap = {};
let serviciosMap = {};

async function init() {
  const user = await requireAuth();
  if (!user) return;

  setupEvents();
  setupModalClose();
  setupClienteSearchModal();
  setupEditarCliente();
  setupEditarCuentaFecha();
  setupEditarBoot();

  await Promise.all([
    loadClientes(),
    loadProveedores(),
    loadServicios(),
    loadBoots()
  ]);

  await loadVentas();
  await loadCuentas();

  handleDeepLink();
}

init();

/* =========================
   HELPERS GENERALES
========================= */
const safe = (v) => (v ?? "").toString().trim();

function normalizar(str) {
  return (str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function parseDate(v) {
  if (!v) return null;
  const text = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const [y, m, d] = text.substring(0, 10).split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  const d = new Date(text);
  return isNaN(d.getTime()) ? null : d;
}

function diffDays(v) {
  const d = parseDate(v);
  if (!d) return 9999;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  d.setHours(0, 0, 0, 0);
  return Math.round((d - today) / 86400000);
}
function colorByDate(v) {
  const d = diffDays(v);
  if (d <= 0) return "red";
  if (d <= 2) return "yellow";
  return "green";
}

/* =========================
   LOAD DATA
========================= */
async function loadClientes() {
  const { data } = await supabase.from("clientes").select("*");
  clientes = data || [];
  clientesMap = Object.fromEntries(clientes.map(c => [c.id_cliente, c]));
}

async function loadProveedores() {
  const { data } = await supabase.from("proveedores").select("*");
  proveedores = data || [];
  proveedoresMap = Object.fromEntries(proveedores.map(p => [p.proveedor, p]));
}

async function loadServicios() {
  const { data } = await supabase.from("conf_venta_cuenta_propia").select("*");
  servicios = data || [];
  serviciosMap = Object.fromEntries(servicios.map(s => [s.id_servicio, s]));
}

async function loadVentas() {
  const { data } = await supabase.from("ventas").select("*");
  ventas = data || [];
}

async function loadBoots() {
  const { data } = await supabase.from("proveedor_boots").select("*");
  boots = data || [];
}

async function loadCuentas() {
  const { data } = await supabase.from("cuentas_propias").select("*");
  cuentas = data || [];
  setupPlatformOptions();
  applyView();
}

/* =========================
   HELPERS CUENTA
========================= */
function getCorreo(c)     { return safe(c.correo_cuenta); }
function getServicio(c)   { return serviciosMap[c.id_servicio]; }
function getPlataforma(c) { return serviciosMap[c.id_servicio]?.plataforma || ""; }

/* =========================
   DISPONIBILIDAD Y CLIENTES (separados por correo + id_servicio)
========================= */
function getClientes(c) {
  const correoNorm = getCorreo(c).toLowerCase();
  const platRaw    = getPlataforma(c);
  const platNorm   = normalizar(platRaw);
  const raizCuenta = normalizar(platRaw.split(/[\s+]+/)[0]);

  return ventas.filter(v => {
    if (safe(v.usuario_correo).toLowerCase() !== correoNorm) return false;
    if (safe(v.id_servicio) === safe(c.id_servicio)) return true;

    const vPlatRaw  = safe(v.plataforma);
    const vPlatNorm = normalizar(vPlatRaw);
    const raizVenta = normalizar(vPlatRaw.split(/[\s+]+/)[0]);

    if (platNorm && vPlatNorm) {
      if (vPlatNorm === platNorm || vPlatNorm.includes(platNorm) || platNorm.includes(vPlatNorm)) {
        return true;
      }
      if (raizCuenta.length >= 3 && raizCuenta === raizVenta) {
        return true;
      }
    }

    // Si la venta vieja no tiene plataforma guardada, solo la suma si ese correo no está repetido en otra cuenta
    if (!vPlatNorm) {
      const mismasCuentas = cuentas.filter(x => getCorreo(x).toLowerCase() === correoNorm);
      return mismasCuentas.length === 1;
    }

    return false;
  });
}

function getDisponibilidad(c) {
  const usadas = getClientes(c).length;
  const max    = getServicio(c)?.cantidad || 0;
  return { usadas, max, free: max - usadas, full: usadas >= max };
}

/* =========================
   RENDER
========================= */
function render(data) {
  const container = document.getElementById("container");
  container.innerHTML = "";

  data.forEach(c => {
    const correo         = getCorreo(c);
    const contrasena     = safe(c.contrasena);
    const servicio       = getServicio(c);
    const disp           = getDisponibilidad(c);
    const clientesCuenta = getClientes(c);
    const color          = colorByDate(c.fecha_vencimiento);

    const idBoot   = safe(c.id_boot);
    const linkBoot = safe(c.link_boot);
    const provBoot = safe(c.proveedor_boot);

    const passHtml = contrasena ? `
      <div class="boot-block">
        <div class="boot-row">
          <span class="boot-label">🔐 Clave</span>
          <div class="boot-value-wrap">
            <span class="boot-value">${contrasena}</span>
            <button class="btn-copy" type="button" onclick="copyText('${contrasena.replace(/'/g, "\\'")}', this)" title="Copiar clave">📋</button>
          </div>
        </div>
      </div>
    ` : "";

    const bootHtml = (idBoot || linkBoot || provBoot) ? `
      <div class="boot-block">
        ${provBoot ? `
          <div class="boot-row">
            <span class="boot-label">🖥️ Boot</span>
            <span style="margin-left:auto; font-size:13px; font-weight:600; color:rgba(255,255,255,0.7);">${provBoot}</span>
          </div>
        ` : ""}
        ${idBoot ? `
          <div class="boot-row">
            <span class="boot-label">🔑 ID Boot</span>
            <div class="boot-value-wrap">
              <span class="boot-value">${idBoot}</span>
              <button class="btn-copy" type="button" onclick="copyText('${idBoot.replace(/'/g, "\\'")}', this)" title="Copiar ID">📋</button>
            </div>
          </div>
        ` : ""}
        ${linkBoot ? `
          <div class="boot-row">
            <span class="boot-label">🔗 Link</span>
            <a class="boot-link" href="${linkBoot}" target="_blank" rel="noopener">Abrir boot ↗</a>
          </div>
        ` : ""}
      </div>
    ` : "";

    const card = document.createElement("div");
    card.className = `card ${color}`;
    card.dataset.correo = correo.toLowerCase();

    card.innerHTML = `
      <div class="card-header">
        <div>
          <h3>${getPlataforma(c)}</h3>
          <p><b>Correo:</b> ${correo}</p>
          <p><b>Proveedor:</b> ${c.proveedor}</p>
          <p>${servicio?.servicio || "Servicio"}</p>
          <p><b>Vence:</b> ${c.fecha_vencimiento}</p>
        </div>
        <div style="text-align:right;">
          <div class="status ${disp.full ? "red" : "green"}"></div>
          <p>${disp.usadas}/${disp.max}</p>
        </div>
      </div>

      <div class="card-body hidden">

        ${passHtml}
        ${bootHtml}

        <div class="btn-grid">
          <button type="button" onclick="whatsappProveedor('${c.id_cuenta}')">WhatsApp</button>
          <button type="button" onclick="editarCorreo('${c.id_cuenta}')">Editar correo</button>
          <button type="button" onclick="editarContrasena('${c.id_cuenta}')">Editar clave</button>
          <button type="button" onclick="editarFecha('${c.id_cuenta}')">Editar fecha</button>
          <button type="button" onclick="editarBoot('${c.id_cuenta}')">Editar boot</button>
          <button type="button" onclick="eliminarCuenta('${c.id_cuenta}')">Eliminar</button>
        </div>

        <hr>

        <h4>Clientes</h4>

        ${clientesCuenta.map(v => `
          <div class="cliente-row">
            <span>
              ${clientesMap[v.id_cliente]?.nombre || "Sin cliente"}
              - ${v.perfil}${v.pin ? ` (PIN: ${v.pin})` : ""}
              - ${v.fecha_vencimiento}
            </span>
            <div>
              <button type="button" onclick="editarVenta('${v.id_venta}')">Editar</button>
              <button type="button" onclick="eliminarVenta('${v.id_venta}')">Eliminar</button>
            </div>
          </div>
        `).join("")}

        ${!disp.full ? `
          <button type="button" onclick="abrirModal('${c.id_cuenta}')" style="width:100%; margin-top:10px;">
            + Agregar cliente
          </button>
        ` : ""}

      </div>
    `;

    container.appendChild(card);
  });

  setupToggle();
}

/* =========================
   COPY HELPER
========================= */
window.copyText = async (text, btn) => {
  try {
    await navigator.clipboard.writeText(text);
    const orig = btn.textContent;
    btn.textContent = "✅";
    setTimeout(() => btn.textContent = orig, 1500);
  } catch {
    alert("No se pudo copiar.");
  }
};

/* =========================
   DEEP LINK
========================= */
function handleDeepLink() {
  const params = new URLSearchParams(location.search);
  const correoParam = params.get("correo");
  if (!correoParam) return;

  const target = correoParam.trim().toLowerCase();
  const card = [...document.querySelectorAll(".card")]
    .find(el => el.dataset.correo === target);

  if (!card) return;
  card.querySelector(".card-body")?.classList.remove("hidden");
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  card.classList.add("highlight");
  setTimeout(() => card.classList.remove("highlight"), 2500);
}

/* =========================
   TOGGLE
========================= */
function setupToggle() {
  document.querySelectorAll(".card-header").forEach(el => {
    el.onclick = () => {
      el.parentElement.querySelector(".card-body").classList.toggle("hidden");
    };
  });
}

/* =========================
   EDITAR CONTRASEÑA
========================= */
window.editarContrasena = async (id) => {
  const c = cuentas.find(x => x.id_cuenta === id);
  if (!c) return;
  const nueva = prompt("Nueva contraseña de la cuenta:", safe(c.contrasena));
  if (nueva === null) return;

  const { error } = await supabase
    .from("cuentas_propias")
    .update({ contrasena: nueva.trim() || null })
    .eq("id_cuenta", id);

  if (error) return alert("Error al actualizar contraseña: " + error.message);
  await loadCuentas();
};

/* =========================
   EDITAR BOOT
========================= */
window.editarBoot = (id) => {
  const c = cuentas.find(x => x.id_cuenta === id);
  if (!c) return;

  document.getElementById("editBootCuentaId").value = id;

  const sel = document.getElementById("editBootSelect");
  sel.innerHTML = `<option value="" data-link="">Sin boot</option>`;
  const ordenados = [...boots].sort((a, b) =>
    String(a.proveedor_boot || "").localeCompare(String(b.proveedor_boot || ""), "es", { sensitivity: "base" })
  );
  ordenados.forEach(b => {
    const opt = document.createElement("option");
    opt.value = b.proveedor_boot;
    opt.textContent = b.proveedor_boot;
    opt.dataset.link = b.link_boot || "";
    sel.appendChild(opt);
  });

  sel.value = safe(c.proveedor_boot);
  const selectedOpt = [...sel.options].find(o => o.value === sel.value);
  document.getElementById("editBootLink").value = selectedOpt?.dataset.link || safe(c.link_boot);
  document.getElementById("editBootId").value = safe(c.id_boot);

  document.getElementById("modalEditarBoot").showModal();
};

function setupEditarBoot() {
  document.getElementById("editBootSelect").addEventListener("change", (e) => {
    const link = e.target.selectedOptions[0]?.dataset.link || "";
    document.getElementById("editBootLink").value = link;
  });

  document.getElementById("formEditarBoot").addEventListener("submit", async (e) => {
    e.preventDefault();

    const id             = document.getElementById("editBootCuentaId").value;
    const proveedor_boot = document.getElementById("editBootSelect").value || null;
    const link_boot      = document.getElementById("editBootLink").value.trim() || null;
    const id_boot        = document.getElementById("editBootId").value.trim() || null;

    const { error } = await supabase
      .from("cuentas_propias")
      .update({ proveedor_boot, link_boot, id_boot })
      .eq("id_cuenta", id);

    if (error) {
      console.error(error);
      return alert("Error al guardar el boot.");
    }

    document.getElementById("modalEditarBoot").close();
    await loadCuentas();
  });
}

/* =========================
   MODAL OPEN — AGREGAR CLIENTE
========================= */
window.abrirModal = (idCuenta) => {
  document.getElementById("addCuentaId").value = idCuenta;

  const searchInput = document.getElementById("addClienteSearch");
  const hiddenInput = document.getElementById("addCliente");
  if (searchInput) { searchInput.value = ""; searchInput.classList.remove("selected"); }
  if (hiddenInput)  hiddenInput.value = "";
  document.getElementById("addPerfil").value = "";
  document.getElementById("addPin").value = "";
  document.getElementById("addFechaVencimiento").value = "";
  document.getElementById("addGanancia").value = "";

  document.getElementById("modalAgregarCliente").showModal();
  setTimeout(() => searchInput?.focus(), 80);
};

/* =========================
   BUSCADOR DE CLIENTE EN MODAL
========================= */
function setupClienteSearchModal() {
  const input    = document.getElementById("addClienteSearch");
  const dropdown = document.getElementById("addClienteDropdown");
  const hidden   = document.getElementById("addCliente");
  const modal    = document.getElementById("modalAgregarCliente");
  if (!input || !dropdown || !hidden) return;

  const clientesOrdenados = () => [...clientes]
    .filter(c => c && c.nombre)
    .sort((a, b) =>
      String(a.nombre || "").localeCompare(String(b.nombre || ""), "es", { sensitivity: "base" })
    );

  function renderOpciones(lista, query) {
    if (!lista.length) {
      dropdown.innerHTML = `<div class="cliente-empty">Sin resultados</div>`;
    } else {
      const qEscapada = query ? query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";
      const re = qEscapada ? new RegExp("(" + qEscapada + ")", "gi") : null;

      dropdown.innerHTML = lista.map(c => {
        const nombreSeguro = String(c.nombre || "");
        const nombreAttr = nombreSeguro.replaceAll('"', '');
        const nombreHtml = re ? nombreSeguro.replace(re, "<mark>$1</mark>") : nombreSeguro;
        return `<div class="cliente-option" data-id="${c.id_cliente}" data-nombre="${nombreAttr}">${nombreHtml}</div>`;
      }).join("");

      dropdown.querySelectorAll(".cliente-option").forEach(el => {
        el.addEventListener("click", () => {
          hidden.value = el.dataset.id;
          input.value  = el.dataset.nombre;
          input.classList.add("selected");
          dropdown.classList.remove("open");
        });
      });
    }
    dropdown.classList.add("open");
  }

  function filtrarYMostrar() {
    const q = input.value.trim();
    const lista = q
      ? clientesOrdenados().filter(c => String(c.nombre || "").toLowerCase().includes(q.toLowerCase()))
      : clientesOrdenados();
    renderOpciones(lista, q);
  }

  input.addEventListener("focus", filtrarYMostrar);
  input.addEventListener("click", filtrarYMostrar);

  input.addEventListener("input", () => {
    hidden.value = "";
    input.classList.remove("selected");
    filtrarYMostrar();
  });

  // Cierra solo cuando tocas fuera del buscador y de la lista (permite scrollear)
  (modal || document).addEventListener("click", (e) => {
    if (!input.contains(e.target) && !dropdown.contains(e.target)) {
      dropdown.classList.remove("open");
      if (!hidden.value) input.value = "";
    }
  });
}
/* =========================
   FORMATO DE ENTREGA BULL STREAMING (para VCP desde Cuentas)
========================= */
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

function construirFormatoCuenta(cuenta, perfil, pin, fechaVencimiento) {
  const servObj    = getServicio(cuenta);
  const plataforma = getPlataforma(cuenta) || "STREAMING";
  const nombreServ = servObj?.servicio || "";
  const esCompleta = /completa|privada/i.test(nombreServ);
  const esChatGPT  = /chatgpt|openai/i.test(plataforma);
  const esSpotify  = /spotify/i.test(plataforma);

  const emoji  = emojiPlataforma(plataforma);
  const titulo = esCompleta ? `${plataforma.toUpperCase()} Completa` : plataforma.toUpperCase();

  const lineasCaja = [];
  lineasCaja.push(`  👤 _USUARIO:_\n  \`${getCorreo(cuenta)}\``);

  if (safe(cuenta.contrasena)) {
    lineasCaja.push(`  🔐 _CONTRASEÑA:_\n  \`${safe(cuenta.contrasena)}\``);
  }

  if (perfil) {
    const etiquetaPerfil = esChatGPT ? "📂 _PROYECTO:_" : "👤 _PERFIL:_";
    lineasCaja.push(`  ${etiquetaPerfil} ${perfil}`);
  }

  if (pin) {
    lineasCaja.push(`  🔢 _PIN:_ \`${pin}\``);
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

  return `${emoji} *${titulo}* | _Datos de acceso_
━━━━━━━━━━━━━━━━━━━
┏━━━━━━━━━━━━━━━━━━┓
${lineasCaja.join("\n\n")}
┗━━━━━━━━━━━━━━━━━━┛

📅 _Vence:_ ${formatearFechaBonita(fechaVencimiento)}
🛡️ _Estado:_ Con Garantía
━━━━━━━━━━━━━━━━━━━
📌 _Importante:_
${reglas}
━━━━━━━━━━━━━━━━━━━
🍿 _GRACIAS POR CONFIAR EN BULL STREAMING_`;
}

/* =========================
   GUARDAR (Y OPCIONALMENTE ENTREGAR) CLIENTE DESDE CUENTA
========================= */
window.guardarClienteCuenta = async (entregar = false) => {
  const idCuenta  = document.getElementById("addCuentaId").value;
  const idCliente = document.getElementById("addCliente").value;
  const perfil    = document.getElementById("addPerfil").value.trim();
  const pin       = document.getElementById("addPin").value.trim();
  const fecha     = document.getElementById("addFechaVencimiento").value;
  const ganancia  = document.getElementById("addGanancia").value;

  if (!idCliente) return alert("Selecciona un cliente de la lista.");
  if (!perfil || !fecha) return alert("Completa Perfil y Fecha de vencimiento.");

  const cuenta = cuentas.find(c => c.id_cuenta === idCuenta);
  if (!cuenta) return;

  // Verificar duplicado en esta cuenta
  const clientesCuenta = getClientes(cuenta);
  const dupPerfil = clientesCuenta.some(
    v => safe(v.perfil).toLowerCase() === perfil.toLowerCase()
  );
  const dupCliente = clientesCuenta.some(
    v => v.id_cliente === idCliente && v.fecha_vencimiento === fecha
  );

  if (dupPerfil) {
    const seguir = confirm(`⚠️ Ya existe un cliente con el perfil "${perfil}" en esta cuenta.\n\n¿Deseas guardarlo de todos modos?`);
    if (!seguir) return;
  } else if (dupCliente) {
    const seguir = confirm(`⚠️ Este cliente ya está registrado en esta cuenta con la misma fecha de vencimiento.\n\n¿Deseas guardarlo de todos modos?`);
    if (!seguir) return;
  }

  const { error } = await supabase.from("ventas").insert([{
    id_venta:          crypto.randomUUID(),
    tipo_venta:        "VCP",
    id_cliente:        idCliente,
    plataforma:        getPlataforma(cuenta),
    id_servicio:       cuenta.id_servicio,
    usuario_correo:    cuenta.correo_cuenta,
    perfil,
    pin:               pin || null,
    fecha_registro:    new Date().toISOString().split("T")[0],
    fecha_vencimiento: fecha,
    ganancia:          parseFloat(ganancia || 0),
    estado:            "Activa"
  }]);

  if (error) {
    console.error(error);
    return alert("Error al guardar la venta: " + error.message);
  }

  document.getElementById("modalAgregarCliente").close();
  mostrarToastVenta({
    cliente: clientesMap[idCliente]?.nombre || "Sin cliente",
    cuenta: `${getPlataforma(cuenta)} (${cuenta.correo_cuenta})`,
    fecha
  });
  await loadVentas();
  applyView();

  if (entregar) {
    const msg = construirFormatoCuenta(cuenta, perfil, pin, fecha);
    const cliente = clientesMap[idCliente];
    const tel = safe(cliente?.whatsapp).replace(/\D/g, "");

    if (!tel) {
      try { await navigator.clipboard.writeText(msg); } catch {}
      alert("✔ Venta guardada.\n⚠️ Este cliente no tiene WhatsApp registrado; el formato ya se copió al portapapeles.");
      return;
    }

    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
  }
};

/* =========================
   MODAL CLOSE
========================= */
function setupModalClose() {
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-modal-close]");
    if (!btn) return;
    const modal = document.getElementById(btn.dataset.modalClose);
    if (modal) modal.close();
  });
}

/* =========================
   EDITAR CLIENTE/VENTA
========================= */
function setupEditarCliente() {
  const form = document.getElementById("formEditarCliente");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id     = document.getElementById("editVentaId").value;
    const perfil = document.getElementById("editPerfil").value;
    const fecha  = document.getElementById("editFechaVencimiento").value;

    await supabase.from("ventas")
      .update({ perfil, fecha_vencimiento: fecha })
      .eq("id_venta", id);

    document.getElementById("modalEditarCliente").close();
    await loadVentas();
    applyView();
  });
}

window.editarVenta = (id) => {
  const v = ventas.find(x => x.id_venta === id);
  if (!v) return;
  document.getElementById("editVentaId").value          = id;
  document.getElementById("editPerfil").value           = v.perfil || "";
  document.getElementById("editFechaVencimiento").value = v.fecha_vencimiento || "";
  document.getElementById("modalEditarCliente").showModal();
};

/* =========================
   EDITAR FECHA DE CUENTA
========================= */
function setupEditarCuentaFecha() {
  const form = document.getElementById("formEditarCuentaFecha");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id    = document.getElementById("editCuentaFechaId").value;
    const fecha = document.getElementById("editCuentaFechaVencimiento").value;

    await supabase.from("cuentas_propias")
      .update({ fecha_vencimiento: fecha })
      .eq("id_cuenta", id);

    document.getElementById("modalEditarCuentaFecha").close();
    await loadCuentas();
  });
}

window.editarFecha = (id) => {
  const c = cuentas.find(x => x.id_cuenta === id);
  if (!c) return;
  document.getElementById("editCuentaFechaId").value          = id;
  document.getElementById("editCuentaFechaVencimiento").value = c.fecha_vencimiento || "";
  document.getElementById("modalEditarCuentaFecha").showModal();
};

/* =========================
   FILTRO DE PLATAFORMA
========================= */
function setupPlatformOptions() {
  const select = document.getElementById("filterPlatform");
  if (!select) return;

  const currentValue = select.value;
  const set = new Set();
  cuentas.forEach(c => { const p = getPlataforma(c); if (p) set.add(p); });

  select.innerHTML = `<option value="">Todas las plataformas</option>`;
  [...set].sort().forEach(p => {
    select.innerHTML += `<option value="${p}">${p}</option>`;
  });

  const exists = [...select.options].some(opt => opt.value === currentValue);
  if (exists) select.value = currentValue;
}

/* =========================
   WHATSAPP PROVEEDOR
========================= */
window.whatsappProveedor = (id) => {
  const c = cuentas.find(x => x.id_cuenta === id);
  const p = proveedoresMap[c.proveedor];
  const tel = safe(p?.telefono || p?.celular || p?.whatsapp).replace(/\D/g, "");
  if (!tel) return alert("Proveedor sin número");
  const msg = `Hola Bull Streaming desea renovar ${getCorreo(c)} (${getServicio(c)?.servicio})`;
  window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`);
};

/* =========================
   EDITAR CORREO (solo afecta a este servicio)
========================= */
window.editarCorreo = async (id) => {
  const c = cuentas.find(x => x.id_cuenta === id);
  const nuevo = prompt("Nuevo correo", getCorreo(c));
  if (!nuevo) return;

  await supabase.from("ventas")
    .update({ usuario_correo: nuevo.trim() })
    .eq("usuario_correo", getCorreo(c))
    .eq("id_servicio", c.id_servicio);

  await supabase.from("cuentas_propias")
    .update({ correo_cuenta: nuevo.trim() })
    .eq("id_cuenta", id);

  await loadVentas();
  await loadCuentas();
};

/* =========================
   ELIMINAR CUENTA (solo afecta a este servicio)
========================= */
window.eliminarCuenta = async (id) => {
  const c = cuentas.find(x => x.id_cuenta === id);
  if (!confirm("¿Eliminar esta cuenta y sus clientes asociados?")) return;

  await supabase.from("ventas")
    .delete()
    .eq("usuario_correo", getCorreo(c))
    .eq("id_servicio", c.id_servicio);

  await supabase.from("cuentas_propias")
    .delete()
    .eq("id_cuenta", id);

  await loadVentas();
  await loadCuentas();
};

window.eliminarVenta = async (id) => {
  if (!confirm("¿Eliminar este cliente de la cuenta?")) return;
  await supabase.from("ventas").delete().eq("id_venta", id);
  await loadVentas();
  applyView();
};

/* =========================
   SEARCH + FILTER + SORT
========================= */
function applyView() {
  let data = [...cuentas];

  const q = (document.getElementById("search")?.value || "").toLowerCase();
  if (q) {
    data = data.filter(c =>
      getCorreo(c).toLowerCase().includes(q) ||
      safe(c.proveedor).toLowerCase().includes(q) ||
      getPlataforma(c).toLowerCase().includes(q)
    );
  }

  const platform = document.getElementById("filterPlatform")?.value;
  if (platform) data = data.filter(c => getPlataforma(c) === platform);

  const sort = document.getElementById("sortBy")?.value;
  if (sort === "recientes") {
    data.sort((a, b) => {
      const da = new Date(a.created_at || a.fecha_compra || 0).getTime();
      const db = new Date(b.created_at || b.fecha_compra || 0).getTime();
      return db - da;
    });
  }
  if (sort === "fecha_vencimiento") {
    data.sort((a, b) => (parseDate(a.fecha_vencimiento)?.getTime() || 0) - (parseDate(b.fecha_vencimiento)?.getTime() || 0));
  }
  if (sort === "disponibilidad") {
    data.sort((a, b) => getDisponibilidad(b).free - getDisponibilidad(a).free);
  }

  render(data);
}

function setupEvents() {
  document.getElementById("search")?.addEventListener("input", applyView);
  document.getElementById("sortBy")?.addEventListener("change", applyView);
  document.getElementById("filterPlatform")?.addEventListener("change", applyView);
}

/* =========================
   TOAST FLOTANTE (3s, deslizable a la derecha o con X)
========================= */
function mostrarToastVenta({ cliente, cuenta, fecha }) {
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    document.body.appendChild(container);
  }

  const toast = document.createElement("div");
  toast.className = "sale-toast";
  toast.innerHTML = `
    <div class="sale-toast-icon">✓</div>
    <div class="sale-toast-body">
      <div class="sale-toast-title">Venta registrada</div>
      <div class="sale-toast-meta">
        <b>${cliente || "Sin cliente"}</b> · ${cuenta || "-"}<br>
        Vence: ${fecha || "-"}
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

  // Deslizar hacia la derecha para cerrar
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
