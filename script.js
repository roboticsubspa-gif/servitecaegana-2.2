const STORAGE = {
  profiles: "serviteca_profiles_v1",
  bookings: "serviteca_bookings_v1",
  services: "serviteca_services_v1",
  slots: "serviteca_slots_v1",
  authSession: "serviteca_auth_session_v1",
  /** Respaldo del id de perfil del último cliente que inició sesión (si la sesión JSON quedó incompleta). */
  clientProfileIdBackup: "serviteca_last_client_profile_id_v1",
  /** Correo usado en el último login (respaldo si la sesión no trae email). */
  clientLoginEmail: "serviteca_last_client_login_email_v1",
  /**
   * Misma clave que usa el login de cliente (RUT sin puntos, con guión).
   * Solo en sessionStorage (se borra al cerrar la pestaña); permite revalidar con /api/auth/login si la sesión JSON falla.
   */
  clientLoginPasswordEphemeral: "serviteca_client_login_pass_tab_v1"
};

/** Tras elegir un servicio en catálogo: login o ir a agenda con ese servicio. */
const PENDING_BOOKING_SERVICE_KEY = "serviteca_pending_booking_service";
const BOOKING_PROFILE_FIELD_ID = "booking-profile-field";
const BOOKING_PROFILE_HIDDEN_INPUT_ID = "booking-profile-id-hidden";

const API_CONFIG = {
  baseUrl: "/api",
  endpoints: {
    profiles: "/profiles",
    bookings: "/bookings",
    services: "/services",
    schedule: "/schedule",
    authLogin: "/auth/login",
    notifyEmail: "/notifications/email",
    publicConfig: "/public-config",
    vehiclePricing: "/vehicle-pricing"
  }
};

/** Si publica HTML en un host y la API en otro: <meta name="serviteca-api-base" content="https://su-api.com/api"> */
(function applyApiBaseFromMeta() {
  const el = document.querySelector('meta[name="serviteca-api-base"]');
  const v = el?.getAttribute?.("content")?.trim();
  if (v) {
    API_CONFIG.baseUrl = v.replace(/\/+$/, "");
  }
})();

/**
 * GitHub Pages (solo estáticos): no existe /api en ese host. Ponga la URL absoluta del backend en `api-site-config.json`
 * junto a las HTML (mismo directorio que reservas.html), o use el meta serviteca-api-base.
 */
async function applyApiBaseFromStaticConfigFile() {
  if (API_CONFIG.baseUrl !== "/api") {
    return;
  }
  try {
    const url = new URL("./api-site-config.json", window.location.href).toString();
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) {
      return;
    }
    const j = await r.json().catch(() => null);
    if (!j || typeof j !== "object") {
      return;
    }
    const b = String(j.apiBase ?? j.API_BASE ?? "").trim();
    if (/^https?:\/\//i.test(b)) {
      API_CONFIG.baseUrl = b.replace(/\/+$/, "");
    }
  } catch {
    /* sin archivo o CORS: se sigue con /api (mismo origen) */
  }
}

const DEFAULT_SERVICES = [
  { id: "svc_oil", name: "Cambio de aceite", description: "Servicio completo con revisión de niveles y filtro de aceite." },
  { id: "svc_align", name: "Alineación y balanceo", description: "Mejora la seguridad y extiende la vida útil de tus neumáticos." },
  { id: "svc_brakes", name: "Frenos", description: "Diagnóstico y mantención de pastillas, discos y líquido de freno." },
  { id: "svc_diag", name: "Diagnóstico general", description: "Escáner y revisión para detectar fallas mecánicas y electrónicas." }
];
const DEFAULT_SLOTS = ["09:00", "10:00", "11:00", "12:00", "14:00", "15:00", "16:00", "17:00"];
const DEFAULT_OWNER_WHATSAPP = "56976034758";
let ownerWhatsappDigits = DEFAULT_OWNER_WHATSAPP;

const VEHICLE_CATEGORIES = [
  { id: "city", label: "Auto ciudad" },
  { id: "suv", label: "SUV" },
  { id: "pickup", label: "Camioneta / pick up" }
];
let lastServices = [];
let lastProfiles = [];
let vehiclePricingData = { prices: {} };

function applyExternalAssetBaseFromConfig(base) {
  if (!base || typeof base !== "string") {
    return;
  }
  const prefix = String(base).replace(/\/+$/, "") + "/";
  document.querySelectorAll('img[src^="assets/"]').forEach((img) => {
    const s = img.getAttribute("src");
    if (s && s.startsWith("assets/") && !/^https?:\/\//i.test(s)) {
      img.src = prefix + s.replace(/^assets\//, "");
    }
  });
}

async function loadPublicConfig() {
  try {
    const response = await fetch(`${API_CONFIG.baseUrl}${API_CONFIG.endpoints.publicConfig}`);
    if (!response.ok) {
      return;
    }
    const data = await response.json();
    if (data.ownerWhatsapp) {
      const digits = String(data.ownerWhatsapp).replace(/[^\d]/g, "");
      if (digits) {
        ownerWhatsappDigits = digits;
      }
    }
    const imgBase = data.imageAssetsBase || data.externalAssetsBase;
    if (imgBase) {
      applyExternalAssetBaseFromConfig(imgBase);
    }
  } catch {
    /* sin servidor o sin ruta: se usa DEFAULT_OWNER_WHATSAPP */
  }
}

const servicesGrid = document.getElementById("services-grid");
const profileForm = document.getElementById("profile-form");
const profileMessageBox = document.getElementById("profile-message");
const profilesList = document.getElementById("profiles-list");
const profileSelect = document.getElementById("profile-id");
const bookingForm = document.getElementById("booking-form");
const dateInput = document.getElementById("date");
const timeSelect = document.getElementById("time");
const bookingMessageBox = document.getElementById("booking-message");
const bookingNotifyLinks = document.getElementById("booking-notify-links");
const serviceSelect = document.getElementById("service");
const agendaAuthActions = document.getElementById("agenda-auth-actions");
const agendaLoginBtn = document.getElementById("agenda-login-btn");
const agendaCreateProfileBtn = document.getElementById("agenda-create-profile-btn");

const adminLoginForm = document.getElementById("admin-login-form");
const adminLoginMessage = document.getElementById("admin-login-message");
const adminSection = document.getElementById("admin");
const adminPanel = document.getElementById("admin-panel");
const adminLogoutBtn = document.getElementById("admin-logout");
const adminAccessBtn = document.getElementById("admin-access-btn");
const adminNavItem = document.getElementById("admin-nav-item");
const adminLoginModal = document.getElementById("admin-login-modal");
const authModalMessage = document.getElementById("auth-modal-message");
const adminLoginCancel = document.getElementById("admin-login-cancel");
const openRegisterModalBtn = document.getElementById("open-register-modal");
const registerModal = document.getElementById("register-modal");
const registerModalCancel = document.getElementById("register-modal-cancel");
const serviceForm = document.getElementById("service-form");
const serviceFormMessage = document.getElementById("service-message");
const serviceIdInput = document.getElementById("service-id");
const adminServicesList = document.getElementById("admin-services-list");
const slotForm = document.getElementById("slot-form");
const slotMessage = document.getElementById("slot-message");
const slotsList = document.getElementById("slots-list");
const adminScheduleWrap = document.getElementById("admin-schedule-wrap");
const adminBookingsWrap = document.getElementById("admin-bookings-wrap");
const adminWeekStartInput = document.getElementById("admin-week-start");
const vehiclePricingAdminWrap = document.getElementById("vehicle-pricing-admin");

const whatsappLink = document.getElementById("whatsapp-link");
const instagramLink = document.getElementById("instagram-link");
const whatsappVentasLink = document.getElementById("whatsapp-ventas-link");

function readStorage(key, fallback = []) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch (error) {
    return fallback;
  }
}

function writeStorage(key, data) {
  localStorage.setItem(key, JSON.stringify(data));
}

function showMessage(target, text, type) {
  if (!target) {
    return;
  }
  target.textContent = text;
  target.classList.remove("ok", "error");
  target.classList.add(type);
}

function cleanRut(rut) {
  return rut.replace(/\./g, "").toUpperCase().trim();
}

function isValidRut(rut) {
  return /^\d{7,8}-[\dK]$/i.test(cleanRut(rut));
}

function normalizePlate(plate) {
  return plate.replace(/[^A-Za-z0-9]/g, "").toUpperCase().trim();
}

/** IDs de perfil pueden venir como string o número según origen (JSON / PG); unifica para comparar y asignar al <select>. */
function normalizedProfileId(id) {
  if (id === undefined || id === null) {
    return "";
  }
  if (typeof id === "object") {
    if (id && "id" in id && id.id !== undefined && id.id !== null) {
      return normalizedProfileId(id.id);
    }
    const s = String(id);
    return s === "[object Object]" ? "" : s.trim();
  }
  return String(id).trim();
}

function profileIdsEqual(a, b) {
  return normalizedProfileId(a).toLowerCase() === normalizedProfileId(b).toLowerCase();
}

function normalizeEmailForMatch(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, "");
}

/** Correo del cliente para cruzar con perfiles: sesión + respaldo del último login. */
function getClientMatchEmail(session) {
  const fromSession = normalizeEmailForMatch(session?.email ?? session?.Email ?? session?.userEmail);
  if (fromSession) {
    return fromSession;
  }
  try {
    return normalizeEmailForMatch(localStorage.getItem(STORAGE.clientLoginEmail));
  } catch {
    return "";
  }
}

/** La API puede devolver un array puro o un objeto envolvente. */
function normalizeProfilesApiResponse(data) {
  if (Array.isArray(data)) {
    return data;
  }
  if (data && typeof data === "object") {
    if (Array.isArray(data.profiles)) {
      return data.profiles;
    }
    if (Array.isArray(data.data)) {
      return data.data;
    }
  }
  return [];
}

function coerceProfileRecord(p) {
  if (!p || typeof p !== "object") {
    return null;
  }
  return {
    ...p,
    id: normalizedProfileId(p.id ?? p.profile_id ?? p.profileId),
    email: String(p.email ?? p.Email ?? "").trim()
  };
}

function clearClientEphemeralLogin() {
  try {
    sessionStorage.removeItem(STORAGE.clientLoginPasswordEphemeral);
  } catch {
    /* */
  }
}

/** Re-login silencioso (misma API que el modal) para recuperar profileId si la sesión quedó incompleta. */
async function refreshClientSessionViaStoredCredentials() {
  const email = getClientMatchEmail(getAuthSession());
  let password = "";
  try {
    password = String(sessionStorage.getItem(STORAGE.clientLoginPasswordEphemeral) || "").replace(/\r/g, "").trim();
  } catch {
    password = "";
  }
  if (!email || !password) {
    return null;
  }
  try {
    const relogin = await api.login({ email, password });
    if (!relogin || typeof relogin !== "object" || Array.isArray(relogin)) {
      return null;
    }
    const raw = relogin;
    const merged = {
      ...raw,
      email: normalizeEmailForMatch(raw.email || email),
      profileId: normalizedProfileId(raw.profileId ?? raw.profile_id ?? raw.ProfileId)
    };
    setAuthSession(merged);
    return normalizedProfileId(merged.profileId);
  } catch {
    return null;
  }
}

function sessionRoleIsAdmin(session) {
  return Boolean(session && String(session.role || "").trim().toLowerCase() === "admin");
}

/** Resuelve el perfil del cliente contra la lista completa (id de sesión o correo). */
function resolveLoggedInClientProfile(session, profiles) {
  if (!session || sessionRoleIsAdmin(session) || !Array.isArray(profiles) || !profiles.length) {
    return null;
  }
  const sid = normalizedProfileId(session.profileId ?? session.profile_id);
  if (sid) {
    const byId = profiles.find((p) => profileIdsEqual(p.id, sid));
    if (byId) {
      return byId;
    }
  }
  const em = getClientMatchEmail(session);
  if (em) {
    const byEmail = profiles.find((p) => normalizeEmailForMatch(p.email) === em);
    if (byEmail) {
      return byEmail;
    }
  }
  return null;
}

/** Cliente: el perfil corresponde a la sesión por id o, en respaldo, por correo (sesiones antiguas o ids desalineados). */
function clientSessionSeesProfile(session, profile) {
  if (!session || sessionRoleIsAdmin(session)) {
    return false;
  }
  const sid = normalizedProfileId(session.profileId ?? session.profile_id);
  const byId = Boolean(sid) && profileIdsEqual(profile.id, sid);
  const se = getClientMatchEmail(session);
  const pe = normalizeEmailForMatch(profile.email);
  const byMail = Boolean(se && pe && se === pe);
  return Boolean(byId || byMail);
}

/** Elige el perfil a preseleccionar: prioridad id en sesión, luego correo, luego único visible. */
function pickClientProfileForSelect(session, visibleProfiles) {
  if (!session || sessionRoleIsAdmin(session) || !visibleProfiles.length) {
    return null;
  }
  const sid = normalizedProfileId(session.profileId ?? session.profile_id);
  if (sid) {
    const byId = visibleProfiles.find((p) => profileIdsEqual(p.id, sid));
    if (byId) {
      return byId;
    }
  }
  const em = getClientMatchEmail(session);
  if (em) {
    const byEmail = visibleProfiles.find((p) => normalizeEmailForMatch(p.email) === em);
    if (byEmail) {
      return byEmail;
    }
  }
  return visibleProfiles.length === 1 ? visibleProfiles[0] : null;
}

/** Cliente con un perfil ya identificado: oculta el bloque «Perfil» y envía el id con un input oculto. */
function syncBookingProfileFieldForSession(session, isAdmin, clientProfile) {
  const field = document.getElementById(BOOKING_PROFILE_FIELD_ID);
  if (!profileSelect || !bookingForm) {
    return;
  }
  const existingHidden = document.getElementById(BOOKING_PROFILE_HIDDEN_INPUT_ID);
  const useHidden = Boolean(session && !isAdmin && clientProfile);

  if (useHidden) {
    if (field) {
      field.classList.add("hidden");
    }
    if (!profileSelect.dataset.originalName) {
      profileSelect.dataset.originalName = profileSelect.getAttribute("name") || "profileId";
    }
    profileSelect.removeAttribute("name");
    profileSelect.removeAttribute("required");
    profileSelect.disabled = true;
    profileSelect.setAttribute("aria-hidden", "true");
    let inp = existingHidden;
    if (!inp) {
      inp = document.createElement("input");
      inp.type = "hidden";
      inp.id = BOOKING_PROFILE_HIDDEN_INPUT_ID;
      inp.name = "profileId";
      bookingForm.appendChild(inp);
    }
    inp.value = String(clientProfile.id);
  } else {
    if (field) {
      field.classList.remove("hidden");
    }
    if (profileSelect.dataset.originalName) {
      profileSelect.setAttribute("name", profileSelect.dataset.originalName);
    }
    profileSelect.setAttribute("required", "required");
    profileSelect.disabled = false;
    profileSelect.removeAttribute("aria-hidden");
    if (existingHidden) {
      existingHidden.remove();
    }
  }
}

function vehicleCategoryLabel(categoryId) {
  const hit = VEHICLE_CATEGORIES.find((c) => c.id === categoryId);
  return hit ? hit.label : VEHICLE_CATEGORIES[0].label;
}

function formatCLP(amount) {
  const n = Number(amount) || 0;
  return new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(n);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toYMD(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseYMDLocal(ymd) {
  const parts = String(ymd).split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return new Date();
  }
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

function formatReservationDateEs(ymd) {
  try {
    const d = parseYMDLocal(ymd);
    const s = d.toLocaleDateString("es-CL", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric"
    });
    return s.charAt(0).toUpperCase() + s.slice(1);
  } catch {
    return String(ymd);
  }
}

function buildBookingConfirmationHtml(profile, service, date, time) {
  const tipo = vehicleCategoryLabel(profile.vehicleCategory);
  const fechaLarga = formatReservationDateEs(date);
  const bg = "#0f172a";
  const accent = "#e8b923";
  const soft = "#f8fafc";
  const muted = "#64748b";
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Reserva confirmada</title>
</head>
<body style="margin:0;padding:24px;background:#e2e8f0;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 10px 40px rgba(15,23,42,0.12);">
    <tr>
      <td style="background:${bg};padding:22px 24px;border-bottom:3px solid ${accent};">
        <p style="margin:0;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#94a3b8;">Egaña Automotriz</p>
        <h1 style="margin:6px 0 0;font-size:22px;font-weight:700;color:#f8fafc;">Reserva confirmada</h1>
      </td>
    </tr>
    <tr>
      <td style="padding:26px 24px 10px;">
        <p style="margin:0 0 18px;font-size:16px;line-height:1.5;">Estimado/a <strong>${escapeHtml(profile.name)}</strong>,</p>
        <p style="margin:0 0 20px;font-size:15px;line-height:1.55;color:${muted};">Su hora de servicio ha quedado registrada. A continuación encontrará el detalle de la reserva.</p>
      </td>
    </tr>
    <tr>
      <td style="padding:0 24px 22px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${soft};border-radius:10px;border:1px solid #e2e8f0;">
          <tr><td style="padding:16px 18px;">
            <p style="margin:0 0 8px;font-size:12px;font-weight:700;color:${muted};text-transform:uppercase;letter-spacing:0.04em;">Servicio</p>
            <p style="margin:0 0 16px;font-size:17px;font-weight:600;color:${bg};">${escapeHtml(service.name)}</p>
            <p style="margin:0 0 8px;font-size:12px;font-weight:700;color:${muted};text-transform:uppercase;letter-spacing:0.04em;">Cuándo</p>
            <p style="margin:0 0 4px;font-size:16px;font-weight:600;color:${bg};">${escapeHtml(fechaLarga)}</p>
            <p style="margin:0;font-size:18px;font-weight:700;color:${accent};">${escapeHtml(time)} hrs</p>
          </td></tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:0 24px 22px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:10px;border:1px solid #e2e8f0;">
          <tr><td style="padding:16px 18px;">
            <p style="margin:0 0 12px;font-size:12px;font-weight:700;color:${muted};text-transform:uppercase;">Vehículo y datos de contacto</p>
            <table role="presentation" cellpadding="4" cellspacing="0" style="font-size:14px;line-height:1.55;width:100%;">
              <tr><td style="color:${muted};width:118px;">Vehículo</td><td><strong>${escapeHtml(profile.vehicleModel)}</strong></td></tr>
              <tr><td style="color:${muted};">Patente</td><td><strong>${escapeHtml(profile.plate)}</strong></td></tr>
              <tr><td style="color:${muted};">Tipo</td><td>${escapeHtml(tipo)}</td></tr>
              <tr><td style="color:${muted};">Teléfono</td><td>${escapeHtml(profile.phone)}</td></tr>
              <tr><td style="color:${muted};">RUT</td><td>${escapeHtml(profile.rut)}</td></tr>
              <tr><td style="color:${muted};">Correo</td><td>${escapeHtml(profile.email)}</td></tr>
            </table>
          </td></tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:0 24px 28px;">
        <p style="margin:0 0 10px;font-size:14px;line-height:1.55;color:#334155;">
          <strong>Recomendaciones:</strong> concurra con algunos minutos de anticipación. Para <strong>reprogramar o anular</strong>, contacte al taller con la mayor antelación posible (WhatsApp o correo electrónico).
        </p>
        <p style="margin:0;font-size:13px;color:${muted};line-height:1.5;">Agradecemos su confianza en Egaña Automotriz.</p>
      </td>
    </tr>
    <tr>
      <td style="background:#f1f5f9;padding:14px 24px;text-align:center;font-size:12px;color:#64748b;">
        Mensaje automático de reserva en línea · Egaña Automotriz
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function addDaysLocal(date, days) {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

function getMonday(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

const WEEKDAY_SHORT = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

function slotStartDateTime(ymd, slot) {
  const [y, mo, d] = String(ymd).split("-").map(Number);
  const [hh, mi] = String(slot).split(":").map((n) => Number(n));
  if ([y, mo, d].some((n) => Number.isNaN(n))) {
    return new Date(0);
  }
  return new Date(y, mo - 1, d, Number.isFinite(hh) ? hh : 0, Number.isFinite(mi) ? mi : 0, 0, 0);
}

function isSlotInPast(ymd, slot) {
  const todayYmd = toYMD(new Date());
  if (String(ymd) < todayYmd) {
    return true;
  }
  if (String(ymd) > todayYmd) {
    return false;
  }
  return slotStartDateTime(ymd, slot).getTime() <= Date.now();
}

function generateId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function requestJson(endpoint, options = {}) {
  const response = await fetch(`${API_CONFIG.baseUrl}${endpoint}`, options);
  const rawText = await response.text();
  const trimmed = rawText.trim();
  let data = {};
  if (trimmed) {
    if (trimmed.startsWith("<") || trimmed.toLowerCase().startsWith("<!doctype")) {
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      throw new Error(
        "La URL de la API devolvió una página HTML (no JSON). Suele ocurrir si la agenda está en un hosting solo estático o si la API corre en otro sitio: use la misma URL donde corre 'node server.js', o agregue en el HTML <meta name=\"serviteca-api-base\" content=\"https://su-servidor.com/api\">."
      );
    }
    try {
      data = JSON.parse(rawText);
    } catch {
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      throw new Error("Respuesta del servidor no es JSON válido.");
    }
  }
  if (!response.ok) {
    const base = (data && data.message) || `HTTP ${response.status}`;
    const extra = data && data.detail ? ` ${data.detail}` : "";
    throw new Error(`${base}${extra}`.trim());
  }
  return data;
}

const api = {
  config: API_CONFIG,
  async getProfiles() {
    const data = await requestJson(API_CONFIG.endpoints.profiles);
    return normalizeProfilesApiResponse(data)
      .map((p) => coerceProfileRecord(p))
      .filter((p) => p && normalizedProfileId(p.id));
  },
  async createProfile(profileInput) {
    return requestJson(API_CONFIG.endpoints.profiles, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...profileInput,
        rut: cleanRut(profileInput.rut),
        plate: normalizePlate(profileInput.plate)
      })
    });
  },
  async deleteProfile(profileId) {
    return requestJson(`${API_CONFIG.endpoints.profiles}/remove`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: profileId })
    });
  },
  async getBookings() {
    return requestJson(API_CONFIG.endpoints.bookings);
  },
  async createBooking(bookingInput) {
    return requestJson(API_CONFIG.endpoints.bookings, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(bookingInput)
    });
  },
  async deleteBooking(bookingId) {
    return requestJson(`${API_CONFIG.endpoints.bookings}/remove`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: bookingId })
    });
  },
  async updateBooking(bookingId, body) {
    return requestJson(`${API_CONFIG.endpoints.bookings}/${encodeURIComponent(bookingId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
  },
  async getServices() {
    return requestJson(API_CONFIG.endpoints.services);
  },
  async saveService(serviceInput) {
    return requestJson(API_CONFIG.endpoints.services, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(serviceInput)
    });
  },
  async deleteService(serviceId) {
    return requestJson(`${API_CONFIG.endpoints.services}/${encodeURIComponent(serviceId)}`, {
      method: "DELETE"
    });
  },
  async getSlots() {
    return requestJson(API_CONFIG.endpoints.schedule);
  },
  async addSlot(slot) {
    return requestJson(API_CONFIG.endpoints.schedule, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slot })
    });
  },
  async removeSlot(slot) {
    return requestJson(`${API_CONFIG.endpoints.schedule}/${encodeURIComponent(slot)}`, {
      method: "DELETE"
    });
  },
  async login(credentials) {
    return requestJson(API_CONFIG.endpoints.authLogin, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials)
    });
  },
  async sendEmailConfirmation(payload) {
    return requestJson(API_CONFIG.endpoints.notifyEmail, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  },
  async getVehiclePricing() {
    return requestJson(API_CONFIG.endpoints.vehiclePricing);
  },
  async saveVehiclePricing(prices) {
    return requestJson(API_CONFIG.endpoints.vehiclePricing, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prices })
    });
  }
};
window.servitecaApi = api;

function setDateMinimumToday() {
  if (!dateInput) {
    return;
  }
  const todayYmd = toYMD(new Date());
  dateInput.min = todayYmd;
  if (dateInput.value && dateInput.value < todayYmd) {
    dateInput.value = todayYmd;
  }
}

function isAdminLoggedIn() {
  return sessionRoleIsAdmin(getAuthSession());
}

function canonicalAuthSession(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const role = String(raw.role ?? raw.Role ?? "").trim().toLowerCase();
  let email = normalizeEmailForMatch(raw.email ?? raw.Email ?? raw.userEmail);
  if (!email) {
    try {
      email = normalizeEmailForMatch(localStorage.getItem(STORAGE.clientLoginEmail));
    } catch {
      /* */
    }
  }
  let profileId = normalizedProfileId(raw.profileId ?? raw.profile_id ?? raw.ProfileId);
  if (!profileId) {
    try {
      const backup = localStorage.getItem(STORAGE.clientProfileIdBackup);
      profileId = normalizedProfileId(backup);
    } catch {
      /* */
    }
  }
  return { ...raw, role, email, profileId };
}

function getAuthSession() {
  try {
    const raw = localStorage.getItem(STORAGE.authSession);
    if (!raw) {
      return null;
    }
    const o = JSON.parse(raw);
    if (!o || typeof o !== "object") {
      return null;
    }
    return canonicalAuthSession(o);
  } catch {
    return null;
  }
}

function setAuthSession(session) {
  if (!session) {
    localStorage.removeItem(STORAGE.authSession);
    clearClientEphemeralLogin();
    try {
      localStorage.removeItem(STORAGE.clientProfileIdBackup);
      localStorage.removeItem(STORAGE.clientLoginEmail);
    } catch {
      /* */
    }
    return;
  }
  if (typeof session !== "object" || session === null || Array.isArray(session)) {
    return;
  }
  const next = { ...session };
  const role = String(next.role ?? next.Role ?? "").trim().toLowerCase();
  next.role = role;
  const pid = normalizedProfileId(next.profileId ?? next.profile_id ?? next.ProfileId);
  if (pid) {
    next.profileId = pid;
  }
  const em = normalizeEmailForMatch(next.email ?? next.Email ?? next.userEmail);
  if (em) {
    next.email = em;
  }
  localStorage.setItem(STORAGE.authSession, JSON.stringify(next));
  try {
    if (role === "admin") {
      clearClientEphemeralLogin();
      localStorage.removeItem(STORAGE.clientProfileIdBackup);
      localStorage.removeItem(STORAGE.clientLoginEmail);
    } else {
      if (pid) {
        localStorage.setItem(STORAGE.clientProfileIdBackup, pid);
      }
      if (em) {
        localStorage.setItem(STORAGE.clientLoginEmail, em);
      }
    }
  } catch {
    /* */
  }
}

function applyAdminVisibility() {
  const session = getAuthSession();
  const logged = isAdminLoggedIn();
  if (adminSection) {
    adminSection.classList.toggle("hidden", !logged);
  }
  if (adminPanel) {
    adminPanel.classList.toggle("hidden", !logged);
  }
  if (adminNavItem) {
    adminNavItem.classList.toggle("hidden", !logged);
  }
  if (adminAccessBtn) {
    if (session) {
      adminAccessBtn.textContent =
        session.role === "admin" ? "Cerrar sesión (operación interna)" : `Cerrar sesión (${session.name || "cliente"})`;
    } else {
      adminAccessBtn.textContent = "Acceso clientes / operación";
    }
  }
  updateAgendaAuthActions();
  if (logged) {
    void renderAdminSchedule();
    void renderVehiclePricingAdmin();
  } else if (vehiclePricingAdminWrap) {
    vehiclePricingAdminWrap.innerHTML = "";
  }
}

function openAdminModal() {
  if (!adminLoginModal) {
    return;
  }
  if (authModalMessage) {
    authModalMessage.textContent = "";
    authModalMessage.classList.remove("ok", "error");
  }
  adminLoginModal.classList.remove("hidden");
  adminLoginModal.setAttribute("aria-hidden", "false");
}

function closeAdminModal() {
  if (!adminLoginModal) {
    return;
  }
  adminLoginModal.classList.add("hidden");
  adminLoginModal.setAttribute("aria-hidden", "true");
  if (adminLoginForm) {
    adminLoginForm.reset();
  }
}

function openRegisterModal() {
  if (!registerModal) {
    return;
  }
  registerModal.classList.remove("hidden");
  registerModal.setAttribute("aria-hidden", "false");
}

function closeRegisterModal() {
  if (!registerModal) {
    return;
  }
  registerModal.classList.add("hidden");
  registerModal.setAttribute("aria-hidden", "true");
}

function updateAgendaAuthActions() {
  if (!agendaAuthActions || !bookingForm) {
    return;
  }
  const session = getAuthSession();
  const needsAuth = !session;
  agendaAuthActions.classList.toggle("hidden", !needsAuth);
  bookingForm.classList.toggle("hidden", needsAuth);
}

function formatProfileLabel(profile) {
  const tipo = vehicleCategoryLabel(profile.vehicleCategory);
  return `${profile.name} - ${profile.plate} (${profile.vehicleModel} · ${tipo})`;
}

function isValidServiceIdForRedirect(serviceId) {
  return typeof serviceId === "string" && /^[\w-]+$/.test(serviceId);
}

function goToAgendaWithService(serviceId) {
  if (!isValidServiceIdForRedirect(serviceId)) {
    window.location.href = "reservas.html#agenda";
    return;
  }
  window.location.href = `reservas.html?service=${encodeURIComponent(serviceId)}#agenda`;
}

function handlePublicServiceCardClick(serviceId) {
  if (!isValidServiceIdForRedirect(serviceId)) {
    return;
  }
  if (getAuthSession()) {
    goToAgendaWithService(serviceId);
    return;
  }
  try {
    sessionStorage.setItem(PENDING_BOOKING_SERVICE_KEY, serviceId);
  } catch {
    /* almacenamiento no disponible */
  }
  openAdminModal();
  if (authModalMessage) {
    showMessage(authModalMessage, "Inicie sesión o registre un perfil para agendar este servicio.", "ok");
  }
}

/** Con sesión: fecha por defecto hoy (carga horarios). Sin sesión: limpia la fecha. */
function ensureAgendaDateDefault() {
  if (!dateInput) {
    return;
  }
  if (!getAuthSession()) {
    dateInput.value = "";
    return;
  }
  setDateMinimumToday();
  if (!String(dateInput.value || "").trim()) {
    dateInput.value = toYMD(new Date());
  }
}

/** Tras login/logout: perfiles, servicios, servicio pendiente en URL y cupos. */
async function refreshAgendaAfterAuthChange() {
  await renderProfiles();
  await renderServices();
  updateAgendaAuthActions();
  ensureAgendaDateDefault();
  await renderTimeSlots();
}

/**
 * Aplica ?service= o la reserva pendiente en sessionStorage al <select> de servicio.
 * Solo limpia URL / pendiente cuando el servicio ya está en el desplegable (evita perder el id si el catálogo aún no cargó).
 */
function applyPendingServiceFromUrl() {
  if (!serviceSelect) {
    return;
  }
  const params = new URLSearchParams(window.location.search);
  let sid = params.get("service");
  if (!sid) {
    try {
      sid = sessionStorage.getItem(PENDING_BOOKING_SERVICE_KEY) || "";
    } catch {
      sid = "";
    }
  }
  if (!sid || !isValidServiceIdForRedirect(sid)) {
    return;
  }

  const hasOption = [...serviceSelect.options].some((o) => o.value === sid);
  if (!hasOption) {
    try {
      sessionStorage.setItem(PENDING_BOOKING_SERVICE_KEY, sid);
    } catch {
      /* */
    }
    return;
  }

  serviceSelect.value = sid;
  try {
    sessionStorage.removeItem(PENDING_BOOKING_SERVICE_KEY);
  } catch {
    /* */
  }

  const agendaSection = document.getElementById("agenda");
  if (agendaSection) {
    agendaSection.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  try {
    const u = new URL(window.location.href);
    u.searchParams.delete("service");
    u.hash = "agenda";
    history.replaceState(null, "", `${u.pathname}${u.search}${u.hash}`);
  } catch {
    /* */
  }
}

function formatServicePricesHtml(serviceId) {
  if (!vehiclePricingData?.prices?.[serviceId]) {
    return "";
  }
  const row = vehiclePricingData.prices[serviceId];
  const items = VEHICLE_CATEGORIES.map((c) => {
    const v = row[c.id];
    const label = escapeHtml(c.label);
    const shown = v > 0 ? escapeHtml(formatCLP(v)) : "Consultar";
    return `<li><strong>${label}:</strong> ${shown}</li>`;
  }).join("");
  return `<ul class="service-prices">${items}</ul>`;
}

function rebuildServiceSelectOptions() {
  if (!serviceSelect) {
    return;
  }
  const current = serviceSelect.value;
  serviceSelect.innerHTML = "";
  const defaultOption = document.createElement("option");
  defaultOption.value = "";
  defaultOption.textContent = "Seleccione un servicio";
  serviceSelect.appendChild(defaultOption);
  const pid = profileSelect ? profileSelect.value : "";
  const prof = lastProfiles.find((p) => profileIdsEqual(p.id, pid));
  const cat =
    prof && VEHICLE_CATEGORIES.some((c) => c.id === prof.vehicleCategory) ? prof.vehicleCategory : "city";
  lastServices.forEach((service) => {
    const opt = document.createElement("option");
    opt.value = service.id;
    const row = vehiclePricingData?.prices?.[service.id];
    const price = row?.[cat];
    const suffix = price > 0 ? ` — ${formatCLP(price)}` : "";
    opt.textContent = `${service.name}${suffix}`;
    serviceSelect.appendChild(opt);
  });
  if (current && [...serviceSelect.options].some((o) => o.value === current)) {
    serviceSelect.value = current;
  }
}

async function renderVehiclePricingAdmin() {
  if (!vehiclePricingAdminWrap) {
    return;
  }
  if (!isAdminLoggedIn()) {
    vehiclePricingAdminWrap.innerHTML = "";
    return;
  }
  try {
    vehiclePricingData = await api.getVehiclePricing();
    lastServices = await api.getServices();
  } catch {
    vehiclePricingAdminWrap.innerHTML =
      "<p class=\"section-intro\">En este momento no fue posible cargar la tabla de precios. Intente nuevamente más tarde.</p>";
    return;
  }
  const head = ["<div class=\"schedule-scroll\"><table class=\"excel-table\" aria-label=\"Precios por tipo de vehículo\"><thead><tr><th>Servicio</th>"];
  VEHICLE_CATEGORIES.forEach((c) => {
    head.push(`<th>${escapeHtml(c.label)}</th>`);
  });
  head.push("</tr></thead><tbody>");
  const rows = [];
  for (const s of lastServices) {
    const row = vehiclePricingData.prices[s.id] || { city: 0, suv: 0, pickup: 0 };
    const cells = [`<tr><td>${escapeHtml(s.name)}</td>`];
    VEHICLE_CATEGORIES.forEach((c) => {
      const v = row[c.id] ?? 0;
      cells.push(
        `<td><input type="number" min="0" step="1000" class="vehicle-price-input" data-sid="${escapeHtml(s.id)}" data-cat="${escapeHtml(c.id)}" value="${Number(v) || 0}" /></td>`
      );
    });
    cells.push("</tr>");
    rows.push(cells.join(""));
  }
  vehiclePricingAdminWrap.innerHTML = `${head.join("")}${rows.join("")}</tbody></table></div><p><button type="button" id="vehicle-pricing-save" class="btn primary">Guardar precios</button></p><p id="vehicle-pricing-message" class="booking-message" aria-live="polite"></p>`;
  const btn = document.getElementById("vehicle-pricing-save");
  if (btn) {
    btn.addEventListener("click", saveVehiclePricingFromForm);
  }
}

async function saveVehiclePricingFromForm() {
  const msg = document.getElementById("vehicle-pricing-message");
  if (!vehiclePricingAdminWrap) {
    return;
  }
  const prices = {};
  vehiclePricingAdminWrap.querySelectorAll(".vehicle-price-input").forEach((inp) => {
    const sid = inp.getAttribute("data-sid");
    const cat = inp.getAttribute("data-cat");
    if (!sid || !cat) {
      return;
    }
    if (!prices[sid]) {
      prices[sid] = { city: 0, suv: 0, pickup: 0 };
    }
    prices[sid][cat] = Math.max(0, Math.round(Number(inp.value) || 0));
  });
  try {
    await api.saveVehiclePricing(prices);
    vehiclePricingData = await api.getVehiclePricing();
    showMessage(msg, "Precios guardados.", "ok");
    await renderServices();
  } catch (e) {
    showMessage(msg, e instanceof Error ? e.message : "Error al guardar.", "error");
  }
}

async function renderProfiles() {
  if (!profileSelect && !profilesList) {
    return;
  }
  const session = getAuthSession();
  const isAdmin = sessionRoleIsAdmin(session);
  let profiles = [];
  try {
    profiles = await api.getProfiles();
  } catch {
    profiles = [];
  }
  lastProfiles = profiles;

  let visibleProfiles = [];
  let resolvedClientProfile = null;
  if (isAdmin) {
    visibleProfiles = profiles;
  } else if (session) {
    resolvedClientProfile = resolveLoggedInClientProfile(session, profiles);
    if (resolvedClientProfile) {
      visibleProfiles = [resolvedClientProfile];
      const s = getAuthSession();
      if (s && !profileIdsEqual(s.profileId, resolvedClientProfile.id)) {
        setAuthSession({
          ...s,
          profileId: String(resolvedClientProfile.id),
          email: String(s.email || resolvedClientProfile.email || "").trim().toLowerCase()
        });
      }
    } else {
      visibleProfiles = profiles.filter((profile) => session && clientSessionSeesProfile(session, profile));
    }
  }

  if (profilesList) {
    profilesList.innerHTML = "";
  }

  const clientSingleProfile = Boolean(session && !isAdmin && visibleProfiles.length === 1);
  const showProfilePlaceholder = isAdmin || !clientSingleProfile;

  if (profileSelect) {
    profileSelect.innerHTML = "";
    if (showProfilePlaceholder) {
      const defaultOption = document.createElement("option");
      defaultOption.value = "";
      defaultOption.textContent = visibleProfiles.length ? "Seleccione un perfil" : "Inicie sesión o registre un perfil";
      profileSelect.appendChild(defaultOption);
    }
  }

  visibleProfiles.forEach((profile) => {
    if (profileSelect) {
      const option = document.createElement("option");
      option.value = String(profile.id);
      option.textContent = formatProfileLabel(profile);
      profileSelect.appendChild(option);
    }

    if (isAdmin && profilesList) {
      if (profilesList.tagName === "TBODY") {
        const row = document.createElement("tr");
        [
          profile.name,
          profile.rut,
          profile.email,
          profile.phone,
          profile.plate,
          profile.vehicleModel,
          vehicleCategoryLabel(profile.vehicleCategory)
        ].forEach((text) => {
          const td = document.createElement("td");
          td.textContent = text;
          row.appendChild(td);
        });
        const actionTd = document.createElement("td");
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn danger small";
        delBtn.textContent = "Eliminar";
        delBtn.setAttribute("data-delete-profile", profile.id);
        actionTd.appendChild(delBtn);
        row.appendChild(actionTd);
        profilesList.appendChild(row);
      } else {
        const item = document.createElement("li");
        item.textContent = `${profile.name} | RUT: ${profile.rut} | ${profile.email} | ${profile.phone} | Patente: ${profile.plate} | Modelo: ${profile.vehicleModel} | Tipo: ${vehicleCategoryLabel(profile.vehicleCategory)}`;
        profilesList.appendChild(item);
      }
    }
  });

  if (profileSelect && !isAdmin && session) {
    let match = null;
    if (visibleProfiles.length === 1) {
      match = visibleProfiles[0];
    } else if (visibleProfiles.length > 1) {
      match = pickClientProfileForSelect(session, visibleProfiles);
    }
    if (match) {
      const idStr = String(match.id);
      if (!profileIdsEqual(getAuthSession()?.profileId, match.id)) {
        const s = getAuthSession();
        if (s) {
          setAuthSession({ ...s, profileId: idStr, email: String(s.email || match.email || "").trim().toLowerCase() });
        }
      }
      profileSelect.value = idStr;
      if (clientSingleProfile && profileSelect.options.length === 1) {
        profileSelect.selectedIndex = 0;
      }
    }
  }

  const clientProfileForHidden = !isAdmin && session && visibleProfiles.length === 1 ? visibleProfiles[0] : null;
  syncBookingProfileFieldForSession(session, isAdmin, clientProfileForHidden);

  if (
    profileSelect &&
    !isAdmin &&
    session &&
    visibleProfiles.length === 0 &&
    profiles.length > 0 &&
    bookingMessageBox &&
    bookingForm &&
    !bookingForm.classList.contains("hidden")
  ) {
    showMessage(
      bookingMessageBox,
      "No se encontró su perfil en el taller con este acceso. Compruebe que el correo de inicio de sesión sea el mismo del registro, o registre un perfil nuevo.",
      "error"
    );
  }
}

async function renderServices() {
  let services = [];
  try {
    const data = await api.getServices();
    services = Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn("[catalogo] Falló la carga de servicios desde el servidor; se muestran valores por defecto.", err);
    services = DEFAULT_SERVICES.map((s) => ({ ...s }));
  }
  lastServices = services;
  try {
    vehiclePricingData = await api.getVehiclePricing();
  } catch {
    vehiclePricingData = { prices: {} };
  }

  if (servicesGrid) {
    servicesGrid.innerHTML = "";
  }
  if (serviceSelect) {
    serviceSelect.innerHTML = "";
  }

  if (adminServicesList) {
    adminServicesList.innerHTML = "";
  }
  services.forEach((service) => {
    if (servicesGrid) {
      const card = document.createElement("article");
      card.className = "card card--service-book";
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.setAttribute("aria-label", `Reservar servicio: ${service.name}`);
      card.innerHTML = `<h3>${escapeHtml(service.name)}</h3><p>${escapeHtml(service.description)}</p>${formatServicePricesHtml(service.id)}<p class="card-book-hint">Seleccione para iniciar la reserva</p>`;
      card.addEventListener("click", () => handlePublicServiceCardClick(service.id));
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          handlePublicServiceCardClick(service.id);
        }
      });
      servicesGrid.appendChild(card);
    }

    if (adminServicesList && serviceIdInput) {
      const row = document.createElement("li");
      row.innerHTML = `<strong>${service.name}</strong><br>${service.description}`;
      const actions = document.createElement("div");
      actions.className = "row-actions";
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn secondary small";
      editBtn.textContent = "Editar";
      editBtn.addEventListener("click", () => {
        const serviceNameInput = document.getElementById("service-name");
        const serviceDescriptionInput = document.getElementById("service-description");
        if (!serviceNameInput || !serviceDescriptionInput) {
          return;
        }
        serviceIdInput.value = service.id;
        serviceNameInput.value = service.name;
        serviceDescriptionInput.value = service.description;
      });

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "btn danger small";
      deleteBtn.textContent = "Eliminar";
      deleteBtn.addEventListener("click", async () => {
        await api.deleteService(service.id);
        showMessage(serviceFormMessage, "Servicio eliminado.", "ok");
        await renderServices();
      });

      actions.appendChild(editBtn);
      actions.appendChild(deleteBtn);
      row.appendChild(actions);
      adminServicesList.appendChild(row);
    }
  });
  rebuildServiceSelectOptions();
  try {
    await renderVehiclePricingAdmin();
  } catch {
    /* panel admin de precios es opcional */
  }
  applyPendingServiceFromUrl();
}

function isLikelyOfflineFetchError(error) {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    msg === "Failed to fetch" ||
    /NetworkError|Load failed|network error|ERR_CONNECTION|Failed to load resource/i.test(msg)
  );
}

async function renderTimeSlots() {
  if (!dateInput || !timeSelect) {
    return;
  }
  setDateMinimumToday();
  let selectedDate = dateInput.value;
  const todayYmd = toYMD(new Date());
  if (selectedDate && selectedDate < todayYmd) {
    dateInput.value = todayYmd;
    selectedDate = dateInput.value;
  }
  let slots = [];
  let bookings = [];
  try {
    const pair = await Promise.all([api.getSlots(), api.getBookings()]);
    slots = Array.isArray(pair[0]) ? pair[0] : [];
    bookings = Array.isArray(pair[1]) ? pair[1] : [];
  } catch (error) {
    console.warn("[agenda] No se pudieron obtener cupos desde el servidor; se usa plantilla local.", error);
    slots = [...DEFAULT_SLOTS];
    bookings = [];
    if (
      isLikelyOfflineFetchError(error) &&
      bookingMessageBox &&
      getAuthSession() &&
      bookingForm &&
      !bookingForm.classList.contains("hidden")
    ) {
      showMessage(
        bookingMessageBox,
        "Sin conexión al servidor. Abra el sitio desde la misma dirección donde corre el servicio (por ejemplo http://localhost:3000), no al abrir el HTML directamente desde carpetas.",
        "error"
      );
    }
  }
  const bookedTimes = new Set(
    bookings.filter((booking) => booking.date === selectedDate).map((booking) => booking.time)
  );
  timeSelect.innerHTML = "";
  if (!selectedDate) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Seleccione primero la fecha";
    timeSelect.appendChild(option);
    return;
  }
  const defaultOption = document.createElement("option");
  defaultOption.value = "";
  defaultOption.textContent = "Seleccione un horario";
  timeSelect.appendChild(defaultOption);

  let freeCount = 0;
  for (const slot of slots) {
    if (bookedTimes.has(slot)) {
      continue;
    }
    if (isSlotInPast(selectedDate, slot)) {
      continue;
    }
    freeCount += 1;
    const option = document.createElement("option");
    option.value = slot;
    option.textContent = slot;
    timeSelect.appendChild(option);
  }

  if (freeCount === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Sin horarios disponibles (reservados o ya transcurridos)";
    option.disabled = true;
    timeSelect.appendChild(option);
  }
}

async function renderSlotsAdmin() {
  if (!slotsList) {
    return;
  }
  let slots = [];
  try {
    const raw = await api.getSlots();
    slots = Array.isArray(raw) ? raw : [];
  } catch (error) {
    console.warn("[admin] No se pudo cargar la plantilla de horarios:", error);
    slotsList.innerHTML = "";
    if (slotMessage) {
      const hint = isLikelyOfflineFetchError(error)
        ? "Sin conexión al servidor. Use http://localhost:3000 con node server.js en marcha."
        : "No fue posible cargar los horarios.";
      showMessage(slotMessage, hint, "error");
    }
    await renderAdminSchedule();
    return;
  }
  slotsList.innerHTML = "";
  slots.forEach((slot) => {
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn danger small";
    removeBtn.textContent = "Quitar";
    removeBtn.addEventListener("click", async () => {
      await api.removeSlot(slot);
      showMessage(slotMessage, `Horario ${slot} eliminado.`, "ok");
      await renderSlotsAdmin();
      await renderTimeSlots();
    });

    if (slotsList.tagName === "TBODY") {
      const row = document.createElement("tr");
      const timeCell = document.createElement("td");
      timeCell.textContent = slot;
      const actionCell = document.createElement("td");
      actionCell.appendChild(removeBtn);
      row.appendChild(timeCell);
      row.appendChild(actionCell);
      slotsList.appendChild(row);
    } else {
      const row = document.createElement("li");
      row.textContent = `Horario: ${slot}`;
      const actions = document.createElement("div");
      actions.className = "row-actions";
      actions.appendChild(removeBtn);
      row.appendChild(actions);
      slotsList.appendChild(row);
    }
  });
  await renderAdminSchedule();
}

async function renderAdminSchedule() {
  if (!isAdminLoggedIn()) {
    return;
  }
  if (!adminScheduleWrap && !adminBookingsWrap) {
    return;
  }

  let bookings = [];
  let slots = [];
  let profiles = [];
  let services = [];
  try {
    const pack = await Promise.all([api.getBookings(), api.getSlots(), api.getProfiles(), api.getServices()]);
    bookings = Array.isArray(pack[0]) ? pack[0] : [];
    slots = Array.isArray(pack[1]) ? pack[1] : [];
    profiles = Array.isArray(pack[2]) ? pack[2] : [];
    services = Array.isArray(pack[3]) ? pack[3] : [];
  } catch (error) {
    console.warn("[admin] No se pudo cargar la vista de agenda:", error);
    if (adminLoginMessage) {
      const hint = isLikelyOfflineFetchError(error)
        ? "Sin conexión al servidor. Compruebe que el sitio se sirva desde el puerto del backend (p. ej. localhost:3000)."
        : "No fue posible cargar reservas y cupos.";
      showMessage(adminLoginMessage, hint, "error");
    }
    if (adminBookingsWrap) {
      adminBookingsWrap.innerHTML = "";
    }
    if (adminScheduleWrap) {
      adminScheduleWrap.innerHTML = "";
    }
    return;
  }

  const profileById = Object.fromEntries(profiles.map((p) => [p.id, p]));
  const serviceById = Object.fromEntries(services.map((s) => [s.id, s]));
  const occupied = new Map();
  bookings.forEach((b) => {
    occupied.set(`${b.date}|${b.time}`, b);
  });

  if (adminBookingsWrap) {
    const sorted = [...bookings].sort((a, b) => {
      if (a.date !== b.date) {
        return a.date.localeCompare(b.date);
      }
      return a.time.localeCompare(b.time);
    });
    const rows = sorted
      .map((b) => {
        const p = profileById[b.profileId];
        const s = serviceById[b.serviceId];
        const name = p ? p.name : "—";
        const rut = p ? p.rut : "—";
        const email = p ? p.email : "—";
        const phone = p ? p.phone : "—";
        const plate = p ? p.plate : "—";
        const vehicle = p ? p.vehicleModel : "—";
        const tipoVeh = p ? vehicleCategoryLabel(p.vehicleCategory) : "—";
        const svc = s ? s.name : "—";
        return `<tr>
          <td>${escapeHtml(b.date)}</td>
          <td>${escapeHtml(b.time)}</td>
          <td>${escapeHtml(name)}</td>
          <td>${escapeHtml(rut)}</td>
          <td>${escapeHtml(email)}</td>
          <td>${escapeHtml(phone)}</td>
          <td>${escapeHtml(plate)}</td>
          <td>${escapeHtml(vehicle)}</td>
          <td>${escapeHtml(tipoVeh)}</td>
          <td>${escapeHtml(svc)}</td>
          <td><div class="row-actions" style="margin-top:0">
            <button type="button" class="btn secondary small" data-edit-booking="${escapeHtml(b.id)}">Editar</button>
            <button type="button" class="btn danger small" data-delete-booking="${escapeHtml(b.id)}">Liberar</button>
          </div></td>
        </tr>`;
      })
      .join("");
    adminBookingsWrap.innerHTML = `
      <table class="excel-table" aria-label="Reservas registradas">
        <thead>
          <tr>
            <th>Fecha</th>
            <th>Hora</th>
            <th>Cliente</th>
            <th>RUT</th>
            <th>Correo</th>
            <th>Teléfono</th>
            <th>Patente</th>
            <th>Vehículo</th>
            <th>Tipo</th>
            <th>Servicio</th>
            <th>Acción</th>
          </tr>
        </thead>
        <tbody>${rows || '<tr><td colspan="11">Sin reservas.</td></tr>'}</tbody>
      </table>`;
  }

  if (adminScheduleWrap && adminWeekStartInput) {
    if (!adminWeekStartInput.value) {
      adminWeekStartInput.value = toYMD(getMonday(new Date()));
    }
    const weekStart = parseYMDLocal(adminWeekStartInput.value);
    const dayHeaders = [];
    const dayKeys = [];
    for (let i = 0; i < 7; i += 1) {
      const day = addDaysLocal(weekStart, i);
      const key = toYMD(day);
      dayKeys.push(key);
      const label = `${WEEKDAY_SHORT[day.getDay()]} ${String(day.getDate()).padStart(2, "0")}/${String(day.getMonth() + 1).padStart(2, "0")}`;
      dayHeaders.push(`<th class="schedule-cell">${escapeHtml(label)}<br><span class="schedule-sub">${escapeHtml(key)}</span></th>`);
    }

    const bodyRows = slots.map((slot) => {
      const cells = dayKeys.map((dateKey) => {
        const booking = occupied.get(`${dateKey}|${slot}`);
        if (!booking) {
          return `<td class="schedule-cell free">Libre</td>`;
        }
        const p = profileById[booking.profileId];
        const s = serviceById[booking.serviceId];
        const title = p ? escapeHtml(p.name) : "Reservado";
        const sub = s ? escapeHtml(s.name) : "";
        return `<td class="schedule-cell busy">${title}${sub ? `<span class="schedule-sub">${sub}</span>` : ""}</td>`;
      });
      return `<tr><th>${escapeHtml(slot)}</th>${cells.join("")}</tr>`;
    });

    adminScheduleWrap.innerHTML = `
      <table class="excel-table" aria-label="Ocupación semanal">
        <thead>
          <tr>
            <th>Hora</th>
            ${dayHeaders.join("")}
          </tr>
        </thead>
        <tbody>${bodyRows.join("") || '<tr><td colspan="8">Sin franjas configuradas.</td></tr>'}</tbody>
      </table>`;
  }
}

function clearBookingNotifyLinks() {
  if (!bookingNotifyLinks) {
    return;
  }
  bookingNotifyLinks.classList.add("hidden");
  bookingNotifyLinks.innerHTML = "";
}

function renderBookingNotifyLinks({ emailSent, emailError, mailtoHref, waMeHref }) {
  if (!bookingNotifyLinks) {
    return;
  }
  clearBookingNotifyLinks();
  if (emailSent && !waMeHref) {
    return;
  }
  if (!mailtoHref && !waMeHref) {
    return;
  }
  bookingNotifyLinks.classList.remove("hidden");
  const hint = document.createElement("p");
  hint.className = "notify-hint";
  hint.textContent = emailSent
    ? "Opcional: si desea reforzar el aviso al taller, utilice el botón de WhatsApp (no se abre ninguna ventana automáticamente)."
    : emailError
      ? `No fue posible enviar el correo automático (${emailError}). Puede utilizar el borrador de correo o WhatsApp indicados a continuación.`
      : "Utilice los botones siguientes para enviar un borrador al cliente o contactar al taller por WhatsApp.";
  bookingNotifyLinks.appendChild(hint);
  if (!emailSent && mailtoHref) {
    const a = document.createElement("a");
    a.className = "btn secondary small";
    a.href = mailtoHref;
    a.textContent = "Abrir borrador de correo (cliente)";
    bookingNotifyLinks.appendChild(a);
  }
  if (waMeHref) {
    const a = document.createElement("a");
    a.className = "btn secondary small";
    a.href = waMeHref;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = "Contactar al taller (WhatsApp)";
    bookingNotifyLinks.appendChild(a);
  }
}

async function sendConfirmationMessages({ profile, service, date, time }) {
  const subject = "Confirmación de hora de servicio — Egaña Automotriz";
  const tipoCliente = profile ? vehicleCategoryLabel(profile.vehicleCategory) : "";
  const fechaLarga = profile && service ? formatReservationDateEs(date) : "";
  const bodyText =
    profile && service
      ? [
          `Estimado/a ${profile.name},`,
          "",
          "Su hora de servicio en Egaña Automotriz ha quedado confirmada.",
          "",
          "DETALLE DEL TURNO",
          `• Servicio: ${service.name}`,
          `• Fecha: ${fechaLarga}`,
          `• Hora: ${time} hrs`,
          "",
          "VEHÍCULO",
          `• Modelo: ${profile.vehicleModel}`,
          `• Patente: ${profile.plate}`,
          `• Tipo: ${tipoCliente}`,
          "",
          "DATOS DE CONTACTO",
          `• Teléfono: ${profile.phone}`,
          `• RUT: ${profile.rut}`,
          `• Correo: ${profile.email}`,
          "",
          "Recomendaciones: concurra con algunos minutos de anticipación. Para reprogramar o anular, contacte al taller con la mayor antelación posible.",
          "",
          "Atentamente,",
          "Egaña Automotriz"
        ].join("\n")
      : "";
  const ownerMessage =
    profile && service
      ? [
          "Nueva reserva en Egaña Automotriz:",
          `Cliente: ${profile.name}`,
          `Tipo vehículo: ${tipoCliente}`,
          `Fecha: ${date}  Hora: ${time}`,
          `Servicio: ${service.name}`,
          `Patente: ${profile.plate}  Vehículo: ${profile.vehicleModel}`,
          `Tel cliente: ${profile.phone}`,
          `Correo: ${profile.email}`
        ].join("\n")
      : "";

  const mailtoQs = new URLSearchParams({ subject, body: bodyText });
  const mailtoHref =
    profile && profile.email ? `mailto:${profile.email}?${mailtoQs.toString()}` : "";
  const waMeHref =
    ownerMessage && ownerWhatsappDigits
      ? `https://wa.me/${ownerWhatsappDigits}?text=${encodeURIComponent(ownerMessage)}`
      : "";

  if (!profile || !service) {
    return { emailSent: false, emailError: null, mailtoHref, waMeHref };
  }

  const emailPayload = {
    to: profile.email,
    subject,
    message: bodyText,
    html: buildBookingConfirmationHtml(profile, service, date, time)
  };

  let emailSent = false;
  let emailError = null;

  try {
    await api.sendEmailConfirmation(emailPayload);
    emailSent = true;
  } catch (err) {
    emailError = err instanceof Error ? err.message : String(err);
  }

  return { emailSent, emailError, mailtoHref, waMeHref };
}

async function handleProfileSubmit(event) {
  event.preventDefault();
  const formData = new FormData(profileForm);
  const profileInput = {
    name: formData.get("name").toString(),
    rut: formData.get("rut").toString(),
    email: formData.get("email").toString(),
    phone: formData.get("phone").toString(),
    plate: formData.get("plate").toString(),
    vehicleModel: formData.get("vehicleModel").toString(),
    vehicleCategory: formData.get("vehicleCategory")?.toString() || "city"
  };

  if (!isValidRut(profileInput.rut)) {
    showMessage(profileMessageBox, "RUT inválido. Utilice el formato 12.345.678-9.", "error");
    return;
  }
  if (!normalizePlate(profileInput.plate)) {
    showMessage(profileMessageBox, "La patente es obligatoria.", "error");
    return;
  }

  try {
    const createdProfile = await api.createProfile(profileInput);
    setAuthSession({
      role: "cliente",
      name: String(createdProfile.name || profileInput.name || "").trim(),
      email: normalizeEmailForMatch(createdProfile.email || profileInput.email),
      profileId: normalizedProfileId(createdProfile.id)
    });
    try {
      sessionStorage.setItem(STORAGE.clientLoginPasswordEphemeral, cleanRut(profileInput.rut));
    } catch {
      /* */
    }
    showMessage(profileMessageBox, `Perfil creado para ${createdProfile.name}. Ya puede reservar su hora abajo.`, "ok");
    profileForm.reset();
    closeRegisterModal();
    applyAdminVisibility();
    await refreshAgendaAfterAuthChange();
  } catch (error) {
    showMessage(profileMessageBox, error.message, "error");
  }
}

/**
 * Id de perfil para la reserva: el FormData a veces no trae el input oculto o el select deshabilitado;
 * para clientes se deriva siempre de la sesión + lista de perfiles (recarga desde API si hace falta).
 */
async function resolveBookingProfileIdForSubmit(session, formData) {
  let id = (formData.get("profileId")?.toString() ?? "").trim();
  const hidden = document.getElementById(BOOKING_PROFILE_HIDDEN_INPUT_ID);
  if (!id && hidden?.value) {
    id = String(hidden.value).trim();
  }

  if (!session || sessionRoleIsAdmin(session)) {
    return id;
  }

  const sessionLive = getAuthSession() || session;

  let list = [];
  try {
    list = await api.getProfiles();
    lastProfiles = Array.isArray(list) ? list : [];
  } catch {
    list = Array.isArray(lastProfiles) ? lastProfiles : [];
  }

  const resolved = resolveLoggedInClientProfile(sessionLive, list);
  if (resolved) {
    return String(resolved.id);
  }

  if (id) {
    return id;
  }

  const fromId = normalizedProfileId(sessionLive.profileId ?? sessionLive.profile_id);
  if (fromId) {
    return fromId;
  }

  const em = getClientMatchEmail(sessionLive);
  if (em && list.length) {
    const p = list.find((x) => normalizeEmailForMatch(x.email) === em);
    if (p) {
      return String(p.id);
    }
  }

  try {
    const backup = localStorage.getItem(STORAGE.clientProfileIdBackup);
    const bid = normalizedProfileId(backup);
    if (bid) {
      return bid;
    }
  } catch {
    /* */
  }

  const reloginPid = await refreshClientSessionViaStoredCredentials();
  if (reloginPid) {
    return reloginPid;
  }

  return "";
}

async function handleBookingSubmit(event) {
  event.preventDefault();
  if (!getAuthSession()) {
    showMessage(bookingMessageBox, "Debe iniciar sesión o registrar un perfil para agendar.", "error");
    openAdminModal();
    return;
  }
  if (!bookingForm) {
    return;
  }
  const formData = new FormData(bookingForm);
  const session = getAuthSession();
  const profileIdField = await resolveBookingProfileIdForSubmit(session, formData);
  const hiddenEl = document.getElementById(BOOKING_PROFILE_HIDDEN_INPUT_ID);
  if (hiddenEl && profileIdField.trim()) {
    hiddenEl.value = profileIdField.trim();
  }
  if (profileSelect && profileIdField.trim()) {
    profileSelect.value = profileIdField.trim();
  }
  const bookingInput = {
    profileId: profileIdField.trim(),
    serviceId: formData.get("service").toString(),
    date: formData.get("date").toString(),
    time: formData.get("time").toString()
  };

  if (!bookingInput.profileId) {
    showMessage(
      bookingMessageBox,
      sessionRoleIsAdmin(session)
        ? "Seleccione el perfil del cliente en la lista."
        : "No se pudo vincular su sesión con un perfil. Cierre sesión, entre de nuevo, y compruebe que el servidor responda (recargue la página). Si persiste, contacte al taller.",
      "error"
    );
    return;
  }
  if (!bookingInput.serviceId) {
    showMessage(bookingMessageBox, "Debe seleccionar un servicio.", "error");
    return;
  }
  if (!bookingInput.date || !bookingInput.time) {
    showMessage(bookingMessageBox, "Debe seleccionar una fecha y un horario válidos.", "error");
    return;
  }

  setDateMinimumToday();
  if (bookingInput.date < toYMD(new Date())) {
    showMessage(bookingMessageBox, "No es posible reservar fechas ya transcurridas.", "error");
    await renderTimeSlots();
    return;
  }
  if (isSlotInPast(bookingInput.date, bookingInput.time)) {
    showMessage(bookingMessageBox, "El horario seleccionado ya no está disponible. Elija otro cupo.", "error");
    await renderTimeSlots();
    return;
  }

  try {
    clearBookingNotifyLinks();
    const booking = await api.createBooking(bookingInput);
    const profiles = await api.getProfiles();
    const services = await api.getServices();
    const selectedProfile = profiles.find((profile) => profileIdsEqual(profile.id, booking.profileId));
    const selectedService = services.find((service) => service.id === booking.serviceId);
    const sendStatus = await sendConfirmationMessages({
      profile: selectedProfile,
      service: selectedService,
      date: booking.date,
      time: booking.time
    });

    renderBookingNotifyLinks(sendStatus);

    const notifText = (() => {
      const bits = [];
      if (sendStatus.emailSent) {
        bits.push("Se envió correo de confirmación al cliente.");
      } else if (sendStatus.emailError) {
        bits.push(`Correo no enviado: ${sendStatus.emailError}`);
      } else {
        bits.push("Correo automático no disponible; utilice el enlace de borrador si corresponde.");
      }
      bits.push("Puede reforzar el aviso al taller mediante el enlace de WhatsApp en esta página.");
      return ` ${bits.join(" ")}`;
    })();

    showMessage(
      bookingMessageBox,
      `Reserva confirmada para ${selectedProfile ? selectedProfile.name : "cliente"} el ${booking.date} a las ${booking.time}.${notifText}`,
      "ok"
    );
    bookingForm.reset();
    ensureAgendaDateDefault();
    await renderProfiles();
    rebuildServiceSelectOptions();
    await renderTimeSlots();
    await renderAdminSchedule();
  } catch (error) {
    showMessage(bookingMessageBox, error.message, "error");
    await renderTimeSlots();
  }
}

function initMobileNav() {
  const closeAll = () => {
    document.querySelectorAll(".top-nav.is-open").forEach((nav) => {
      nav.classList.remove("is-open");
      const b = nav.querySelector(".nav-menu-toggle");
      if (b) {
        b.setAttribute("aria-expanded", "false");
        b.setAttribute("aria-label", "Abrir menú");
      }
    });
    document.body.style.overflow = "";
  };

  window.matchMedia("(min-width: 769px)").addEventListener("change", (e) => {
    if (e.matches) {
      closeAll();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeAll();
    }
  });

  document.querySelectorAll(".nav-menu-toggle").forEach((btn) => {
    const nav = btn.closest(".top-nav");
    if (!nav) {
      return;
    }
    const panel = nav.querySelector("#primary-nav");
    btn.addEventListener("click", () => {
      const wasOpen = nav.classList.contains("is-open");
      document.querySelectorAll(".top-nav.is-open").forEach((n) => {
        if (n !== nav) {
          n.classList.remove("is-open");
          const ob = n.querySelector(".nav-menu-toggle");
          if (ob) {
            ob.setAttribute("aria-expanded", "false");
            ob.setAttribute("aria-label", "Abrir menú");
          }
        }
      });
      nav.classList.toggle("is-open", !wasOpen);
      const open = nav.classList.contains("is-open");
      btn.setAttribute("aria-expanded", String(open));
      btn.setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú");
      document.body.style.overflow = open && window.matchMedia("(max-width: 768px)").matches ? "hidden" : "";
    });
    panel?.addEventListener("click", (ev) => {
      const t = ev.target;
      if (t instanceof HTMLElement && (t.closest("a") || t.closest("button"))) {
        closeAll();
      }
    });
  });
}

function setSocialLinks() {
  const businessName = "Egaña Automotriz";
  const prefilled = encodeURIComponent(
    `Buenos días, ${businessName}. Solicito información respecto de una hora de servicio.`
  );
  const prefVentas = encodeURIComponent(
    `Buenos días, ${businessName}. Solicito información respecto de vehículos disponibles.`
  );
  if (whatsappLink) {
    whatsappLink.href = `https://wa.me/${ownerWhatsappDigits}?text=${prefilled}`;
  }
  if (whatsappVentasLink) {
    whatsappVentasLink.href = `https://wa.me/56976466414?text=${prefVentas}`;
  }
  if (instagramLink) {
    instagramLink.href = "https://www.instagram.com/servitecaegana/";
  }
}

function closeBookingEditModal() {
  const el = document.getElementById("booking-edit-modal");
  if (!el) {
    return;
  }
  el.classList.add("hidden");
  el.setAttribute("aria-hidden", "true");
}

function ensureBookingEditModal() {
  let el = document.getElementById("booking-edit-modal");
  if (el) {
    return el;
  }
  el = document.createElement("aside");
  el.id = "booking-edit-modal";
  el.className = "modal hidden";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="booking-edit-title">
      <h3 id="booking-edit-title">Editar reserva</h3>
      <p class="section-intro">Modifique fecha, hora, servicio o cliente según corresponda. Al reprogramar, el cupo anterior quedará liberado automáticamente.</p>
      <form id="booking-edit-form" class="booking-form">
        <input type="hidden" id="booking-edit-id" name="bookingId" value="">
        <div class="field">
          <label for="booking-edit-profile">Perfil</label>
          <select id="booking-edit-profile" name="profileId" required></select>
        </div>
        <div class="field">
          <label for="booking-edit-service">Servicio</label>
          <select id="booking-edit-service" name="serviceId" required></select>
        </div>
        <div class="field">
          <label for="booking-edit-date">Fecha</label>
          <input id="booking-edit-date" name="date" type="date" required>
        </div>
        <div class="field">
          <label for="booking-edit-time">Hora</label>
          <select id="booking-edit-time" name="time" required></select>
        </div>
        <div class="social-links" style="margin-top:1rem">
          <button type="button" class="btn secondary" id="booking-edit-cancel">Cancelar</button>
          <button type="submit" class="btn primary">Guardar cambios</button>
        </div>
        <p id="booking-edit-message" class="booking-message" aria-live="polite"></p>
      </form>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener("click", (ev) => {
    if (ev.target === el) {
      closeBookingEditModal();
    }
  });
  el.querySelector("#booking-edit-cancel").addEventListener("click", closeBookingEditModal);
  el.querySelector("#booking-edit-form").addEventListener("submit", handleBookingEditSubmit);
  el.querySelector("#booking-edit-date").addEventListener("change", () => {
    void refreshBookingEditTimeOptions();
  });
  return el;
}

async function refreshBookingEditTimeOptions() {
  const idEl = document.getElementById("booking-edit-id");
  const dateEl = document.getElementById("booking-edit-date");
  const timeEl = document.getElementById("booking-edit-time");
  const msgEl = document.getElementById("booking-edit-message");
  if (!idEl || !dateEl || !timeEl) {
    return;
  }
  const bookingId = idEl.value;
  const selectedDate = dateEl.value;
  if (!bookingId || !selectedDate) {
    timeEl.innerHTML = "";
    return;
  }
  const prevTime = timeEl.value;
  try {
    const [slots, bookings] = await Promise.all([api.getSlots(), api.getBookings()]);
    const self = bookings.find((b) => b.id === bookingId);
    const bookedOther = new Set(
      bookings.filter((b) => b.date === selectedDate && b.id !== bookingId).map((b) => b.time)
    );
    timeEl.innerHTML = "";
    for (const slot of slots) {
      if (bookedOther.has(slot)) {
        continue;
      }
      if (isSlotInPast(selectedDate, slot)) {
        continue;
      }
      const o = document.createElement("option");
      o.value = slot;
      o.textContent = slot;
      timeEl.appendChild(o);
    }
    if (self && selectedDate === self.date && self.time && !bookedOther.has(self.time)) {
      if (![...timeEl.options].some((opt) => opt.value === self.time)) {
        const o = document.createElement("option");
        o.value = self.time;
        o.textContent = `${self.time} (actual)`;
        timeEl.appendChild(o);
      }
    }
    if (prevTime && [...timeEl.options].some((opt) => opt.value === prevTime)) {
      timeEl.value = prevTime;
    } else if (self && selectedDate === self.date && self.time) {
      timeEl.value = self.time;
    } else if (timeEl.options[0]) {
      timeEl.selectedIndex = 0;
    }
    if (msgEl && timeEl.options.length === 0) {
      showMessage(msgEl, "No hay horarios disponibles en la fecha indicada. Seleccione otra fecha.", "error");
    } else if (msgEl) {
      msgEl.textContent = "";
      msgEl.classList.remove("ok", "error");
    }
  } catch (error) {
    if (msgEl) {
      showMessage(msgEl, error instanceof Error ? error.message : "Error al cargar horarios.", "error");
    }
  }
}

async function openBookingEditDialog(bookingId) {
  const msgBox = document.getElementById("booking-edit-message");
  try {
    const [bookings, profiles, services] = await Promise.all([
      api.getBookings(),
      api.getProfiles(),
      api.getServices()
    ]);
    const booking = bookings.find((b) => b.id === bookingId);
    if (!booking) {
      showMessage(adminLoginMessage, "No se encontró esa reserva.", "error");
      return;
    }
    ensureBookingEditModal();
    const modal = document.getElementById("booking-edit-modal");
    const idInput = document.getElementById("booking-edit-id");
    const profileSel = document.getElementById("booking-edit-profile");
    const serviceSel = document.getElementById("booking-edit-service");
    const dateEl = document.getElementById("booking-edit-date");
    if (!modal || !idInput || !profileSel || !serviceSel || !dateEl) {
      return;
    }
    if (msgBox) {
      msgBox.textContent = "";
      msgBox.classList.remove("ok", "error");
    }
    idInput.value = booking.id;
    profileSel.innerHTML = "";
    profiles.forEach((p) => {
      const o = document.createElement("option");
      o.value = p.id;
      o.textContent = formatProfileLabel(p);
      profileSel.appendChild(o);
    });
    profileSel.value = booking.profileId;
    serviceSel.innerHTML = "";
    services.forEach((s) => {
      const o = document.createElement("option");
      o.value = s.id;
      o.textContent = s.name;
      serviceSel.appendChild(o);
    });
    serviceSel.value = booking.serviceId;
    const today = toYMD(new Date());
    dateEl.min = booking.date < today ? booking.date : today;
    dateEl.value = booking.date;
    await refreshBookingEditTimeOptions();
    modal.classList.remove("hidden");
    modal.setAttribute("aria-hidden", "false");
  } catch (error) {
    showMessage(adminLoginMessage, error instanceof Error ? error.message : "Error al abrir el editor.", "error");
  }
}

async function handleBookingEditSubmit(event) {
  event.preventDefault();
  const msgEl = document.getElementById("booking-edit-message");
  const form = document.getElementById("booking-edit-form");
  const idInput = document.getElementById("booking-edit-id");
  if (!form || !idInput) {
    return;
  }
  const bookingId = idInput.value;
  const fd = new FormData(form);
  const body = {
    profileId: fd.get("profileId").toString(),
    serviceId: fd.get("serviceId").toString(),
    date: fd.get("date").toString(),
    time: fd.get("time").toString()
  };
  if (!body.profileId || !body.serviceId || !body.date || !body.time) {
      showMessage(msgEl, "Complete perfil, servicio, fecha y hora.", "error");
    return;
  }
  const today = toYMD(new Date());
  if (body.date === today && isSlotInPast(body.date, body.time)) {
      showMessage(msgEl, "El horario seleccionado ya no está disponible. Elija otra hora.", "error");
    return;
  }
  try {
    await api.updateBooking(bookingId, body);
    closeBookingEditModal();
    showMessage(adminLoginMessage, "Reserva actualizada.", "ok");
    await renderTimeSlots();
    await renderAdminSchedule();
  } catch (error) {
    showMessage(msgEl, error instanceof Error ? error.message : "Error al guardar.", "error");
  }
}

function bindAdminDeleteControls() {
  if (document.body.dataset.adminPanelActionsBound) {
    return;
  }
  document.body.dataset.adminPanelActionsBound = "1";
  document.body.addEventListener(
    "click",
    async (event) => {
      let el = event.target;
      if (el == null) {
        return;
      }
      if (el.nodeType === Node.TEXT_NODE) {
        el = el.parentElement;
      }
      if (!(el instanceof Element)) {
        return;
      }
      const target = el;

      const wantsProfileDelete = target.closest("[data-delete-profile]");
    const wantsBookingDelete = target.closest("[data-delete-booking]");
    const wantsBookingEdit = target.closest("[data-edit-booking]");
    if (!wantsProfileDelete && !wantsBookingDelete && !wantsBookingEdit) {
      return;
    }
    if (!isAdminLoggedIn()) {
      window.alert("Esta acción requiere credenciales autorizadas del taller. Inicie sesión con el acceso correspondiente.");
      return;
    }

    const profilesTableBody = document.getElementById("profiles-list");
    const profileBtn = wantsProfileDelete;
    if (profileBtn && profilesTableBody && profilesTableBody.contains(profileBtn)) {
      const profileId = profileBtn.getAttribute("data-delete-profile");
      if (!profileId) {
        return;
      }
      if (
        !window.confirm(
          "¿Eliminar este perfil? También se borrarán todas sus reservas. Esta acción no se puede deshacer."
        )
      ) {
        return;
      }
      try {
        await api.deleteProfile(profileId);
        showMessage(adminLoginMessage, "Perfil y reservas asociadas eliminados.", "ok");
        await renderProfiles();
        await renderTimeSlots();
        await renderAdminSchedule();
      } catch (error) {
        showMessage(adminLoginMessage, error instanceof Error ? error.message : "Error al eliminar.", "error");
      }
      return;
    }

    const bookingsWrap = document.getElementById("admin-bookings-wrap");
    const editBtn = wantsBookingEdit;
    if (editBtn && bookingsWrap && bookingsWrap.contains(editBtn)) {
      const bookingId = editBtn.getAttribute("data-edit-booking");
      if (bookingId) {
        await openBookingEditDialog(bookingId);
      }
      return;
    }

    const delBtn = wantsBookingDelete;
    if (!delBtn || !bookingsWrap || !bookingsWrap.contains(delBtn)) {
      return;
    }
    const bookingId = delBtn.getAttribute("data-delete-booking");
    if (!bookingId) {
      return;
    }
    if (!window.confirm("¿Liberar esta hora? El cupo quedará disponible para que otro cliente lo reserve.")) {
      return;
    }
    try {
      await api.deleteBooking(bookingId);
      showMessage(adminLoginMessage, "Reserva eliminada; la hora quedó libre.", "ok");
      await renderTimeSlots();
      await renderAdminSchedule();
    } catch (error) {
      showMessage(adminLoginMessage, error instanceof Error ? error.message : "Error al eliminar.", "error");
    }
    },
    true
  );
}

function initializeAdmin() {
  if (!adminAccessBtn) {
    return;
  }
  applyAdminVisibility();

  adminAccessBtn.addEventListener("click", () => {
    if (getAuthSession()) {
      setAuthSession(null);
      applyAdminVisibility();
      showMessage(adminLoginMessage, "Sesión cerrada.", "ok");
      void refreshAgendaAfterAuthChange();
      return;
    }
    openAdminModal();
  });

  // Fallback defensivo: si por alguna razón no tomó el listener directo,
  // este manejador delegado asegura que el botón siempre abra el login.
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    if (target.id !== "admin-access-btn") {
      return;
    }
    if (!getAuthSession()) {
      openAdminModal();
    }
  });

  if (!adminLoginForm) {
    return;
  }

  if (profileSelect && !profileSelect.dataset.pricingListener) {
    profileSelect.dataset.pricingListener = "1";
    profileSelect.addEventListener("change", () => rebuildServiceSelectOptions());
  }

  if (adminLoginCancel) {
    adminLoginCancel.addEventListener("click", closeAdminModal);
  }
  if (openRegisterModalBtn) {
    openRegisterModalBtn.addEventListener("click", () => {
      closeAdminModal();
      openRegisterModal();
    });
  }
  if (registerModalCancel) {
    registerModalCancel.addEventListener("click", closeRegisterModal);
  }
  if (agendaLoginBtn) {
    agendaLoginBtn.addEventListener("click", openAdminModal);
  }
  if (agendaCreateProfileBtn) {
    agendaCreateProfileBtn.addEventListener("click", () => {
      closeAdminModal();
      openRegisterModal();
    });
  }
  if (adminLoginModal) {
    adminLoginModal.addEventListener("click", (event) => {
      if (event.target === adminLoginModal) {
        closeAdminModal();
      }
    });
  }
  if (adminWeekStartInput) {
    adminWeekStartInput.addEventListener("change", () => {
      void renderAdminSchedule();
    });
  }
  if (registerModal) {
    registerModal.addEventListener("click", (event) => {
      if (event.target === registerModal) {
        closeRegisterModal();
      }
    });
  }

  adminLoginForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const formData = new FormData(adminLoginForm);
    const credentials = {
      email: formData.get("email").toString().trim().toLowerCase(),
      password: formData.get("password").toString().replace(/\r/g, "").trim()
    };
    api.login(credentials)
      .then(async (session) => {
        const raw = session && typeof session === "object" && !Array.isArray(session) ? session : {};
        const merged = {
          ...raw,
          email: normalizeEmailForMatch(raw.email || credentials.email),
          profileId: normalizedProfileId(raw.profileId ?? raw.profile_id ?? raw.ProfileId)
        };
        setAuthSession(merged);
        if (!sessionRoleIsAdmin(merged)) {
          try {
            sessionStorage.setItem(STORAGE.clientLoginPasswordEphemeral, credentials.password);
          } catch {
            /* */
          }
        } else {
          clearClientEphemeralLogin();
        }
        showMessage(adminLoginMessage, "Sesión iniciada correctamente.", "ok");
        if (authModalMessage) {
          authModalMessage.textContent = "";
          authModalMessage.classList.remove("ok", "error");
        }
        closeAdminModal();
        applyAdminVisibility();

        let pendingSid = "";
        try {
          pendingSid = sessionStorage.getItem(PENDING_BOOKING_SERVICE_KEY) || "";
        } catch {
          pendingSid = "";
        }
        if (pendingSid && isValidServiceIdForRedirect(pendingSid)) {
          try {
            sessionStorage.removeItem(PENDING_BOOKING_SERVICE_KEY);
          } catch {
            /* */
          }
          window.location.href = `reservas.html?service=${encodeURIComponent(pendingSid)}#agenda`;
          return;
        }

        try {
          await refreshAgendaAfterAuthChange();
        } catch (err) {
          console.error("[auth] Actualizar agenda tras login:", err);
        }
        if (sessionRoleIsAdmin(merged)) {
          void renderAdminSchedule();
          window.location.hash = "admin";
        }
      })
      .catch((error) => {
        const msg =
          error.message === "Failed to fetch"
            ? "No se pudo conectar al servidor. Abre la página desde http://localhost:3000 con el servidor en marcha."
            : error.message;
        showMessage(authModalMessage || adminLoginMessage, msg, "error");
      });
  });

  if (adminLogoutBtn) {
    adminLogoutBtn.addEventListener("click", () => {
      setAuthSession(null);
      applyAdminVisibility();
      showMessage(adminLoginMessage, "Sesión cerrada.", "ok");
      window.location.hash = "";
      void refreshAgendaAfterAuthChange();
    });
  }

  if (serviceForm) {
    serviceForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!isAdminLoggedIn()) {
        showMessage(serviceFormMessage, "Debe iniciar sesión con credenciales autorizadas para modificar el catálogo.", "error");
        return;
      }
      const formData = new FormData(serviceForm);
      const payload = {
        id: formData.get("id").toString(),
        name: formData.get("name").toString(),
        description: formData.get("description").toString()
      };
      try {
        await api.saveService(payload);
        serviceForm.reset();
        if (serviceIdInput) {
          serviceIdInput.value = "";
        }
        showMessage(serviceFormMessage, "Servicio guardado.", "ok");
        await renderServices();
      } catch (error) {
        showMessage(serviceFormMessage, error.message, "error");
      }
    });
  }

  if (slotForm) {
    slotForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!isAdminLoggedIn()) {
        showMessage(slotMessage, "Debe iniciar sesión con credenciales autorizadas para modificar la plantilla de horarios.", "error");
        return;
      }
      const slot = new FormData(slotForm).get("slot").toString();
      try {
        await api.addSlot(slot);
        slotForm.reset();
        showMessage(slotMessage, "Horario agregado.", "ok");
        await renderSlotsAdmin();
        await renderTimeSlots();
      } catch (error) {
        showMessage(slotMessage, error.message, "error");
      }
    });
  }
}

void (async () => {
  initMobileNav();
  setSocialLinks();
  setDateMinimumToday();
  bindAdminDeleteControls();
  initializeAdmin();
  updateAgendaAuthActions();
  await applyApiBaseFromStaticConfigFile();
  await Promise.all([loadPublicConfig(), renderProfiles()]);
  await renderServices();
  ensureAgendaDateDefault();
  await renderTimeSlots();
  await renderSlotsAdmin();
})();

if (dateInput) {
  dateInput.addEventListener("change", renderTimeSlots);
  dateInput.addEventListener("focus", () => {
    setDateMinimumToday();
    void renderTimeSlots();
  });
  window.addEventListener("pageshow", () => {
    setDateMinimumToday();
    void renderTimeSlots();
  });
  setInterval(() => {
    if (dateInput.value === toYMD(new Date())) {
      setDateMinimumToday();
      void renderTimeSlots();
    }
  }, 60_000);
}
if (profileForm) {
  profileForm.addEventListener("submit", handleProfileSubmit);
}
if (bookingForm) {
  bookingForm.addEventListener("submit", handleBookingSubmit);
}
