import { requireAuth } from "./auth.js";
import { supabase } from "./supabase.js";

let mode = "VI";
let todosLosClientes = [];
let confVI = [];
let confVCP = [];
let serviciosActuales = [];
let clienteSearchInitialized = false;
let isSaving = false;

/* =========================
   SAFE QUERY + HELPERS
========================= */
async function safeQuery(query) {
  const { data, error } = await query;
  if (error) {
    console.warn("Supabase error:", error.message);
    return [];
  }
  return data || [];
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&" + "amp;")
    .replace(/</g, "&" + "lt;")
    .replace(/>/g, "&" + "gt;")
    .replace(/"/g, "&" + "quot;")
    .replace(/'/g, "&" + "#39;");
}

/* =========================
   INIT EN PARALELO (SIN LAG)
========================= */
async function init() {
  const user = await requireAuth();
  if (!user) return;

  setupClienteSearch();

  const [clientesData, provData, viData, vcpData] = await Promise.all([
    safeQuery(supabase.from("clientes").select("id_cliente, nombre, whatsapp")),
    safeQuery(supabase.from("proveedores").select("proveedor")),
    safeQuery(supabase.from("conf_venta_perfiles_independientes").select("*")),
    safeQuery(supabase.from("conf_venta_cuenta_propia").select("*"))
  ]);

  todosLosClientes = clientesData
    .filter(c => c && c.nombre)
    .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), "es", { sensitivity: "base" }));

  confVI = viData;
  confVCP = vcpData;

  renderProveedores(provData);
  loadPlataformas();
}

init();

/* =========================
   CLIENTES — buscador con dropdown
========================= */
function setupClienteSearch() {
  if (clienteSearchInitialized) return;
  clienteSearchInitialized = true;

  const input    = document.getElementById("clienteSearch");
  const dropdown = document.getElementById("clienteDropdown");
  const hidden   = document.getElementById("cliente");
  if (!input || !dropdown || !hidden) return;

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
          seleccionarCliente(el.dataset.id, el.dataset.nombre);
        });
      });
    }
    dropdown.classList.add("open");
  }

  function seleccionarCliente(id, nombre) {
    hidden.value = id;
    input.value  = nombre;
    input.classList.add("selected");
    dropdown.classList.remove("open");
  }

  function filtrarYMostrar() {
    const q = input.value.trim().toLowerCase();
    const lista = q
      ? todosLosClientes.filter(c => String(c.nombre || "").toLowerCase().includes(q))
      : todosLosClientes;
    renderOpciones(lista, input.value.trim());
  }

  input.addEventListener("focus", filtrarYMostrar);
  input.addEventListener("click", filtrarYMostrar);
  input.addEventListener("input", () => {
    hidden.value = "";
    input.classList.remove("selected");
    filtrarYMostrar();
  });

  document.addEventListener("click", (e) => {
    if (!input.contains(e.target) && !dropdown.contains(e.target)) {
      dropdown.classList.remove("open");
      if (!hidden.value) input.value = "";
    }
  });
}

window.setClienteById = (id) => {
  const c = todosLosClientes.find(x => x.id_cliente === id);
  if (c) {
    document.getElementById("cliente").value = id;
    const input = document.getElementById("clienteSearch");
    input.value = c.nombre;
    input.classList.add("selected");
  }
};

/* =========================
   PLATAFORMAS Y SERVICIOS (INSTANTÁNEO DESDE MEMORIA)
========================= */
function getConfActual() {
  return mode === "VI" ? confVI : confVCP;
}

function loadPlataformas() {
  const data = getConfActual();
  const unique = [...new Set(data.map(d => d?.plataforma).filter(Boolean))].sort();

  const sel = document.getElementById("plataforma");
  sel.innerHTML = `<option value="">— Selecciona plataforma —</option>` +
    unique.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("");

  serviciosActuales = [];
  document.getElementById("servicio").innerHTML =
    `<option value="">— Selecciona servicio —</option>`;
}

window.loadServicios = () => {
  const plataforma = document.getElementById("plataforma").value;
  const sel = document.getElementById("servicio");
  sel.innerHTML = `<option value="">— Selecciona servicio —</option>`;
  serviciosActuales = [];

  if (!plataforma) return;

  const data = getConfActual().filter(s => s.plataforma === plataforma);
  serviciosActuales = data;

  sel.innerHTML += data
    .map(s => `<option value="${escapeHtml(s.id_servicio)}">${escapeHtml(s.servicio)}</option>`)
    .join("");

  if (data.length === 1) sel.value = data[0].id_servicio;
};

/* =========================
   PROVEEDORES
========================= */
function renderProveedores(data) {
  const sorted = [...data].sort((a, b) =>
    String(a.proveedor || "").localeCompare(String(b.proveedor || ""), "es", { sensitivity: "base" })
  );

  const sel = document.getElementById("proveedor");
  sel.innerHTML = `<option value="">— Selecciona proveedor —</option>` +
    sorted.map(p => `<option value="${escapeHtml(p.proveedor)}">${escapeHtml(p.proveedor)}</option>`).join("");
}

/* =========================
   CAMBIO DE MODO VI / VCP
========================= */
window.setMode = (m) => {
  mode = m;
  document.getElementById("btnVI").className  = m === "VI"  ? "active-vi"  : "";
  document.getElementById("btnVCP").className = m === "VCP" ? "active-vcp" : "";

  const badge = document.getElementById("modeBadge");
  badge.textContent = m;
  badge.className = m === "VCP" ? "mode-badge vcp" : "mode-badge";

  const btnSave = document.getElementById("btnSave");
  btnSave.className = m === "VCP" ? "btn-save vcp-mode" : "btn-save";

  document.querySelectorAll(".vcp-only").forEach(el => {
    el.style.display = m === "VCP" ? "block" : "none";
  });

  loadPlataformas();
};

/* =========================
   HELPERS DE PARSEO
========================= */
function normalizar(str) {
  return (str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function limpiarLinea(str) {
  return (str || "").replace(/[*_`]/g, "").trim();
}

function extraerCampo(texto, etiquetas) {
  const patron = new RegExp(`(?:${etiquetas})\\s*[:·-]\\s*([^\\n]+)?(?:\\n\\s*([^\\n]+))?`, "i");
  const m = texto.match(patron);
  if (!m) return "";
  const mismaLinea = limpiarLinea(m[1] || "");
  if (mismaLinea) return mismaLinea;
  const sigLinea = limpiarLinea(m[2] || "");
  if (!sigLinea || /^[┗━┏]/.test(sigLinea) || /:/.test(sigLinea)) return "";
  return sigLinea;
}

function parsearFechaEspanol(texto) {
  if (!texto) return "";
  const limpio = limpiarLinea(texto).toLowerCase();

  const iso = limpio.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;

  const dmy = limpio.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
  if (dmy) {
    const anio = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${anio}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  }

  const meses = {
    ene: "01", enero: "01",
    feb: "02", febrero: "02",
    mar: "03", marzo: "03",
    abr: "04", abril: "04",
    may: "05", mayo: "05",
    jun: "06", junio: "06",
    jul: "07", julio: "07",
    ago: "08", agosto: "08",
    sep: "09", sept: "09", septiembre: "09",
    oct: "10", octubre: "10",
    nov: "11", noviembre: "11",
    dic: "12", diciembre: "12"
  };

  const esp = limpio.match(/(\d{1,2})\s*(?:de\s+)?([a-z]+)\s*(?:de\s+)?(\d{4})?/);
  if (esp && meses[esp[2]]) {
    const dia = esp[1].padStart(2, "0");
    const mes = meses[esp[2]];
    const anio = esp[3] || String(new Date().getFullYear());
    return `${anio}-${mes}-${dia}`;
  }

  const d = new Date(limpio);
  if (!isNaN(d)) return d.toISOString().split("T")[0];
  return "";
}

function detectarPlataformaEnTexto(texto) {
  const sel = document.getElementById("plataforma");
  const textoNorm = normalizar(texto);
  const opciones = Array.from(sel.options).filter(o => o.value);
  opciones.sort((a, b) => normalizar(b.value).length - normalizar(a.value).length);

  for (const opt of opciones) {
    const optNorm = normalizar(opt.value);
    if (optNorm && textoNorm.includes(optNorm)) return opt.value;
  }
  return "";
}

/* =========================
   PARSER DE TEXTO (VI y VCP)
========================= */
window.parseText = async () => {
  const raw = document.getElementById("texto").value || "";
  const limpio = raw.replace(/[*_`]/g, "");

  const correo     = limpio.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/)?.[0] || "";
  const contrasena = extraerCampo(limpio, "contraseña|contrasena|clave|pass|password");
  const perfil     = extraerCampo(limpio, "perfil|proyecto");
  const pin        = extraerCampo(limpio, "pin");
  const idFormato  = extraerCampo(limpio, "\\bid\\b");
  const vencRaw    = extraerCampo(limpio, "vence|expira|vencimiento|caduca");
  const fechaISO   = parsearFechaEspanol(vencRaw);

  if (!correo) return alert("No se detectó correo en el texto.");

  document.getElementById("correo").value = correo;
  if (contrasena) document.getElementById("contrasena").value = contrasena;
  if (perfil)     document.getElementById("perfil").value     = perfil;
  if (pin)        document.getElementById("pin").value        = pin;
  if (idFormato)  document.getElementById("idFormato").value  = idFormato;
  if (fechaISO)   document.getElementById("vencimiento").value = fechaISO;

  const platDetectada = detectarPlataformaEnTexto(limpio);
  if (platDetectada) {
    document.getElementById("plataforma").value = platDetectada;
    loadServicios();

    if (/completa/i.test(limpio)) {
      const selServ = document.getElementById("servicio");
      const optComp = Array.from(selServ.options).find(o => /completa/i.test(o.textContent));
      if (optComp) selServ.value = optComp.value;
    }
  }

  if (mode === "VCP") {
    const ok = await validarCuenta(correo);
    if (!ok) return;
  }

  toggleParser();
};

/* =========================
   VALIDAR CUENTA (VCP)
========================= */
async function validarCuenta(correo) {
  const cuentas = await safeQuery(
    supabase.from("cuentas_propias").select("*").ilike("correo_cuenta", correo.trim())
  );

  if (!cuentas.length) {
    alert("❌ No se encontró la cuenta en Cuentas Propias.");
    return false;
  }

  const idServicioSel = document.getElementById("servicio").value;
  let cuenta = cuentas[0];

  if (cuentas.length > 1) {
    if (idServicioSel) {
      const exacta = cuentas.find(c => c.id_servicio === idServicioSel);
      if (exacta) cuenta = exacta;
    } else {
      alert("⚠️ Este correo pertenece a más de una plataforma. Selecciona primero la Plataforma y Servicio.");
      return false;
    }
  }

  const { count } = await supabase
    .from("ventas")
    .select("*", { count: "exact", head: true })
    .ilike("usuario_correo", correo.trim())
    .eq("tipo_venta", "VCP")
    .eq("id_servicio", cuenta.id_servicio);

  const conf = confVCP.find(s => s.id_servicio === cuenta.id_servicio);
  const capacidad = conf?.cantidad || 5;

  if (count >= capacidad) {
    alert(`❌ Cuenta llena (${count}/${capacidad}).`);
    return false;
  }

  document.getElementById("plataforma").value = conf?.plataforma || "";
  loadServicios();
  document.getElementById("servicio").value   = cuenta.id_servicio;
  document.getElementById("proveedor").value  = cuenta.proveedor || "";

  if (cuenta.contrasena && !document.getElementById("contrasena").value.trim()) {
    document.getElementById("contrasena").value = cuenta.contrasena;
  }

  return true;
}

/* =========================
   GUARDAR VENTA (VI guarda contraseña + PIN)
========================= */
window.saveVenta = async () => {
  if (isSaving) return;

  const correo     = document.getElementById("correo").value.trim();
  const contrasena = document.getElementById("contrasena").value.trim();
  const pin        = document.getElementById("pin").value.trim();

  if (mode === "VCP") {
    if (!correo) return alert("Ingresa el correo de la cuenta.");
    const ok = await validarCuenta(correo);
    if (!ok) return;
  }

  const nowIso = new Date().toISOString();

  const venta = {
    id_venta:          crypto.randomUUID(),
    tipo_venta:        mode,
    tipo_registro:     "Nuevo",
    id_cliente:        document.getElementById("cliente").value || null,
    plataforma:        document.getElementById("plataforma").value,
    id_servicio:       document.getElementById("servicio").value,
    usuario_correo:    correo,
    contrasena:        mode === "VI" ? (contrasena || null) : null,
    perfil:            document.getElementById("perfil").value.trim(),
    pin:               pin || null,
    fecha_vencimiento: document.getElementById("vencimiento").value,
    ganancia:          Number(document.getElementById("ganancia").value || 0),
    estado:            "Activa",
    fecha_registro:    nowIso.split("T")[0],
    updated_at:        nowIso,
    ultima_venta_at:   nowIso
  };

  if (!venta.plataforma || !venta.id_servicio || !venta.usuario_correo || !venta.fecha_vencimiento) {
    return alert("Por favor completa los campos obligatorios (Plataforma, Servicio, Correo y Vencimiento).");
  }

  const btnSave = document.getElementById("btnSave");
  isSaving = true;
  if (btnSave) { btnSave.disabled = true; btnSave.textContent = "Guardando..."; }

  try {
    const existentes = await safeQuery(
      supabase
        .from("ventas")
        .select("id_cliente, perfil, fecha_vencimiento")
        .ilike("usuario_correo", venta.usuario_correo)
        .eq("id_servicio", venta.id_servicio)
    );

    const dupPerfil = venta.perfil && existentes.some(
      v => (v.perfil || "").trim().toLowerCase() === venta.perfil.toLowerCase()
    );

    const dupExacta = existentes.some(
      v => v.id_cliente === venta.id_cliente && v.fecha_vencimiento === venta.fecha_vencimiento
    );

    if (dupPerfil) {
      if (!confirm(`⚠️ Ya existe una venta con el correo "${venta.usuario_correo}" y perfil "${venta.perfil}".\n\n¿Deseas guardarla de todos modos?`)) return;
    } else if (dupExacta) {
      if (!confirm(`⚠️ Ya existe una venta registrada para este cliente con el mismo correo y fecha de vencimiento.\n\n¿Deseas guardarla de todos modos?`)) return;
    }

    const { error } = await supabase.from("ventas").insert([venta]);
    if (error) {
      console.error(error);
      return alert("Error al guardar la venta: " + error.message);
    }

    const nombreCliente = todosLosClientes.find(c => c.id_cliente === venta.id_cliente)?.nombre || "Sin cliente";
    mostrarToastVenta({
      cliente: nombreCliente,
      cuenta: `${venta.plataforma} (${venta.usuario_correo})`,
      fecha: venta.fecha_vencimiento
    });
  } finally {
    isSaving = false;
    if (btnSave) { btnSave.disabled = false; btnSave.textContent = "💾 Guardar"; }
  }
};

/* =========================
   GENERADOR DE FORMATO BULL STREAMING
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

function construirFormatoEntrega() {
  const plataforma = document.getElementById("plataforma").value;
  const idServicio = document.getElementById("servicio").value;
  const correo     = document.getElementById("correo").value.trim();
  const contrasena = document.getElementById("contrasena").value.trim();
  const perfil     = document.getElementById("perfil").value.trim();
  const pin        = document.getElementById("pin").value.trim();
  const idFormato  = document.getElementById("idFormato").value.trim();
  const vence      = document.getElementById("vencimiento").value;

  if (!plataforma || !correo) {
    alert("Completa al menos Plataforma y Correo para generar el formato.");
    return null;
  }

  const servObj = serviciosActuales.find(s => s.id_servicio === idServicio);
  const nombreServ = servObj?.servicio || "";
  const esCompleta = /completa|privada/i.test(nombreServ);
  const esChatGPT  = /chatgpt|openai/i.test(plataforma);
  const esSpotify  = /spotify/i.test(plataforma);

  const emoji = emojiPlataforma(plataforma);
  const titulo = esCompleta
    ? `${plataforma.toUpperCase()} Completa`
    : plataforma.toUpperCase();

  const lineasCaja = [];
  lineasCaja.push(`  👤 _USUARIO:_\n  \`${correo}\``);

  if (contrasena) lineasCaja.push(`  🔐 _CONTRASEÑA:_\n  \`${contrasena}\``);
  if (perfil)     lineasCaja.push(`  ${esChatGPT ? "📂 _PROYECTO:_" : "👤 _PERFIL:_"} ${perfil}`);
  if (pin)        lineasCaja.push(`  🔢 _PIN:_ \`${pin}\``);
  if (idFormato)  lineasCaja.push(`  🆔 _ID:_ \`${idFormato}\``);

  let reglas = (servObj?.reglas || "").trim();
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

📅 _Vence:_ ${formatearFechaBonita(vence)}
🛡️ _Estado:_ Con Garantía
━━━━━━━━━━━━━━━━━━━
📌 _Importante:_
${reglas}
━━━━━━━━━━━━━━━━━━━
🍿 _GRACIAS POR CONFIAR EN BULL STREAMING_`;
}

/* =========================
   ENTREGAR POR WHATSAPP / COPIAR
========================= */
window.entregarWhatsApp = async () => {
  const msg = construirFormatoEntrega();
  if (!msg) return;

  const idCliente = document.getElementById("cliente").value;
  const cliente   = todosLosClientes.find(c => c.id_cliente === idCliente);
  const tel       = (cliente?.whatsapp || "").replace(/\D/g, "");

  if (!tel) {
    try { await navigator.clipboard.writeText(msg); } catch {}
    alert("⚠️ Este cliente no tiene WhatsApp registrado (o no seleccionaste cliente).\n\nEl formato ya se copió al portapapeles para que solo lo pegues.");
    return;
  }

  window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, "_blank");
};

window.copiarFormato = async () => {
  const msg = construirFormatoEntrega();
  if (!msg) return;

  try {
    await navigator.clipboard.writeText(msg);
    alert("📋 Formato copiado al portapapeles.");
  } catch {
    alert("No se pudo copiar automáticamente.");
  }
};

/* =========================
   LIMPIAR FORM
========================= */
window.limpiar = () => {
  const input = document.getElementById("clienteSearch");
  if (input) { input.value = ""; input.classList.remove("selected"); }
  document.getElementById("cliente").value      = "";
  document.getElementById("correo").value       = "";
  document.getElementById("contrasena").value   = "";
  document.getElementById("perfil").value       = "";
  document.getElementById("pin").value          = "";
  document.getElementById("idFormato").value    = "";
  document.getElementById("ganancia").value     = "";
  document.getElementById("vencimiento").value  = "";
  document.getElementById("plataforma").value   = "";
  serviciosActuales = [];
  document.getElementById("servicio").innerHTML =
    `<option value="">— Selecciona servicio —</option>`;
};

/* =========================
   TOAST FLOTANTE (5s, deslizable a la derecha o con X)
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
