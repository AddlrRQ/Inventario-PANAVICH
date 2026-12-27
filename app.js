// ============================================================
// CONFIGURACIÓN: Pega aquí el enlace CSV publicado de tu Google Sheet
// (Archivo -> Compartir -> Publicar en la web -> Valores separados por comas .csv)
// ============================================================
const GOOGLE_SHEET_CSV_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vSiP-OeKPsOGGoOVQGzmsw3lhBw4tw8AxBiGhs5uEgvEwXc6lbFjt0EMMIGzHiRb3iI46gmzoyna3iP/pub?gid=0&single=true&output=csv";

const STORAGE_KEY = "panavich_inventario_v1";

// Catálogo oficial de categorías (Código -> Nombre visible)
const CATEGORIES = [
  { code: "ABA", name: "Abarrotes" },
  
  { code: "DES", name: "Desayuno y Preparados" },
  { code: "BEB", name: "Bebidas Gaseosas, aguas, etc" },
  { code: "REG", name: "Regulados y controlados" },
  { code: "PAN", name: "Panadería" },
  { code: "PAS", name: "Pastelería" },
  { code: "VAR", name: "Varios" }
];

// Datos de prueba mientras configuras tu enlace de Google Sheets
const DEMO_PRODUCTS = [
  { nombre: "Coca Cola 1/2 L (Vidrio)", categoria: "GA", precio: 2.00, etiquetas: "gaseosa kola chica retornable" },
  { nombre: "Coca Cola 1 L (Vidrio)", categoria: "GA", precio: 3.50, etiquetas: "gaseosa kola litro retornable" },
  { nombre: "Coca Cola 1 1/2 L (Plástico)", categoria: "GA", precio: 5.50, etiquetas: "gaseosa kola grande descartable" },
  { nombre: "Coca Cola 3 L (Plástico)", categoria: "GA", precio: 10.50, etiquetas: "gaseosa kola familiar descartable" },
  { nombre: "Coca Cola 1/2 L (Plástico)", categoria: "GA", precio: 2.50, etiquetas: "gaseosa kola personal descartable" },
  { nombre: "Café Pasado", categoria: "CA", precio: 2.50, etiquetas: "caliente taza bebida" },
  { nombre: "Empanada de Carne", categoria: "DP", precio: 3.50, etiquetas: "calentar salado horno" },
  { nombre: "Pan Francés (Unidad)", categoria: "PN", precio: 0.30, etiquetas: "pan desayuno" },
  { nombre: "Pan Ciabatta (Unidad)", categoria: "PN", precio: 0.40, etiquetas: "pan desayuno" },
  { nombre: "Leche Gloria Azul (Lata)", categoria: "LA", precio: 4.20, etiquetas: "leche tarro evaporada" }
];

// Estado de la aplicación
let allProducts = [];
let activeCategory = "Todos";
let fuse = null;

// Referencias del DOM
const searchInput = document.getElementById("searchInput");
const clearBtn = document.getElementById("clearBtn");
const resultsList = document.getElementById("resultsList");
const emptyState = document.getElementById("emptyState");
const filterScroll = document.getElementById("filterScroll");
const refreshBtn = document.getElementById("refreshBtn");
const statusDot = document.getElementById("statusDot");
const statusText = document.getElementById("statusText");

// --- Utilidades ---
function normalizeText(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatPrice(value) {
  const num = Number(value);
  if (Number.isNaN(num)) return "S/ 0.00";
  return `S/ ${num.toFixed(2)}`;
}

function setStatus(type, message) {
  statusDot.className = "status-dot";
  if (type === "loading") statusDot.classList.add("loading");
  if (type === "offline") statusDot.classList.add("offline");
  statusText.textContent = message;
}

// Traduce el código (ej. "GA") o el nombre (ej. "GASEOSAS") a su categoría oficial
function resolveCategory(rawValue) {
  const cleaned = String(rawValue || "").trim();
  if (!cleaned) return { code: "OT", name: "Otros" };

  const norm = normalizeText(cleaned);
  const found = CATEGORIES.find(
    (c) => normalizeText(c.code) === norm || normalizeText(c.name) === norm
  );

  if (found) return found;
  return { code: "", name: cleaned };
}

// --- Parser CSV robusto (soporta comas dentro de comillas en Etiquetas) ---
function parseCSV(csvText) {
  const rows = [];
  let row = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const char = csvText[i];
    const next = csvText[i + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      row.push(current);
      current = "";
    } else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") i++;
      row.push(current);
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
      current = "";
    } else {
      current += char;
    }
  }
  if (current.length > 0 || row.length > 0) {
    row.push(current);
    if (row.some((cell) => cell.trim() !== "")) rows.push(row);
  }

  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => normalizeText(h));
  const idxNombre = headers.findIndex((h) => h.includes("nombre") || h.includes("producto"));
  const idxCategoria = headers.findIndex((h) => h.includes("categoria") || h === "cat");
  const idxPrecio = headers.findIndex((h) => h.includes("precio"));
  const idxEtiquetas = headers.findIndex((h) => h.includes("etiqueta") || h.includes("tag"));
  const idxDisponible = headers.findIndex((h) => h.includes("disponible") || h.includes("estado"));

  if (idxNombre === -1 || idxPrecio === -1) return [];

  const parsed = [];
  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i];
    const nombre = (cols[idxNombre] || "").trim();
    if (!nombre) continue;

    // Si existe columna Disponible y dice NO / AGOTADO / FALSE, se omite
    if (idxDisponible !== -1) {
      const disp = normalizeText(cols[idxDisponible]);
      if (["no", "false", "0", "agotado"].includes(disp)) continue;
    }

    const categoria = idxCategoria !== -1 && cols[idxCategoria]
      ? cols[idxCategoria].trim()
      : "OT";

    const rawPrice = (cols[idxPrecio] || "0")
      .replace(/[^\d.,]/g, "")
      .replace(",", ".");
    const precio = parseFloat(rawPrice) || 0;

    const etiquetas = idxEtiquetas !== -1 && cols[idxEtiquetas]
      ? cols[idxEtiquetas].trim()
      : "";

    parsed.push({ nombre, categoria, precio, etiquetas });
  }

  return parsed;
}

// --- Preparación de datos y buscador ---
function prepareProducts(items) {
  const prepared = items
    .map((item) => {
      const cat = resolveCategory(item.categoria);
      const nombreNorm = normalizeText(item.nombre);
      return {
        ...item,
        categoria: cat.name,
        categoriaCodigo: cat.code,
        nombreNorm,
        nombreWords: nombreNorm.split(/\s+/).filter(Boolean),
        categoriaNorm: normalizeText(cat.name),
        categoriaCodigoNorm: normalizeText(cat.code),
        etiquetasNorm: normalizeText(item.etiquetas)
      };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { sensitivity: "base" }));

  allProducts = prepared;

  if (typeof Fuse !== "undefined") {
    fuse = new Fuse(allProducts, {
      keys: [
        { name: "nombreNorm", weight: 0.70 },
        { name: "etiquetasNorm", weight: 0.20 },
        { name: "categoriaNorm", weight: 0.10 }
      ],
      threshold: 0.28,
      ignoreLocation: true,
      minMatchCharLength: 2
    });
  }

  renderCategories();
  renderResults();
}

// --- Resaltar letras coincidentes (insensible a tildes) ---
function highlightMatch(originalText, query) {
  const cleanQuery = normalizeText(query);
  if (!cleanQuery) return escapeHtml(originalText);

  const tokens = cleanQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return escapeHtml(originalText);

  const origChars = Array.from(originalText);
  const normChars = origChars.map((ch) => normalizeText(ch));
  const normJoined = normChars.join("");

  const highlightMask = new Array(origChars.length).fill(false);

  tokens.forEach((token) => {
    let start = 0;
    while (true) {
      const idx = normJoined.indexOf(token, start);
      if (idx === -1) break;
      for (let i = idx; i < idx + token.length && i < highlightMask.length; i++) {
        highlightMask[i] = true;
      }
      start = idx + token.length;
    }
  });

  let html = "";
  let inBold = false;
  for (let i = 0; i < origChars.length; i++) {
    if (highlightMask[i] && !inBold) {
      html += "<strong>";
      inBold = true;
    } else if (!highlightMask[i] && inBold) {
      html += "</strong>";
      inBold = false;
    }
    html += escapeHtml(origChars[i]);
  }
  if (inBold) html += "</strong>";
  return html;
}

// --- Renderizado de filtros inferiores ---
function renderCategories() {
  const officialNames = CATEGORIES.map((c) => c.name);
  const extraNames = Array.from(
    new Set(
      allProducts
        .map((p) => p.categoria)
        .filter((name) => name && !officialNames.includes(name))
    )
  ).sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" }));

  const categories = ["Todos", ...officialNames, ...extraNames];

  if (!categories.includes(activeCategory)) {
    activeCategory = "Todos";
  }

  filterScroll.innerHTML = categories
    .map(
      (cat) => `
      <button
        type="button"
        class="filter-chip ${cat === activeCategory ? "active" : ""}"
        data-category="${escapeHtml(cat)}"
      >
        ${escapeHtml(cat)}
      </button>
    `
    )
    .join("");
}

// --- Renderizado de lista de productos ---
function renderResults() {
  const rawQuery = searchInput.value;
  const query = normalizeText(rawQuery);

  clearBtn.classList.toggle("hidden", rawQuery.length === 0);

  let items = allProducts;

  if (query.length > 0) {
    const tokens = query.split(/\s+/).filter(Boolean);

    // Nivel 1: Coincidencia exacta (sin tildes, soporta varias palabras como "coca vidrio")
    const exactMatches = allProducts.filter((p) =>
      tokens.every(
        (t) =>
          p.nombreNorm.includes(t) ||
          p.etiquetasNorm.includes(t) ||
          p.categoriaNorm.includes(t) ||
          (t.length >= 2 && p.categoriaCodigoNorm === t)
      )
    );

    if (exactMatches.length > 0) {
      // Ordenar por relevancia: 1) empieza con la búsqueda, 2) palabra empieza con la búsqueda, 3) contiene en nombre, 4) etiqueta/categoría
      const getRank = (p) => {
        if (p.nombreNorm.startsWith(query)) return 0;
        if (tokens.every((t) => p.nombreWords.some((w) => w.startsWith(t)))) return 1;
        if (tokens.every((t) => p.nombreNorm.includes(t))) return 2;
        return 3;
      };

      items = exactMatches.sort((a, b) => {
        const diff = getRank(a) - getRank(b);
        return diff !== 0
          ? diff
          : a.nombre.localeCompare(b.nombre, "es", { sensitivity: "base" });
      });
    } else if (fuse && query.length >= 3) {
      // Nivel 2: Respaldo tolerante a errores tipográficos (ej. "asucar", "coka", "enpanada")
      items = fuse.search(query).map((r) => r.item);
    } else {
      items = [];
    }
  }

  if (activeCategory !== "Todos") {
    items = items.filter((p) => p.categoria === activeCategory);
  }

  if (items.length === 0) {
    resultsList.classList.add("hidden");
    emptyState.classList.remove("hidden");
    return;
  }

  resultsList.classList.remove("hidden");
  emptyState.classList.add("hidden");

  resultsList.innerHTML = items
    .map(
      (item) => `
      <div class="product-row" role="listitem">
        <div class="product-info">
          <div class="product-name">${highlightMatch(item.nombre, rawQuery)}</div>
          <div class="product-category">${escapeHtml(item.categoria)}</div>
        </div>
        <div class="product-price">${formatPrice(item.precio)}</div>
      </div>
    `
    )
    .join("");
}

// --- Sincronización con Google Sheets y caché local ---
async function syncFromSheet({ manual = false } = {}) {
  if (!GOOGLE_SHEET_CSV_URL) {
    prepareProducts(DEMO_PRODUCTS);
    setStatus("ok", "Modo demostración");
    return;
  }

  setStatus("loading", "Actualizando...");
  refreshBtn.classList.add("spinning");

  try {
    const separator = GOOGLE_SHEET_CSV_URL.includes("?") ? "&" : "?";
    const response = await fetch(`${GOOGLE_SHEET_CSV_URL}${separator}t=${Date.now()}`, {
      cache: "no-store"
    });

    if (!response.ok) throw new Error("Error al descargar el Sheet");

    const csvText = await response.text();
    const products = parseCSV(csvText);

    if (products.length === 0) {
      throw new Error("La hoja está vacía o los encabezados no coinciden");
    }

    localStorage.setItem(STORAGE_KEY, JSON.stringify(products));
    prepareProducts(products);
    setStatus("ok", "Sincronizado");
  } catch (err) {
    console.warn("No se pudo sincronizar:", err.message);
    const cached = localStorage.getItem(STORAGE_KEY);
    if (cached) {
      prepareProducts(JSON.parse(cached));
      setStatus("offline", "Sin conexión (guardado)");
    } else {
      prepareProducts(DEMO_PRODUCTS);
      setStatus("offline", "Sin conexión");
    }
    if (manual) {
      alert("No se pudieron descargar los precios. Verifica tu conexión o el enlace del Google Sheet.");
    }
  } finally {
    refreshBtn.classList.remove("spinning");
  }
}

// --- Eventos de Interacción ---
searchInput.addEventListener("input", renderResults);

searchInput.addEventListener("focus", () => {
  document.body.classList.add("keyboard-open");
});

searchInput.addEventListener("blur", () => {
  setTimeout(() => {
    if (document.activeElement !== searchInput) {
      document.body.classList.remove("keyboard-open");
    }
  }, 120);
});

clearBtn.addEventListener("mousedown", (e) => e.preventDefault());
clearBtn.addEventListener("click", () => {
  searchInput.value = "";
  renderResults();
  searchInput.focus();
});

filterScroll.addEventListener("click", (e) => {
  const btn = e.target.closest(".filter-chip");
  if (!btn) return;
  activeCategory = btn.dataset.category;
  renderCategories();
  renderResults();
  window.scrollTo({ top: 0, behavior: "smooth" });
});

refreshBtn.addEventListener("click", () => syncFromSheet({ manual: true }));

window.addEventListener("online", () => syncFromSheet());
window.addEventListener("offline", () => setStatus("offline", "Sin conexión (guardado)"));

// --- Inicio de la app ---
function init() {
  const cached = localStorage.getItem(STORAGE_KEY);
  if (cached) {
    try {
      prepareProducts(JSON.parse(cached));
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }

  syncFromSheet();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      console.warn("Error registrando Service Worker:", err);
    });
  }
}

init();
