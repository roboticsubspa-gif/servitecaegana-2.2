const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const nodemailer = require("nodemailer");
require("dotenv").config({
  path: path.join(__dirname, ".env"),
  /* Si Windows u otra herramienta ya definió ADMIN_*, sin esto se ignora tu .env */
  override: true
});

const db = require("./database");
const multer = require("multer");

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;

const dataDir = path.join(__dirname, "data");
const files = {
  profiles: path.join(dataDir, "profiles.json"),
  services: path.join(dataDir, "services.json"),
  bookings: path.join(dataDir, "bookings.json"),
  slots: path.join(dataDir, "slots.json"),
  vehiclePricing: path.join(dataDir, "vehicle-pricing.json")
};

const VEHICLE_CATEGORY_IDS = ["city", "suv", "pickup"];

const defaultServices = [
  { id: "svc_oil", name: "Cambio de aceite", description: "Servicio completo con revision de niveles y filtro de aceite." },
  { id: "svc_align", name: "Alineacion y balanceo", description: "Mejora la seguridad y extiende la vida util de tus neumaticos." },
  { id: "svc_brakes", name: "Frenos", description: "Diagnostico y mantencion de pastillas, discos y liquido de freno." },
  { id: "svc_diag", name: "Diagnostico general", description: "Escaner y revision para detectar fallas mecanicas y electronicas." }
];
const defaultSlots = ["09:00", "10:00", "11:00", "12:00", "14:00", "15:00", "16:00", "17:00"];

app.use(cors());
app.use(express.json());

function envValue(key, fallback) {
  const raw = process.env[key];
  if (raw === undefined || raw === null) {
    return fallback;
  }
  return String(raw).replace(/\r/g, "").trim();
}

/** Quita comillas envolventes si el .env las dejó literales (p. ej. \"clave\"). */
function unwrapEnvQuotes(value) {
  const s = String(value ?? "").trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1);
  }
  return s;
}

function smtpUserEffective() {
  return unwrapEnvQuotes(envValue("SMTP_USER", "")).trim().toLowerCase();
}

/** Gmail entrega la app password con espacios; el servidor las quita. */
function smtpPassEffective() {
  return unwrapEnvQuotes(envValue("SMTP_PASS", "")).replace(/\s+/g, "");
}

/** Evita intentar SMTP con valores del .env.example (falla y confunde al usuario). */
function smtpCredentialsConfigured() {
  const host = envValue("SMTP_HOST", "");
  const user = smtpUserEffective();
  const pass = smtpPassEffective();
  if (!host || !user || !pass) {
    return false;
  }
  const userBad = /tu_correo|@dominio\.com|ejemplo\.com|example\.com|changeme|your_email/i.test(user);
  const passBad = /tu_clave|your_password|changeme|placeholder/i.test(pass);
  return !userBad && !passBad;
}

function buildSmtpTransporter() {
  const user = smtpUserEffective();
  const pass = smtpPassEffective();
  const port = Number(envValue("SMTP_PORT", "587"));
  return nodemailer.createTransport({
    host: envValue("SMTP_HOST", "smtp.gmail.com"),
    port,
    secure: String(envValue("SMTP_SECURE", "false")).toLowerCase() === "true",
    auth: { user, pass },
    tls: { minVersion: "TLSv1.2" },
    requireTLS: port === 587
  });
}

/**
 * Prefijo público para src="assets/…" → imágenes fuera del disco de Render.
 * 1) Supabase Storage (recomendado): SUPABASE_PUBLIC_ASSETS_URL tras `npm run upload:assets`
 * 2) Opcional: EXTERNAL_ASSETS_BASE (CDN tipo jsDelivr)
 */
function publicAssetsUrlPrefix() {
  const supa = envValue("SUPABASE_PUBLIC_ASSETS_URL", "").trim();
  if (supa) {
    return String(supa).replace(/\s+/g, "").replace(/\/+$/, "") + "/";
  }
  const ext = envValue("EXTERNAL_ASSETS_BASE", "").trim();
  if (ext) {
    return String(ext).replace(/\s+/g, "").replace(/\/+$/, "") + "/";
  }
  return "";
}

function injectPublicAssetUrls(html) {
  const prefix = publicAssetsUrlPrefix();
  if (!prefix) {
    return html;
  }
  return html
    .replace(/src="assets\//g, `src="${prefix}`)
    .replace(/src='assets\//g, `src='${prefix}`);
}

function sendHtmlPage(res, relativeName) {
  const fp = path.join(__dirname, relativeName);
  if (!fs.existsSync(fp)) {
    return res.status(404).send("Not found");
  }
  const prefix = publicAssetsUrlPrefix();
  if (!prefix) {
    return res.sendFile(fp);
  }
  res.type("text/html").send(injectPublicAssetUrls(fs.readFileSync(fp, "utf8")));
}

app.get("/api/public-config", (_req, res) => {
  const raw = envValue("OWNER_WHATSAPP", envValue("BUSINESS_PHONE", "56976034758"));
  const digits = raw.replace(/[^\d]/g, "");
  const imgBase = publicAssetsUrlPrefix();
  const payload = { ownerWhatsapp: digits || "56976034758" };
  if (imgBase) {
    payload.imageAssetsBase = imgBase;
    payload.externalAssetsBase = imgBase;
  }
  res.json(payload);
});

/** Rutas relativas al bucket site-assets (solo si existen archivos en assets/ o se usa la API de subida). */
const DEFAULT_SITE_ASSET_KEYS = [];

function discoverSiteAssetObjectKeys() {
  const assetsDir = path.join(__dirname, "assets");
  const keys = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) {
      return;
    }
    for (const name of fs.readdirSync(dir)) {
      const fp = path.join(dir, name);
      const st = fs.statSync(fp);
      if (st.isDirectory()) {
        walk(fp);
      } else if (/\.(png|jpe?g|webp|gif|svg)$/i.test(name)) {
        keys.push(path.relative(assetsDir, fp).replace(/\\/g, "/"));
      }
    }
  }
  walk(assetsDir);
  if (keys.length) {
    return [...new Set(keys)].sort();
  }
  return [...DEFAULT_SITE_ASSET_KEYS];
}

function extensionTokenFromFilename(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ""));
  return m ? m[1].toLowerCase() : "";
}

function canonicalImageExt(ext) {
  if (ext === "jpeg") {
    return "jpg";
  }
  return ext;
}

function extensionFromImageMime(mime) {
  const m = String(mime || "").toLowerCase();
  if (m.includes("png")) {
    return "png";
  }
  if (m.includes("jpeg") || m === "image/jpg") {
    return "jpg";
  }
  if (m.includes("webp")) {
    return "webp";
  }
  if (m.includes("gif")) {
    return "gif";
  }
  if (m.includes("svg")) {
    return "svg";
  }
  return "";
}

app.get("/api/admin/site-assets/meta", (_req, res) => {
  try {
    const base = publicAssetsUrlPrefix().replace(/\/+$/, "");
    res.json({
      objectKeys: discoverSiteAssetObjectKeys(),
      supabaseStorage: db.usingSupabase(),
      publicAssetsUrl: base || null
    });
  } catch (err) {
    res.status(500).json({ message: err.message || "Error al listar rutas." });
  }
});

const siteAssetUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok =
      /^image\/(png|jpeg|pjpeg|gif|webp|svg\+xml)$/i.test(file.mimetype) || file.mimetype === "image/svg+xml";
    if (ok) {
      return cb(null, true);
    }
    cb(new Error("Tipo de archivo no permitido. Use imagen PNG, JPEG, WebP, GIF o SVG."));
  }
});

function verifyAdminFromHeaders(req) {
  const email = String(req.headers["x-admin-email"] || "")
    .trim()
    .toLowerCase();
  const password = String(req.headers["x-admin-password"] || "")
    .replace(/\r/g, "")
    .trim();
  const admin = getAdminCredentials();
  return Boolean(email && password && email === admin.email && password === admin.password);
}

app.post(
  "/api/admin/site-assets",
  (req, res, next) => {
    if (!verifyAdminFromHeaders(req)) {
      return res.status(401).json({
        message:
          "No autorizado. Use el mismo correo y clave de administrador; si acaba de abrir el sitio en una pestaña nueva, inicie sesión otra vez en esta pestaña."
      });
    }
    next();
  },
  siteAssetUpload.single("file"),
  async (req, res) => {
    try {
      if (!db.usingSupabase()) {
        return res.status(503).json({
          message:
            "Subida solo disponible con Supabase (SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY). También puede usar npm run upload:assets desde su ordenador."
        });
      }
      if (!req.file) {
        return res.status(400).json({ message: "Adjunte un archivo de imagen." });
      }
      const objectKey = String(req.body?.objectKey || "").trim();
      if (!objectKey) {
        return res.status(400).json({ message: "Indique la ruta del archivo en el sitio (p. ej. logo-ea.png)." });
      }
      const keyExt = canonicalImageExt(extensionTokenFromFilename(objectKey));
      const fileExt =
        canonicalImageExt(extensionTokenFromFilename(req.file.originalname)) ||
        canonicalImageExt(extensionFromImageMime(req.file.mimetype));
      if (!keyExt || !fileExt || keyExt !== fileExt) {
        return res.status(400).json({
          message:
            "La extensión del archivo debe coincidir con la ruta elegida (ej. logo-ea.png solo con un PNG)."
        });
      }
      await db.uploadSiteAsset(objectKey, req.file.buffer, req.file.mimetype);
      res.json({ ok: true, objectKey: objectKey.replace(/\\/g, "/").trim() });
    } catch (err) {
      res.status(400).json({ message: err.message || "No se pudo subir el archivo." });
    }
  }
);

function getAdminCredentials() {
  return {
    email: envValue("ADMIN_EMAIL", "admin@serviteca.cl").toLowerCase(),
    password: unwrapEnvQuotes(envValue("ADMIN_PASSWORD", "admin123"))
  };
}

/** Misma regla que el front (login y cruce de perfil). */
function normProfileEmail(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, "");
}

function ensureDataFiles() {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir);
  }
  if (!fs.existsSync(files.profiles)) {
    fs.writeFileSync(files.profiles, "[]", "utf8");
  }
  if (!fs.existsSync(files.bookings)) {
    fs.writeFileSync(files.bookings, "[]", "utf8");
  }
  if (!fs.existsSync(files.services)) {
    fs.writeFileSync(files.services, JSON.stringify(defaultServices, null, 2), "utf8");
  } else {
    try {
      const parsed = JSON.parse(fs.readFileSync(files.services, "utf8"));
      if (!Array.isArray(parsed) || parsed.length === 0) {
        fs.writeFileSync(files.services, JSON.stringify(defaultServices, null, 2), "utf8");
      }
    } catch {
      fs.writeFileSync(files.services, JSON.stringify(defaultServices, null, 2), "utf8");
    }
  }
  if (!fs.existsSync(files.slots)) {
    fs.writeFileSync(files.slots, JSON.stringify(defaultSlots, null, 2), "utf8");
  }
  if (!fs.existsSync(files.vehiclePricing)) {
    fs.writeFileSync(files.vehiclePricing, JSON.stringify({ prices: {} }, null, 2), "utf8");
  }
}

function id(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

db.initDatabase({
  files,
  defaultServices,
  defaultSlots,
  id
});

function isPastBooking(dateStr, timeStr) {
  const parts = String(dateStr).split("-").map(Number);
  const timeParts = String(timeStr).split(":").map((n) => Number(n));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return true;
  }
  const hh = Number.isFinite(timeParts[0]) ? timeParts[0] : 0;
  const mi = Number.isFinite(timeParts[1]) ? timeParts[1] : 0;
  const start = new Date(parts[0], parts[1] - 1, parts[2], hh, mi, 0, 0);
  return start.getTime() <= Date.now();
}

function isPgUniqueViolation(err) {
  return Boolean(err && (err.code === "23505" || /duplicate key|unique constraint/i.test(String(err.message || ""))));
}

app.post("/api/auth/login", async (req, res) => {
  const payload = req.body || {};
  const email = String(payload.email || "").trim().toLowerCase();
  const password = String(payload.password || "").replace(/\r/g, "").trim();

  if (!email || !password) {
    return res.status(400).json({ message: "Correo y clave son obligatorios." });
  }

  let profiles;
  try {
    profiles = await db.getProfiles();
  } catch (err) {
    console.error("[api/auth/login]", err);
    return res.status(500).json({ message: "No se pudo consultar perfiles." });
  }

  const admin = getAdminCredentials();

  if (email === admin.email) {
    if (password === admin.password) {
      return res.json({
        role: "admin",
        name: "Operación interna",
        email: admin.email
      });
    }
    const profileSameEmail = profiles.find((item) => normProfileEmail(item.email) === email);
    if (profileSameEmail) {
      const rutAsPassword = String(profileSameEmail.rut).replace(/\./g, "").toUpperCase();
      const providedPassword = password.replace(/\./g, "").toUpperCase();
      if (providedPassword === rutAsPassword) {
        return res.json({
          role: "cliente",
          name: profileSameEmail.name,
          email: profileSameEmail.email,
          profileId: profileSameEmail.id
        });
      }
    }
    return res.status(401).json({
      message:
        "Clave incorrecta. Si dispone de credenciales de servicio del taller, verifique la clave asignada. Los clientes registrados deben utilizar el RUT (con guión, sin puntos) como clave de acceso."
    });
  }

  const profile = profiles.find((item) => normProfileEmail(item.email) === email);

  if (!profile) {
    return res.status(401).json({ message: "Credenciales inválidas." });
  }

  const rutAsPassword = String(profile.rut).replace(/\./g, "").toUpperCase();
  const providedPassword = password.replace(/\./g, "").toUpperCase();
  if (providedPassword !== rutAsPassword) {
    return res.status(401).json({ message: "Credenciales inválidas." });
  }

  return res.json({
    role: "cliente",
    name: profile.name,
    email: profile.email,
    profileId: profile.id
  });
});

app.get("/api/profiles", async (_req, res) => {
  try {
    res.json(await db.getProfiles());
  } catch (err) {
    console.error("[api/profiles GET]", err);
    res.status(500).json({ message: err.message || "Error al leer perfiles." });
  }
});

app.post("/api/profiles", async (req, res) => {
  const payload = req.body || {};
  if (!payload.name || !payload.rut || !payload.email || !payload.phone || !payload.plate || !payload.vehicleModel) {
    return res.status(400).json({ message: "Faltan campos obligatorios de perfil." });
  }

  let profiles;
  try {
    profiles = await db.getProfiles();
  } catch (err) {
    console.error("[api/profiles POST]", err);
    return res.status(500).json({ message: "No se pudo consultar perfiles." });
  }

  const normalizedRut = String(payload.rut).trim().toUpperCase();
  const normalizedEmail = String(payload.email).trim().toLowerCase();
  const adminEmail = getAdminCredentials().email;
  if (normalizedEmail === adminEmail) {
    return res.status(409).json({
      message:
        "Este correo electrónico se encuentra reservado para el acceso interno del taller. Indique otro correo para el registro de cliente."
    });
  }
  const duplicated = profiles.some((p) => p.rut === normalizedRut || normProfileEmail(p.email) === normalizedEmail);

  if (duplicated) {
    return res.status(409).json({ message: "Ya existe un perfil con ese RUT o correo." });
  }

  const rawCat = String(payload.vehicleCategory || "city").trim().toLowerCase();
  const vehicleCategory = VEHICLE_CATEGORY_IDS.includes(rawCat) ? rawCat : "city";

  const profile = {
    id: id("profile"),
    name: String(payload.name).trim(),
    rut: normalizedRut,
    email: normalizedEmail,
    phone: String(payload.phone).trim(),
    plate: String(payload.plate).trim().toUpperCase(),
    vehicleModel: String(payload.vehicleModel).trim(),
    vehicleCategory
  };

  try {
    const saved = await db.createProfile(profile);
    return res.status(201).json(saved);
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      return res.status(409).json({ message: "Ya existe un perfil con ese RUT o correo." });
    }
    console.error("[api/profiles POST] create", err);
    return res.status(500).json({ message: err.message || "Error al guardar perfil." });
  }
});

async function removeProfileById(profileId, res) {
  if (!profileId) {
    return res.status(400).json({ message: "Identificador de perfil inválido." });
  }
  try {
    const result = await db.removeProfileById(profileId);
    if (!result.ok) {
      return res.status(result.status).json({ message: result.message });
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error("[api/profiles DELETE]", err);
    return res.status(500).json({ message: err.message || "Error al eliminar perfil." });
  }
}

app.delete("/api/profiles/:id", (req, res) => {
  return removeProfileById(String(req.params.id || "").trim(), res);
});

/** POST alternativo (mismos permisos que DELETE): algunos proxies bloquean DELETE. */
app.post("/api/profiles/remove", (req, res) => {
  const profileId = String((req.body && req.body.id) || "").trim();
  return removeProfileById(profileId, res);
});

app.get("/api/vehicle-pricing", async (_req, res) => {
  try {
    const { prices } = await db.mergeVehiclePricingWithServices();
    res.json({ prices });
  } catch (err) {
    console.error("[api/vehicle-pricing GET]", err);
    res.status(500).json({ message: err.message || "Error al leer precios." });
  }
});

app.post("/api/vehicle-pricing", async (req, res) => {
  const body = req.body || {};
  if (!body.prices || typeof body.prices !== "object") {
    return res.status(400).json({ message: "Se esperaba { prices: { ... } }." });
  }
  const cleaned = {};
  for (const [serviceId, row] of Object.entries(body.prices)) {
    if (!/^[\w-]+$/.test(serviceId)) {
      continue;
    }
    const out = { city: 0, suv: 0, pickup: 0 };
    for (const key of VEHICLE_CATEGORY_IDS) {
      if (row && row[key] !== undefined && row[key] !== null) {
        out[key] = Math.max(0, Math.round(Number(row[key]) || 0));
      }
    }
    cleaned[serviceId] = out;
  }
  try {
    await db.saveVehiclePrices(cleaned);
    const { prices } = await db.mergeVehiclePricingWithServices();
    res.json({ ok: true, prices });
  } catch (err) {
    console.error("[api/vehicle-pricing POST]", err);
    res.status(500).json({ message: err.message || "Error al guardar precios." });
  }
});

app.get("/api/services", async (_req, res) => {
  try {
    res.json(await db.getServices());
  } catch (err) {
    console.error("[api/services GET]", err);
    res.status(500).json({ message: err.message || "Error al leer servicios." });
  }
});

app.post("/api/services", async (req, res) => {
  const payload = req.body || {};
  if (!payload.name || !payload.description) {
    return res.status(400).json({ message: "Nombre y descripcion son obligatorios." });
  }
  let saved;
  if (payload.id) {
    let services;
    try {
      services = await db.getServices();
    } catch (err) {
      console.error("[api/services POST]", err);
      return res.status(500).json({ message: "No se pudo consultar servicios." });
    }
    const index = services.findIndex((service) => service.id === payload.id);
    if (index === -1) {
      return res.status(404).json({ message: "Servicio no encontrado." });
    }
    saved = { id: payload.id, name: String(payload.name).trim(), description: String(payload.description).trim() };
  } else {
    saved = { id: id("service"), name: String(payload.name).trim(), description: String(payload.description).trim() };
  }
  try {
    await db.saveService(saved);
    return res.json(saved);
  } catch (err) {
    console.error("[api/services POST] save", err);
    return res.status(500).json({ message: err.message || "Error al guardar servicio." });
  }
});

app.delete("/api/services/:id", async (req, res) => {
  try {
    await db.deleteService(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    console.error("[api/services DELETE]", err);
    res.status(500).json({ message: err.message || "Error al eliminar servicio." });
  }
});

app.get("/api/schedule", async (_req, res) => {
  try {
    const slots = (await db.getSlots()).slice().sort();
    res.json(slots);
  } catch (err) {
    console.error("[api/schedule GET]", err);
    res.status(500).json({ message: err.message || "Error al leer horarios." });
  }
});

app.post("/api/schedule", async (req, res) => {
  const slot = String(req.body.slot || "").trim();
  if (!slot) {
    return res.status(400).json({ message: "Horario invalido." });
  }
  try {
    const result = await db.addSlot(slot);
    if (result.conflict) {
      return res.status(409).json({ message: "Ese horario ya existe." });
    }
    return res.json(result.slots);
  } catch (err) {
    console.error("[api/schedule POST]", err);
    return res.status(500).json({ message: err.message || "Error al agregar horario." });
  }
});

app.delete("/api/schedule/:slot", async (req, res) => {
  const slot = decodeURIComponent(req.params.slot);
  try {
    const updated = await db.removeSlot(slot);
    res.json(updated);
  } catch (err) {
    console.error("[api/schedule DELETE]", err);
    res.status(500).json({ message: err.message || "Error al eliminar horario." });
  }
});

app.get("/api/bookings", async (_req, res) => {
  try {
    res.json(await db.getBookings());
  } catch (err) {
    console.error("[api/bookings GET]", err);
    res.status(500).json({ message: err.message || "Error al leer reservas." });
  }
});

app.post("/api/bookings", async (req, res) => {
  const payload = req.body || {};
  if (!payload.profileId || !payload.serviceId || !payload.date || !payload.time) {
    return res.status(400).json({ message: "Datos incompletos para la reserva." });
  }
  const profileIdNorm = String(payload.profileId).trim().toLowerCase();
  let profilesForCheck;
  try {
    profilesForCheck = await db.getProfiles();
  } catch (err) {
    console.error("[api/bookings POST] perfiles", err);
    return res.status(500).json({ message: "No se pudo validar el perfil. Intente de nuevo." });
  }
  const matchedProfile = (profilesForCheck || []).find(
    (p) => String(p.id || "")
      .trim()
      .toLowerCase() === profileIdNorm
  );
  if (!matchedProfile) {
    return res.status(400).json({
      message:
        "El perfil de la reserva no coincide con un cliente registrado. Cierre sesión y vuelva a entrar, o registre su perfil de nuevo."
    });
  }
  if (isPastBooking(payload.date, payload.time)) {
    return res.status(400).json({ message: "No se pueden reservar fechas u horarios pasados." });
  }
  const booking = {
    id: id("booking"),
    profileId: String(matchedProfile.id).trim(),
    serviceId: payload.serviceId,
    date: payload.date,
    time: payload.time,
    createdAt: new Date().toISOString()
  };
  try {
    const result = await db.createBookingIfFree(booking);
    if (result.conflict) {
      return res.status(409).json({ message: "Ese horario ya fue reservado. Elige otro disponible." });
    }
    return res.status(201).json(result.booking);
  } catch (err) {
    console.error("[api/bookings POST]", err);
    return res.status(500).json({ message: err.message || "Error al crear reserva." });
  }
});

async function removeBookingById(bookingId, res) {
  if (!bookingId) {
    return res.status(400).json({ message: "Identificador de reserva inválido." });
  }
  try {
    const result = await db.deleteBookingById(bookingId);
    if (!result.ok) {
      return res.status(result.status).json({ message: result.message });
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error("[api/bookings DELETE]", err);
    return res.status(500).json({ message: err.message || "Error al eliminar reserva." });
  }
}

app.delete("/api/bookings/:id", (req, res) => {
  return removeBookingById(String(req.params.id || "").trim(), res);
});

app.post("/api/bookings/remove", (req, res) => {
  const bookingId = String((req.body && req.body.id) || "").trim();
  return removeBookingById(bookingId, res);
});

app.patch("/api/bookings/:id", async (req, res) => {
  const bookingId = String(req.params.id || "").trim();
  if (!bookingId) {
    return res.status(400).json({ message: "Identificador de reserva inválido." });
  }
  const payload = req.body || {};
  let current;
  try {
    current = await db.findBookingById(bookingId);
  } catch (err) {
    console.error("[api/bookings PATCH]", err);
    return res.status(500).json({ message: "No se pudo leer la reserva." });
  }
  if (!current) {
    return res.status(404).json({ message: "Reserva no encontrada." });
  }
  const next = {
    ...current,
    profileId: payload.profileId !== undefined ? String(payload.profileId).trim() : current.profileId,
    serviceId: payload.serviceId !== undefined ? String(payload.serviceId).trim() : current.serviceId,
    date: payload.date !== undefined ? String(payload.date).trim() : current.date,
    time: payload.time !== undefined ? String(payload.time).trim() : current.time
  };
  if (!next.profileId || !next.serviceId || !next.date || !next.time) {
    return res.status(400).json({ message: "Datos incompletos para la reserva." });
  }
  const movedDateOrTime = next.date !== current.date || next.time !== current.time;
  if (movedDateOrTime && isPastBooking(next.date, next.time)) {
    return res.status(400).json({ message: "No se pueden guardar fechas u horarios pasados." });
  }

  let profiles;
  let services;
  try {
    profiles = await db.getProfiles();
    services = await db.getServices();
  } catch (err) {
    console.error("[api/bookings PATCH] refs", err);
    return res.status(500).json({ message: "No se pudo validar perfil o servicio." });
  }
  if (!profiles.some((p) => p.id === next.profileId)) {
    return res.status(400).json({ message: "Perfil no válido." });
  }
  if (!services.some((s) => s.id === next.serviceId)) {
    return res.status(400).json({ message: "Servicio no válido." });
  }

  try {
    const result = await db.updateBooking(
      bookingId,
      {
        profileId: next.profileId,
        serviceId: next.serviceId,
        date: next.date,
        time: next.time
      },
      current
    );
    if (!result.ok) {
      return res.status(result.status).json({ message: result.message });
    }
    return res.json(result.booking);
  } catch (err) {
    console.error("[api/bookings PATCH] save", err);
    return res.status(500).json({ message: err.message || "Error al actualizar reserva." });
  }
});

const MAX_EMAIL_HTML_BYTES = 350000;

app.post("/api/notifications/email", async (req, res) => {
  const { to, subject, message, html } = req.body || {};
  if (!to || !subject || !message) {
    return res.status(400).json({ message: "Faltan datos para correo." });
  }
  if (!smtpCredentialsConfigured()) {
    return res.status(501).json({ message: "SMTP no configurado." });
  }
  let htmlPart = typeof html === "string" ? html : "";
  if (htmlPart.length > MAX_EMAIL_HTML_BYTES) {
    return res.status(400).json({ message: "Contenido HTML del correo demasiado grande." });
  }

  try {
    const transporter = buildSmtpTransporter();
    const smtpUser = smtpUserEffective();
    const rawFrom = unwrapEnvQuotes(envValue("SMTP_FROM", "")).trim();
    const fromAddr = rawFrom || smtpUser;

    const mailOptions = {
      from: fromAddr,
      to,
      subject,
      text: message
    };
    if (htmlPart.trim()) {
      mailOptions.html = htmlPart;
    }
    await transporter.sendMail(mailOptions);

    console.log(`[SMTP] Enviado a ${to} | asunto: ${subject.slice(0, 40)}…`);
    res.json({ sent: true });
  } catch (error) {
    console.error("[SMTP] sendMail error:", error.message);
    const gmailHint =
      /535|BadCredentials|Invalid login|Username and Password not accepted/i.test(String(error.message))
        ? " Para Gmail: 1) Activa verificación en 2 pasos en la cuenta. 2) Crea una contraseña de aplicación de 16 letras en https://myaccount.google.com/apppasswords 3) Ponla en SMTP_PASS en .env (sin espacios; el servidor los quita). 4) SMTP_USER debe ser exactamente ese mismo correo Gmail. No uses la contraseña normal de la cuenta."
        : "";
    res.status(500).json({
      message: `Error enviando correo.${gmailHint} Revisa SMTP_USER y SMTP_PASS en .env.`,
      detail: error.message
    });
  }
});

app.get("/", (_req, res) => sendHtmlPage(res, "index.html"));
app.get("/index.html", (_req, res) => sendHtmlPage(res, "index.html"));
app.get("/reservas.html", (_req, res) => sendHtmlPage(res, "reservas.html"));
app.get("/servicios.html", (_req, res) => sendHtmlPage(res, "servicios.html"));

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ message: "Archivo demasiado grande (máx. 8 MB)." });
    }
    return res.status(400).json({ message: err.message || "Error al recibir el archivo." });
  }
  if (err && typeof err.message === "string" && err.message.includes("Tipo de archivo no permitido")) {
    return res.status(400).json({ message: err.message });
  }
  next(err);
});

app.use(express.static(__dirname));

/* Si falta un .png en disco, static llama next() y el * devolvía index.html → imágenes rotas en producción. */
const ASSET_EXTENSIONS = /\.(png|jpe?g|gif|webp|svg|ico|css|js|mjs|map|woff2?|ttf|eot)$/i;
app.get("*", (req, res) => {
  if (ASSET_EXTENSIONS.test(req.path)) {
    return res.status(404).type("text/plain").send("Not found");
  }
  if (path.extname(req.path)) {
    return res.status(404).send("Not found");
  }
  sendHtmlPage(res, "index.html");
});

function warnMissingAssets() {
  if (publicAssetsUrlPrefix()) {
    console.log("[static] SUPABASE_PUBLIC_ASSETS_URL o EXTERNAL_ASSETS_BASE definidos (recursos bajo assets/ opcionales).");
    return;
  }
  console.log("[static] Marca en cabecera: imagen externa (Instagram). Carpeta assets/ no es obligatoria.");
}

ensureDataFiles();
warnMissingAssets();

(async () => {
  try {
    await db.ensureSupabaseDefaultData();
  } catch (err) {
    console.error("[db] Semilla Supabase:", err.message || err);
  }

  const host = process.env.HOST || "0.0.0.0";
  app.listen(PORT, host, () => {
    const adm = getAdminCredentials();
    console.log(`Servidor escuchando en ${host}:${PORT}`);
    console.log(`[auth] Admin configurado (correo): ${adm.email}`);
    console.log(
      `[avisos] Correo SMTP real: ${smtpCredentialsConfigured() ? "activo" : "NO — edita SMTP_USER/SMTP_PASS en .env (p. ej. Gmail + contraseña de aplicación)"}`
    );
    console.log("[avisos] WhatsApp: solo enlace wa.me (OWNER_WHATSAPP en .env), sin API de Meta.");
    if (smtpCredentialsConfigured()) {
      buildSmtpTransporter()
        .verify()
        .then(() => console.log("[SMTP] verify() OK — Gmail aceptó usuario y clave."))
        .catch((err) => {
          console.error(
            "[SMTP] verify() falló. Gmail casi siempre exige contraseña de aplicación (16 letras), no la clave normal:",
            err.message
          );
        });
    }
  });
})();
