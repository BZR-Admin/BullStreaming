import { requireAuth } from "./auth.js";
import { supabase } from "./supabase.js";

let servicios = [];
let proveedores = [];
let boots = [];

async function init() {
  const user = await requireAuth();
  if (!user) return;

  await Promise.all([loadServicios(), loadProveedores(), loadBoots()]);
  setupPlatformas();
  setupBoots();
  setupEvents();
}

init();

async function loadServicios() {
  const { data } = await supabase.from("conf_venta_cuenta_propia").select("*");
  servicios = data || [];
}

async function loadProveedores() {
  const { data } = await supabase.from("proveedores").select("*");
  proveedores = data || [];
}

async function loadBoots() {
  const { data } = await supabase.from("proveedor_boots").select("*");
  boots = data || [];
}

function setupPlatformas() {
  const select = document.getElementById("plataforma");
  select.innerHTML = `<option value="">Selecciona plataforma</option>`;

  const plataformas = [...new Set(servicios.map(s => s.plataforma).filter(Boolean))].sort();
  plataformas.forEach(p => {
    const opt = document.createElement("option");
    opt.value = p;
    opt.textContent = p;
    select.appendChild(opt);
  });

  resetSelect("servicio", "Selecciona servicio");
  resetSelect("proveedor", "Selecciona proveedor");
}

function setupServicios(plataforma) {
  const select = document.getElementById("servicio");
  select.innerHTML = `<option value="">Selecciona servicio</option>`;
  select.disabled = !plataforma;

  resetSelect("proveedor", "Selecciona proveedor");

  if (!plataforma) return;

  const filtrados = servicios.filter(s => s.plataforma === plataforma);
  filtrados.forEach(s => {
    const opt = document.createElement("option");
    opt.value = s.id_servicio;
    opt.textContent = s.servicio;
    select.appendChild(opt);
  });

  if (filtrados.length === 1) {
    select.value = filtrados[0].id_servicio;
    setupProveedores();
  }
}

function setupProveedores() {
  const select = document.getElementById("proveedor");
  select.innerHTML = `<option value="">Selecciona proveedor</option>`;
  select.disabled = false;

  const ordenados = [...proveedores].sort((a, b) =>
    String(a.proveedor || "").localeCompare(String(b.proveedor || ""), "es", { sensitivity: "base" })
  );

  ordenados.forEach(p => {
    const opt = document.createElement("option");
    opt.value = p.proveedor;
    opt.textContent = p.proveedor;
    opt.dataset.whatsapp = p.whatsapp || "";
    select.appendChild(opt);
  });
}

function setupBoots() {
  const select = document.getElementById("boot");
  select.innerHTML = `<option value="">Selecciona boot (opcional)</option>`;

  const ordenados = [...boots].sort((a, b) =>
    String(a.proveedor_boot || "").localeCompare(String(b.proveedor_boot || ""), "es", { sensitivity: "base" })
  );

  ordenados.forEach(b => {
    const opt = document.createElement("option");
    opt.value = b.proveedor_boot;
    opt.textContent = b.proveedor_boot;
    opt.dataset.link = b.link_boot || "";
    select.appendChild(opt);
  });
}

function resetSelect(id, placeholder) {
  const select = document.getElementById(id);
  select.innerHTML = `<option value="">${placeholder}</option>`;
  select.disabled = true;
}

function setupEvents() {
  document.getElementById("plataforma").addEventListener("change", (e) => {
    setupServicios(e.target.value);
  });

  document.getElementById("servicio").addEventListener("change", (e) => {
    if (e.target.value) setupProveedores();
    else resetSelect("proveedor", "Selecciona proveedor");
  });

  document.getElementById("boot").addEventListener("change", (e) => {
    const sel = e.target;
    const link = sel.selectedOptions[0]?.dataset.link || "";
    document.getElementById("linkBoot").value = link;
  });
}

/* =========================
   GUARDAR COMPRA (con control de duplicados inteligente)
========================= */
window.saveCompra = async () => {
  const btn = document.getElementById("btnSaveCompra");
  if (btn.disabled) return;

  const plataforma     = document.getElementById("plataforma").value;
  const id_servicio    = document.getElementById("servicio").value;
  const proveedorSel   = document.getElementById("proveedor");
  const proveedor      = proveedorSel.value;
  const whatsapp       = proveedorSel.selectedOptions[0]?.dataset.whatsapp || "";
  const correo         = document.getElementById("correo").value.trim();
  const contrasena     = document.getElementById("contrasena").value.trim();
  const vencimiento    = document.getElementById("vencimiento").value;
  const proveedor_boot = document.getElementById("boot").value;
  const link_boot      = document.getElementById("linkBoot").value.trim();
  const id_boot        = document.getElementById("idBoot").value.trim();

  if (!id_servicio || !proveedor || !correo || !vencimiento) {
    return alert("Por favor completa los campos obligatorios (Plataforma, Servicio, Proveedor, Correo y Vencimiento).");
  }

  btn.disabled = true;
  const textoOrig = btn.textContent;
  btn.textContent = "⏳ Guardando...";

  try {
    // Revisar si el correo ya existe en cuentas_propias
    const { data: existentes } = await supabase
      .from("cuentas_propias")
      .select("id_cuenta, id_servicio, correo_cuenta")
      .ilike("correo_cuenta", correo);

    if (existentes && existentes.length > 0) {
      const mismoServicio = existentes.find(c => c.id_servicio === id_servicio);
      if (mismoServicio) {
        alert(`❌ Cuenta duplicada: el correo "${correo}" ya está registrado para este mismo servicio.`);
        return;
      }

      // Existe en otra plataforma/servicio -> avisar y permitir guardar por separado
      const otrasPlats = existentes
        .map(c => servicios.find(s => s.id_servicio === c.id_servicio)?.plataforma || "otra plataforma")
        .join(", ");

      const seguir = confirm(
        `ℹ️ El correo "${correo}" ya existe en ${otrasPlats}.\n\nSe guardará por separado para ${plataforma} sin mezclar clientes.\n¿Deseas continuar?`
      );
      if (!seguir) return;
    }

    const compra = {
      id_cuenta:         crypto.randomUUID(),
      id_servicio,
      proveedor,
      whatsapp,
      correo_cuenta:     correo,
      contrasena:        contrasena || null,
      fecha_compra:      new Date().toISOString().split("T")[0],
      fecha_vencimiento: vencimiento,
      estado:            "Activa",
      proveedor_boot:    proveedor_boot || null,
      link_boot:         link_boot      || null,
      id_boot:           id_boot        || null,
    };

    const { error } = await supabase.from("cuentas_propias").insert([compra]);

    if (error) {
      console.error(error);
      return alert("Error al guardar la compra: " + error.message);
    }

    alert("✔ ¡Compra registrada correctamente!");
    limpiar();
  } finally {
    btn.disabled = false;
    btn.textContent = textoOrig;
  }
};

function limpiar() {
  document.getElementById("plataforma").value  = "";
  setupServicios("");
  document.getElementById("correo").value      = "";
  document.getElementById("contrasena").value  = "";
  document.getElementById("vencimiento").value = "";
  document.getElementById("boot").value        = "";
  document.getElementById("linkBoot").value    = "";
  document.getElementById("idBoot").value      = "";
}
