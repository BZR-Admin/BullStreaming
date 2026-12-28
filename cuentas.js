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

// Estado de UI (sin lag + mantiene tarjetas abiertas y scroll)
const openCards = new Set();
const PAGE_SIZE = 50;
let currentFiltered = [];
let visibleLimit = PAGE_SIZE;
let searchTimer = null;

async function init() {
  const user = await requireAuth();
  if (!user) return;

  setupEvents();
  setupModalClose();
  setupClienteSearchModal();
  setupEditarCliente();
  setupRenovarCuenta();
  setupEditarCuenta();
  setupEditarBoot();

  // Carga las 6 tablas en paralelo para abrir al instante
  await Promise.all([
    loadClientes(),
    loadProveedores(),
    loadServicios(),
    loadBoots(),
    loadVentas(),
    loadCuentasDataOnly()
  ]);

  setupPlatformOptions();
  applyView(true);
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

function escapeHtml(value) {
  return safe(value)
    .replace(/&/g, "&" + "amp;")
    .replace(/</g, "&" + "lt;")
    .replace(/>/g, "&" + "gt;")
    .replace(/"/g, "&" + "quot;")
    .replace(/'/g, "&" + "#39;");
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

function formatearFechaLegible(v) {
  const d = parseDate(v);
  if (!d) return safe(v) || "-";
  const meses = ["ene.", "feb.", "mar.", "abr.", "may.", "jun.", "jul.", "ago.", "sep.", "oct.", "nov.", "dic."];
  return `${d.getDate()} ${meses[d.getMonth()]} ${d.getFullYear()}`;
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
  const { data } = await supabase.from("clientes").select("id_cliente, nombre, whatsapp");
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

async function loadCuentasDataOnly() {
  const { data } = await supabase.from("cuentas_propias").select("*");
  cuentas = data || [];
}

// Recarga manteniendo tarjetas abiertas y posición de scroll
async function reloadPreservingUI({ reloadCuentas = true, reloadVentas = false } = {}) {
  const scrollY = window.scrollY;
  const tasks = [];
  if (reloadCuentas) tasks.push(loadCuentasDataOnly());
  if (reloadVentas)  tasks.push(loadVentas());
  await Promise.all(tasks);

  setupPlatformOptions();
  applyView(false);
  requestAnimationFrame(() => window.scrollTo(0, scrollY));
}

/* =========================
   HELPERS CUENTA
========================= */
function getCorreo(c)     { return safe(c.correo_cuenta); }
function getServicio(c)   { return serviciosMap[c.id_servicio]; }
function getPlataforma(c) { return serviciosMap[c.id_servicio]?.plataforma || ""; }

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
      if (vPlatNorm === platNorm || vPlatNorm.includes(platNorm) || platNorm.includes(vPlatNorm)) return true;
      if (raizCuenta.length >= 3 && raizCuenta === raizVenta) return true;
    }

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
   RENDER (POR BLOQUES DE 50)
========================= */
function buildCardHtml(c) {
  const id             = safe(c.id_cuenta);
  const correo         = getCorreo(c);
  const contrasena     = safe(c.contrasena);
  const servicio       = getServicio(c);
  const disp           = getDisponibilidad(c);
  const clientesCuenta = getClientes(c).sort((a, b) => {
    const da = parseDate(a.fecha_vencimiento)?.getTime() ?? Infinity;
    const db = parseDate(b.fecha_vencimiento)?.getTime() ?? Infinity;
    return da - db;
  });
  const color          = colorByDate(c.fecha_vencimiento);
  const isOpen         = openCards.has(id);

  const tipoReg   = safe(c.tipo_registro) === "Renovación" ? "Renovación" : "Nuevo";
  const tipoClase = tipoReg === "Renovación" ? "renovacion" : "nuevo";

  const idBoot   = safe(c.id_boot);
  const linkBoot = safe(c.link_boot);
  const provBoot = safe(c.proveedor_boot);

  const passHtml = contrasena ? `
    <div class="boot-block">
      <div class="boot-row">
        <span class="boot-label">🔐 Clave</span>
        <div class="boot-value-wrap">
          <span class="boot-value">${escapeHtml(contrasena)}</span>
          <button class="btn-copy" type="button" data-copy="${escapeHtml(contrasena)}" title="Copiar clave">📋</button>
        </div>
      </div>
    </div>
  ` : "";

  const bootHtml = (idBoot || linkBoot || provBoot) ? `
    <div class="boot-block">
      ${provBoot ? `
        <div class="boot-row">
          <span class="boot-label">🖥️ Boot</span>
          <span style="margin-left:auto; font-size:13px; font-weight:600; color:rgba(255,255,255,0.7);">${escapeHtml(provBoot)}</span>
        </div>
      ` : ""}
      ${idBoot ? `
        <div class="boot-row">
          <span class="boot-label">🔑 ID Boot</span>
          <div class="boot-value-wrap">
            <span class="boot-value">${escapeHtml(idBoot)}</span>
            <button class="btn-copy" type="button" data-copy="${escapeHtml(idBoot)}" title="Copiar ID">📋</button>
          </div>
        </div>
      ` : ""}
      ${linkBoot ? `
        <div class="boot-row">
          <span class="boot-label">🔗 Link</span>
          <a class="boot-link" href="${escapeHtml(linkBoot)}" target="_blank" rel="noopener">Abrir boot ↗</a>
        </div>
      ` : ""}
    </div>
  ` : "";

  const clientesHtml = clientesCuenta.map(v => {
    const vencido = diffDays(v.fecha_vencimiento) <= 0;
    const nombre  = escapeHtml(clientesMap[v.id_cliente]?.nombre || "Sin cliente");
    const perfil  = escapeHtml(v.perfil) + (v.pin ? ` (PIN: ${escapeHtml(v.pin)})` : "");
    const fecha   = escapeHtml(formatearFechaLegible(v.fecha_vencimiento));
    const sep     = `<span style="color:rgba(255,255,255,0.28); margin:0 5px;">|</span>`;

    return `
      <div class="cliente-row">
        <span>
          <b style="color:#34d399;">${nombre}</b>${sep}<span style="color:#fbbf24;">${perfil}</span>${sep}<span style="color:${vencido ? "#ff4d6d; font-weight:700;" : "#ffffff;"}">${fecha}</span>
        </span>
        <div style="display:flex; gap:6px;">
          <button type="button" data-action="entregar-venta" data-id="${escapeHtml(v.id_venta)}" title="Enviar formato">📲</button>
          <button type="button" data-action="editar-venta" data-id="${escapeHtml(v.id_venta)}">Editar</button>
          <button type="button" data-action="eliminar-venta" data-id="${escapeHtml(v.id_venta)}">Eliminar</button>
        </div>
      </div>
    `;
  }).join("");

  return `
    <div class="card ${color}" data-id-cuenta="${escapeHtml(id)}" data-correo="${escapeHtml(correo.toLowerCase())}">
      <div class="card-header">
        <div>
          <h3>${escapeHtml(getPlataforma(c))}</h3>
          <p style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <span><b>Correo:</b> ${escapeHtml(correo)}</span>
            ${correo ? `<button class="btn-copy" type="button" data-copy="${escapeHtml(correo)}" title="Copiar correo">📋</button>` : ""}
          </p>
          <p><b>Proveedor:</b> ${escapeHtml(c.proveedor)}</p>
          <p>${escapeHtml(servicio?.servicio || "Servicio")}</p>
          <p><b>Vence:</b> ${escapeHtml(formatearFechaLegible(c.fecha_vencimiento))}</p>
        </div>
        <div class="status-col">
          <div style="display:flex; align-items:center; gap:6px;">
            <div class="status ${disp.full ? "red" : "green"}"></div>
            <p style="margin:0;">${disp.usadas}/${disp.max}</p>
          </div>
          <span class="reg-badge ${tipoClase}">${tipoReg}</span>
        </div>
      </div>

      <div class="card-body ${isOpen ? "" : "hidden"}">
        ${passHtml}
        ${bootHtml}

        <div class="btn-grid">
          <button type="button" data-action="renovar-cuenta" data-id="${escapeHtml(id)}">🔁 Renovar</button>
          <button type="button" data-action="editar-cuenta" data-id="${escapeHtml(id)}">✏️ Editar cuenta</button>
          <button type="button" data-action="whatsapp-prov" data-id="${escapeHtml(id)}">💬 Proveedor</button>
          <button type="button" data-action="editar-boot" data-id="${escapeHtml(id)}">🖥️ Boot</button>
          <button type="button" data-action="eliminar-cuenta" data-id="${escapeHtml(id)}">🗑️ Eliminar</button>
        </div>

        <hr>

        <h4>Clientes</h4>
        ${clientesHtml || `<p style="opacity:0.5; font-size:13px;">Sin clientes asignados.</p>`}

        ${!disp.full ? `
          <button type="button" data-action="agregar-cliente" data-id="${escapeHtml(id)}" style="width:100%; margin-top:10px;">
            + Agregar cliente
          </button>
        ` : ""}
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
        <h3>Sin cuentas encontradas</h3>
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

/* =========================
   DEEP LINK
========================= */
function handleDeepLink() {
  const params    = new URLSearchParams(location.search);
  const platParam = params.get("plataforma");
  const qParam    = params.get("q");
  const sortParam = params.get("sort");

  let changed = false;

  if (platParam) {
    const selPlat = document.getElementById("filterPlatform");
    if (selPlat && [...selPlat.options].some(o => o.value === platParam)) {
      selPlat.value = platParam;
      changed = true;
    }
  }

  if (qParam) {
    const inpSearch = document.getElementById("search");
    if (inpSearch) {
      inpSearch.value = qParam;
      changed = true;
    }
  }

  if (sortParam) {
    const selSort = document.getElementById("sortBy");
    if (selSort && [...selSort.options].some(o => o.value === sortParam)) {
      selSort.value = sortParam;
      changed = true;
    }
  }

  if (changed) applyView(true);

  const correoParam = params.get("correo");
  if (!correoParam) return;

  const target = correoParam.trim().toLowerCase();
  const idx = currentFiltered.findIndex(c => getCorreo(c).toLowerCase() === target);
  if (idx === -1) return;

  if (idx >= visibleLimit) {
    visibleLimit = idx + 10;
    render(currentFiltered);
  }

  const card = document.querySelector(`.card[data-correo="${CSS.escape(target)}"]`);
  if (!card) return;

  const id = card.dataset.idCuenta;
  if (id) openCards.add(id);
  card.querySelector(".card-body")?.classList.remove("hidden");
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  card.classList.add("highlight");
  setTimeout(() => card.classList.remove("highlight"), 2500);
}
/* =========================
   RENOVAR CUENTA RÁPIDO
========================= */
function abrirRenovarCuenta(id) {
  const c = cuentas.find(x => x.id_cuenta === id);
  if (!c) return;
  document.getElementById("renovarCuentaId").value    = id;
  document.getElementById("renovarCuentaFecha").value = c.fecha_vencimiento || "";
  document.getElementById("modalRenovarCuenta").showModal();
}

function setupRenovarCuenta() {
  document.getElementById("formRenovarCuenta")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id    = document.getElementById("renovarCuentaId").value;
    const fecha = document.getElementById("renovarCuentaFecha").value;
    const c     = cuentas.find(x => x.id_cuenta === id);
    if (!c || !fecha) return;

    const { error } = await supabase
      .from("cuentas_propias")
      .update({
        fecha_vencimiento: fecha,
        tipo_registro: "Renovación",
        updated_at: new Date().toISOString()
      })
      .eq("id_cuenta", id);

    if (error) return alert("Error al renovar cuenta: " + error.message);

    document.getElementById("modalRenovarCuenta").close();
    await reloadPreservingUI({ reloadCuentas: true });

    mostrarToast({
      tipo: "success",
      titulo: "Cuenta renovada",
      cliente: getPlataforma(c),
      cuenta: getCorreo(c),
      fecha
    });
  });
}

/* =========================
   EDITAR CUENTA COMPLETA (Servicio/Plataforma, Correo, Clave, Fecha)
========================= */
function abrirEditarCuenta(id) {
  const c = cuentas.find(x => x.id_cuenta === id);
  if (!c) return;

  const sel = document.getElementById("editCuentaServicio");
  const ordenados = [...servicios].sort((a, b) =>
    `${a.plataforma} ${a.servicio}`.localeCompare(`${b.plataforma} ${b.servicio}`, "es", { sensitivity: "base" })
  );

  sel.innerHTML = ordenados.map(s => `
    <option value="${escapeHtml(s.id_servicio)}">
      ${escapeHtml(s.plataforma)} — ${escapeHtml(s.servicio)} (${s.cantidad || 0} perf.)
    </option>
  `).join("");

  document.getElementById("editCuentaId").value       = id;
  sel.value                                           = safe(c.id_servicio);
  document.getElementById("editCuentaCorreo").value   = getCorreo(c);
  document.getElementById("editCuentaClave").value    = safe(c.contrasena);
  document.getElementById("editCuentaFecha").value    = c.fecha_vencimiento || "";

  document.getElementById("modalEditarCuenta").showModal();
}

function setupEditarCuenta() {
  document.getElementById("formEditarCuenta")?.addEventListener("submit", async (e) => {
    e.preventDefault();

    const id            = document.getElementById("editCuentaId").value;
    const nuevoServId   = document.getElementById("editCuentaServicio").value;
    const nuevoCorreo   = document.getElementById("editCuentaCorreo").value.trim();
    const nuevaClave    = document.getElementById("editCuentaClave").value.trim();
    const nuevaFecha    = document.getElementById("editCuentaFecha").value;

    const c = cuentas.find(x => x.id_cuenta === id);
    if (!c) return;

    const oldCorreo = getCorreo(c);
    const oldServId = safe(c.id_servicio);
    const nuevaPlat = serviciosMap[nuevoServId]?.plataforma || getPlataforma(c);

    // 1. Actualizar cuenta propia
    const { error } = await supabase
      .from("cuentas_propias")
      .update({
        id_servicio: nuevoServId,
        correo_cuenta: nuevoCorreo,
        contrasena: nuevaClave || null,
        fecha_vencimiento: nuevaFecha,
        updated_at: new Date().toISOString()
      })
      .eq("id_cuenta", id);

    if (error) return alert("Error al guardar cuenta: " + error.message);

    // 2. Si cambió correo o servicio/plataforma, actualizar ventas vinculadas
    let cambioVinculo = (nuevoCorreo !== oldCorreo) || (nuevoServId !== oldServId);
    if (cambioVinculo) {
      await supabase
        .from("ventas")
        .update({
          usuario_correo: nuevoCorreo,
          id_servicio: nuevoServId,
          plataforma: nuevaPlat,
          updated_at: new Date().toISOString()
        })
        .eq("usuario_correo", oldCorreo)
        .eq("id_servicio", oldServId);
    }

    document.getElementById("modalEditarCuenta").close();
    await reloadPreservingUI({ reloadCuentas: true, reloadVentas: cambioVinculo });
  });
}

/* =========================
   EDITAR BOOT
========================= */
function abrirEditarBoot(id) {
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
  document.getElementById("editBootId").value   = safe(c.id_boot);

  document.getElementById("modalEditarBoot").showModal();
}

function setupEditarBoot() {
  document.getElementById("editBootSelect")?.addEventListener("change", (e) => {
    document.getElementById("editBootLink").value = e.target.selectedOptions[0]?.dataset.link || "";
  });

  document.getElementById("formEditarBoot")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id             = document.getElementById("editBootCuentaId").value;
    const proveedor_boot = document.getElementById("editBootSelect").value || null;
    const link_boot      = document.getElementById("editBootLink").value.trim() || null;
    const id_boot        = document.getElementById("editBootId").value.trim() || null;

    const { error } = await supabase
      .from("cuentas_propias")
      .update({ proveedor_boot, link_boot, id_boot, updated_at: new Date().toISOString() })
      .eq("id_cuenta", id);

    if (error) return alert("Error al guardar el boot.");
    document.getElementById("modalEditarBoot").close();
    await reloadPreservingUI({ reloadCuentas: true });
  });
}

/* =========================
   AGREGAR CLIENTE
========================= */
function abrirModalAgregarCliente(idCuenta) {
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
}

function setupClienteSearchModal() {
  const input    = document.getElementById("addClienteSearch");
  const dropdown = document.getElementById("addClienteDropdown");
  const hidden   = document.getElementById("addCliente");
  const modal    = document.getElementById("modalAgregarCliente");
  if (!input || !dropdown || !hidden) return;

  const clientesOrdenados = () => [...clientes]
    .filter(c => c && c.nombre)
    .sort((a, b) => String(a.nombre || "").localeCompare(String(b.nombre || ""), "es", { sensitivity: "base" }));

  function renderOpciones(lista, query) {
    if (!lista.length) {
      dropdown.innerHTML = `<div class="cliente-empty">Sin resultados</div>`;
    } else {
      const qEscapada = query ? query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";
      const re = qEscapada ? new RegExp("(" + qEscapada + ")", "gi") : null;

      dropdown.innerHTML = lista.map(c => {
        const nombreSeguro = String(c.nombre || "");
        const nombreAttr = escapeHtml(nombreSeguro);
        const nombreHtml = re ? escapeHtml(nombreSeguro).replace(re, "<mark>$1</mark>") : escapeHtml(nombreSeguro);
        return `<div class="cliente-option" data-id="${escapeHtml(c.id_cliente)}" data-nombre="${nombreAttr}">${nombreHtml}</div>`;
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

  (modal || document).addEventListener("click", (e) => {
    if (!input.contains(e.target) && !dropdown.contains(e.target)) {
      dropdown.classList.remove("open");
      if (!hidden.value) input.value = "";
    }
  });
}

/* =========================
   FORMATO DE ENTREGA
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
  if (safe(cuenta.contrasena)) lineasCaja.push(`  🔐 _CONTRASEÑA:_\n  \`${safe(cuenta.contrasena)}\``);
  if (perfil) lineasCaja.push(`  ${esChatGPT ? "📂 _PROYECTO:_" : "👤 _PERFIL:_"} ${perfil}`);
  if (pin) lineasCaja.push(`  🔢 _PIN:_ \`${pin}\``);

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

async function entregarFormatoVenta(idVenta) {
  const v = ventas.find(x => x.id_venta === idVenta);
  if (!v) return;
  const cuenta = cuentas.find(c =>
    getCorreo(c).toLowerCase() === safe(v.usuario_correo).toLowerCase() &&
    safe(c.id_servicio) === safe(v.id_servicio)
  ) || cuentas.find(c => getCorreo(c).toLowerCase() === safe(v.usuario_correo).toLowerCase());
  if (!cuenta) return;

  const msg = construirFormatoCuenta(cuenta, safe(v.perfil), safe(v.pin), safe(v.fecha_vencimiento));
  const tel = safe(clientesMap[v.id_cliente]?.whatsapp).replace(/\D/g, "");
  if (!tel) {
    try { await navigator.clipboard.writeText(msg); } catch {}
    alert("⚠️ Este cliente no tiene WhatsApp registrado; el formato se copió al portapapeles.");
    return;
  }
  window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
}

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

  const clientesCuenta = getClientes(cuenta);
  if (clientesCuenta.some(v => safe(v.perfil).toLowerCase() === perfil.toLowerCase())) {
    if (!confirm(`⚠️ Ya existe el perfil "${perfil}" en esta cuenta.\n\n¿Guardar de todos modos?`)) return;
  } else if (clientesCuenta.some(v => v.id_cliente === idCliente && v.fecha_vencimiento === fecha)) {
    if (!confirm(`⚠️ Este cliente ya está registrado con la misma fecha.\n\n¿Guardar de todos modos?`)) return;
  }

  const nowIso = new Date().toISOString();
  const { error } = await supabase.from("ventas").insert([{
    id_venta:          crypto.randomUUID(),
    tipo_venta:        "VCP",
    tipo_registro:     "Nuevo",
    id_cliente:        idCliente,
    plataforma:        getPlataforma(cuenta),
    id_servicio:       cuenta.id_servicio,
    usuario_correo:    cuenta.correo_cuenta,
    perfil,
    pin:               pin || null,
    fecha_registro:    nowIso.split("T")[0],
    fecha_vencimiento: fecha,
    ganancia:          parseFloat(ganancia || 0),
    estado:            "Activa",
    updated_at:        nowIso,
    ultima_venta_at:   nowIso
  }]);

  if (error) return alert("Error al guardar la venta: " + error.message);

  document.getElementById("modalAgregarCliente").close();
  mostrarToast({
    tipo: "success",
    titulo: "Venta registrada",
    cliente: clientesMap[idCliente]?.nombre || "Sin cliente",
    cuenta: `${getPlataforma(cuenta)} (${cuenta.correo_cuenta})`,
    fecha
  });

  await reloadPreservingUI({ reloadCuentas: false, reloadVentas: true });

  if (entregar) {
    const msg = construirFormatoCuenta(cuenta, perfil, pin, fecha);
    const tel = safe(clientesMap[idCliente]?.whatsapp).replace(/\D/g, "");
    if (!tel) {
      try { await navigator.clipboard.writeText(msg); } catch {}
      alert("✔ Venta guardada.\n⚠️ Sin WhatsApp registrado; formato copiado al portapapeles.");
      return;
    }
    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
  }
};

/* =========================
   EDITAR CLIENTE (PERFIL, PIN, FECHA)
========================= */
function abrirEditarVenta(id) {
  const v = ventas.find(x => x.id_venta === id);
  if (!v) return;
  document.getElementById("editVentaId").value          = id;
  document.getElementById("editPerfil").value           = safe(v.perfil);
  document.getElementById("editPin").value              = safe(v.pin);
  document.getElementById("editFechaVencimiento").value = safe(v.fecha_vencimiento);
  document.getElementById("modalEditarCliente").showModal();
}

function setupEditarCliente() {
  document.getElementById("formEditarCliente")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id     = document.getElementById("editVentaId").value;
    const perfil = document.getElementById("editPerfil").value.trim();
    const pin    = document.getElementById("editPin").value.trim();
    const fecha  = document.getElementById("editFechaVencimiento").value;

    const { error } = await supabase.from("ventas")
      .update({
        perfil,
        pin: pin || null,
        fecha_vencimiento: fecha,
        updated_at: new Date().toISOString()
      })
      .eq("id_venta", id);

    if (error) return alert("Error al guardar perfil: " + error.message);

    document.getElementById("modalEditarCliente").close();
    await reloadPreservingUI({ reloadCuentas: false, reloadVentas: true });
  });
}

/* =========================
   ELIMINAR CUENTA / CLIENTE
========================= */
async function eliminarCuenta(id) {
  const c = cuentas.find(x => x.id_cuenta === id);
  if (!c || !confirm("¿Eliminar esta cuenta y sus clientes asociados?")) return;

  await supabase.from("ventas")
    .delete()
    .eq("usuario_correo", getCorreo(c))
    .eq("id_servicio", c.id_servicio);

  await supabase.from("cuentas_propias").delete().eq("id_cuenta", id);

  openCards.delete(id);
  await reloadPreservingUI({ reloadCuentas: true, reloadVentas: true });

  mostrarToast({
    tipo: "danger",
    titulo: "Cuenta eliminada",
    cliente: getPlataforma(c),
    cuenta: getCorreo(c),
    fecha: c.fecha_vencimiento
  });
}

async function eliminarVenta(id) {
  const v = ventas.find(x => x.id_venta === id);
  if (!v || !confirm("¿Eliminar este cliente de la cuenta?")) return;

  await supabase.from("ventas").delete().eq("id_venta", id);
  await reloadPreservingUI({ reloadCuentas: false, reloadVentas: true });

  mostrarToast({
    tipo: "danger",
    titulo: "Registro eliminado",
    cliente: clientesMap[v.id_cliente]?.nombre || "Sin cliente",
    cuenta: `${safe(v.plataforma)} (${safe(v.usuario_correo)})`,
    fecha: v.fecha_vencimiento
  });
}

/* =========================
   WHATSAPP PROVEEDOR
========================= */
function whatsappProveedor(id) {
  const c = cuentas.find(x => x.id_cuenta === id);
  if (!c) return;
  const p = proveedoresMap[c.proveedor];
  const tel = safe(p?.telefono || p?.celular || p?.whatsapp).replace(/\D/g, "");
  if (!tel) return alert("Proveedor sin número");
  const msg = `Hola Bull Streaming desea renovar ${getCorreo(c)} (${getServicio(c)?.servicio})`;
  window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
}

/* =========================
   FILTROS + EVENTOS (DELEGACIÓN)
========================= */
function setupPlatformOptions() {
  const select = document.getElementById("filterPlatform");
  if (!select) return;

  const currentValue = select.value;
  const set = new Set();
  cuentas.forEach(c => { const p = getPlataforma(c); if (p) set.add(p); });

  select.innerHTML = `<option value="">Todas las plataformas</option>` +
    [...set].sort().map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("");

  if ([...select.options].some(opt => opt.value === currentValue)) {
    select.value = currentValue;
  }
}

function applyView(resetLimit = false) {
  if (resetLimit) visibleLimit = PAGE_SIZE;

  let data = [...cuentas];

  const q = safe(document.getElementById("search")?.value).toLowerCase();
  if (q) {
    data = data.filter(c =>
      getCorreo(c).toLowerCase().includes(q) ||
      safe(c.proveedor).toLowerCase().includes(q) ||
      getPlataforma(c).toLowerCase().includes(q) ||
      safe(getServicio(c)?.servicio).toLowerCase().includes(q)
    );
  }

  const platform = document.getElementById("filterPlatform")?.value;
  if (platform) data = data.filter(c => getPlataforma(c) === platform);

  const tipoReg = document.getElementById("filterTipoRegistro")?.value;
  if (tipoReg) {
    data = data.filter(c => {
      const tr = safe(c.tipo_registro) === "Renovación" ? "Renovación" : "Nuevo";
      return tr === tipoReg;
    });
  }

  const sort = document.getElementById("sortBy")?.value;
  if (sort === "recientes") {
    data.sort((a, b) => new Date(b.created_at || b.fecha_compra || 0).getTime() - new Date(a.created_at || a.fecha_compra || 0).getTime());
  } else if (sort === "ultimos_cambios") {
    data.sort((a, b) => new Date(b.updated_at || b.created_at || 0).getTime() - new Date(a.updated_at || a.created_at || 0).getTime());
  } else if (sort === "fecha_vencimiento") {
    data.sort((a, b) => (parseDate(a.fecha_vencimiento)?.getTime() || 0) - (parseDate(b.fecha_vencimiento)?.getTime() || 0));
  } else if (sort === "disponibilidad") {
    data.sort((a, b) => getDisponibilidad(b).free - getDisponibilidad(a).free);
  }

  currentFiltered = data;
  render(currentFiltered);
}

function setupEvents() {
  document.getElementById("search")?.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => applyView(true), 200);
  });
  document.getElementById("filterPlatform")?.addEventListener("change", () => applyView(true));
  document.getElementById("filterTipoRegistro")?.addEventListener("change", () => applyView(true));
  document.getElementById("sortBy")?.addEventListener("change", () => applyView(true));

  document.getElementById("container")?.addEventListener("click", async (e) => {
    if (e.target.id === "btnLoadMore") {
      visibleLimit += PAGE_SIZE;
      render(currentFiltered);
      return;
    }

    const copyBtn = e.target.closest("button[data-copy]");
    if (copyBtn) {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(copyBtn.dataset.copy);
        const orig = copyBtn.textContent;
        copyBtn.textContent = "✅";
        setTimeout(() => copyBtn.textContent = orig, 1500);
      } catch { alert("No se pudo copiar."); }
      return;
    }

    const btn = e.target.closest("button[data-action]");
    if (btn) {
      e.stopPropagation();
      const { action, id } = btn.dataset;
      if (action === "renovar-cuenta")  abrirRenovarCuenta(id);
      if (action === "editar-cuenta")   abrirEditarCuenta(id);
      if (action === "whatsapp-prov")   whatsappProveedor(id);
      if (action === "editar-boot")     abrirEditarBoot(id);
      if (action === "eliminar-cuenta") eliminarCuenta(id);
      if (action === "agregar-cliente") abrirModalAgregarCliente(id);
      if (action === "entregar-venta")  entregarFormatoVenta(id);
      if (action === "editar-venta")    abrirEditarVenta(id);
      if (action === "eliminar-venta")  eliminarVenta(id);
      return;
    }

    const header = e.target.closest(".card-header");
    if (header) {
      const card = header.closest(".card");
      const body = card?.querySelector(".card-body");
      if (!body) return;
      const isNowHidden = body.classList.toggle("hidden");
      const id = card.dataset.idCuenta;
      if (id) {
        if (isNowHidden) openCards.delete(id);
        else openCards.add(id);
      }
    }
  });
}

function setupModalClose() {
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-modal-close]");
    if (!btn) return;
    document.getElementById(btn.dataset.modalClose)?.close();
  });
}

/* =========================
   TOAST FLOTANTE (5s, deslizable)
========================= */
function mostrarToast({ tipo = "success", titulo = "Venta registrada", cliente, cuenta, fecha }) {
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
