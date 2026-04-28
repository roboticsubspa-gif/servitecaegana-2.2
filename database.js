/**
 * Capa de datos: Supabase (PostgreSQL) si hay SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY,
 * si no, archivos JSON en /data (comportamiento anterior).
 */
const fs = require("fs");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");

const VEHICLE_CATEGORY_IDS = ["city", "suv", "pickup"];

function unwrapEnvQuotes(value) {
  const s = String(value ?? "").trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1);
  }
  return s;
}

function envValue(key, fallback) {
  const raw = process.env[key];
  if (raw === undefined || raw === null) {
    return fallback;
  }
  return String(raw).replace(/\r/g, "").trim();
}

function supabaseConfigured() {
  const url = envValue("SUPABASE_URL", "");
  const key = unwrapEnvQuotes(envValue("SUPABASE_SERVICE_ROLE_KEY", ""));
  if (!url || !key) {
    return false;
  }
  if (/placeholder|changeme|your_supabase/i.test(url) || /placeholder|changeme/i.test(key)) {
    return false;
  }
  return url.startsWith("https://") && key.length > 20;
}

let supabase = null;
let files = {};
let defaultServices = [];
let defaultSlots = [];
let idFn = () => "";

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), "utf8");
}

function sanitizeProfileRecord(p) {
  if (!p || typeof p !== "object") {
    return null;
  }
  const id = p.id != null ? String(p.id).trim() : "";
  const email = String(p.email ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, "");
  return { ...p, id, email };
}

function mapProfileRow(row) {
  if (!row) {
    return null;
  }
  return {
    id: row.id != null ? String(row.id).trim() : "",
    name: row.name,
    rut: row.rut,
    email: String(row.email ?? "")
      .trim()
      .toLowerCase()
      .replace(/[\u200B-\u200D\uFEFF]/g, ""),
    phone: row.phone,
    plate: row.plate,
    vehicleModel: row.vehicle_model,
    vehicleCategory: row.vehicle_category
  };
}

function mapBookingRow(row) {
  if (!row) {
    return null;
  }
  const d = row.booking_date;
  const dateStr = typeof d === "string" ? d.slice(0, 10) : d;
  return {
    id: row.id,
    profileId: row.profile_id,
    serviceId: row.service_id,
    date: dateStr,
    time: row.booking_time,
    createdAt: row.created_at,
    updatedAt: row.updated_at || undefined
  };
}

function initDatabase(config) {
  files = config.files;
  defaultServices = config.defaultServices;
  defaultSlots = config.defaultSlots;
  idFn = config.id;

  if (supabaseConfigured()) {
    supabase = createClient(envValue("SUPABASE_URL", ""), unwrapEnvQuotes(envValue("SUPABASE_SERVICE_ROLE_KEY", "")), {
      auth: { persistSession: false }
    });
    console.log("[db] Almacenamiento: Supabase (PostgreSQL)");
  } else {
    supabase = null;
    console.log("[db] Almacenamiento: archivos JSON en /data");
  }
}

function usingSupabase() {
  return Boolean(supabase);
}

async function mergeVehiclePricingWithServices() {
  const services = await getServices();
  if (!supabase) {
    const stored = readJson(files.vehiclePricing);
    const prices = { ...(stored.prices || {}) };
    for (const s of services) {
      if (!prices[s.id]) {
        prices[s.id] = { city: 0, suv: 0, pickup: 0 };
      } else {
        for (const key of VEHICLE_CATEGORY_IDS) {
          if (prices[s.id][key] === undefined || prices[s.id][key] === null) {
            prices[s.id][key] = 0;
          } else {
            prices[s.id][key] = Math.max(0, Number(prices[s.id][key]) || 0);
          }
        }
      }
    }
    return { services, prices };
  }

  const { data: rows, error } = await supabase.from("vehicle_prices").select("*");
  if (error) {
    throw new Error(error.message);
  }
  const byService = {};
  for (const r of rows || []) {
    byService[r.service_id] = {
      city: Math.max(0, Number(r.price_city) || 0),
      suv: Math.max(0, Number(r.price_suv) || 0),
      pickup: Math.max(0, Number(r.price_pickup) || 0)
    };
  }
  const prices = {};
  for (const s of services) {
    const row = byService[s.id] || { city: 0, suv: 0, pickup: 0 };
    prices[s.id] = { city: row.city, suv: row.suv, pickup: row.pickup };
  }
  return { services, prices };
}

async function getProfiles() {
  let list;
  if (!supabase) {
    list = readJson(files.profiles);
  } else {
    const { data, error } = await supabase.from("profiles").select("*").order("created_at", { ascending: true });
    if (error) {
      throw new Error(error.message);
    }
    list = (data || []).map(mapProfileRow);
  }
  if (!Array.isArray(list)) {
    return [];
  }
  return list.map(sanitizeProfileRecord).filter((p) => p && p.id);
}

async function createProfile(profile) {
  if (!supabase) {
    const profiles = readJson(files.profiles);
    profiles.push(profile);
    writeJson(files.profiles, profiles);
    return profile;
  }
  const row = {
    id: profile.id,
    name: profile.name,
    rut: profile.rut,
    email: profile.email,
    phone: profile.phone,
    plate: profile.plate,
    vehicle_model: profile.vehicleModel,
    vehicle_category: profile.vehicleCategory
  };
  const { data, error } = await supabase.from("profiles").insert(row).select("*").single();
  if (error) {
    const err = new Error(error.message);
    err.code = error.code;
    throw err;
  }
  return mapProfileRow(data);
}

async function removeProfileById(profileId) {
  if (!supabase) {
    const profiles = readJson(files.profiles);
    const nextProfiles = profiles.filter((p) => p.id !== profileId);
    if (nextProfiles.length === profiles.length) {
      return { ok: false, status: 404, message: "Perfil no encontrado." };
    }
    const bookings = readJson(files.bookings);
    const nextBookings = bookings.filter((b) => b.profileId !== profileId);
    writeJson(files.profiles, nextProfiles);
    writeJson(files.bookings, nextBookings);
    return { ok: true };
  }
  const { data: prof, error: e1 } = await supabase.from("profiles").select("id").eq("id", profileId).maybeSingle();
  if (e1) {
    throw new Error(e1.message);
  }
  if (!prof) {
    return { ok: false, status: 404, message: "Perfil no encontrado." };
  }
  const { error: e2 } = await supabase.from("bookings").delete().eq("profile_id", profileId);
  if (e2) {
    throw new Error(e2.message);
  }
  const { error: e3 } = await supabase.from("profiles").delete().eq("id", profileId);
  if (e3) {
    throw new Error(e3.message);
  }
  return { ok: true };
}

function normalizeServiceRow(r) {
  if (!r || typeof r !== "object") {
    return null;
  }
  const id = String(r.id ?? "").trim();
  const name = String(r.name ?? "").trim();
  const description = String(r.description ?? "").trim();
  if (!id || !name) {
    return null;
  }
  return { id, name, description: description || "Sin descripción." };
}

async function getServices() {
  if (!supabase) {
    let raw;
    try {
      raw = readJson(files.services);
    } catch {
      raw = [];
    }
    let list = Array.isArray(raw) ? raw.map(normalizeServiceRow).filter(Boolean) : [];
    if (list.length === 0) {
      writeJson(files.services, defaultServices);
      list = defaultServices.map((s) => ({ ...s }));
    }
    return list;
  }
  const { data, error } = await supabase.from("services").select("*").order("name", { ascending: true });
  if (error) {
    throw new Error(error.message);
  }
  let list = (data || []).map(normalizeServiceRow).filter(Boolean);
  if (list.length === 0 && defaultServices.length) {
    for (const s of defaultServices) {
      try {
        await saveService({ id: s.id, name: s.name, description: s.description });
      } catch (e) {
        console.error("[db] getServices: no se pudo sembrar servicio", s.id, e.message || e);
      }
    }
    const again = await supabase.from("services").select("*").order("name", { ascending: true });
    if (again.error) {
      throw new Error(again.error.message);
    }
    list = (again.data || []).map(normalizeServiceRow).filter(Boolean);
  }
  return list;
}

async function saveService(saved) {
  if (!supabase) {
    const services = readJson(files.services);
    const idx = services.findIndex((s) => s.id === saved.id);
    if (idx >= 0) {
      services[idx] = saved;
    } else {
      services.push(saved);
    }
    writeJson(files.services, services);
    return saved;
  }
  const row = { id: saved.id, name: saved.name, description: saved.description };
  const { error } = await supabase.from("services").upsert(row, { onConflict: "id" });
  if (error) {
    throw new Error(error.message);
  }
  await supabase.from("vehicle_prices").upsert(
    {
      service_id: saved.id,
      price_city: 0,
      price_suv: 0,
      price_pickup: 0
    },
    { onConflict: "service_id", ignoreDuplicates: true }
  );
  return saved;
}

async function deleteService(serviceId) {
  if (!supabase) {
    const services = readJson(files.services).filter((s) => s.id !== serviceId);
    writeJson(files.services, services);
    return;
  }
  const { error } = await supabase.from("services").delete().eq("id", serviceId);
  if (error) {
    throw new Error(error.message);
  }
}

async function saveVehiclePrices(cleaned) {
  if (!supabase) {
    writeJson(files.vehiclePricing, { prices: cleaned });
    return;
  }
  const rows = Object.entries(cleaned).map(([service_id, row]) => ({
    service_id,
    price_city: Math.max(0, Math.round(Number(row.city) || 0)),
    price_suv: Math.max(0, Math.round(Number(row.suv) || 0)),
    price_pickup: Math.max(0, Math.round(Number(row.pickup) || 0))
  }));
  const { error } = await supabase.from("vehicle_prices").upsert(rows, { onConflict: "service_id" });
  if (error) {
    throw new Error(error.message);
  }
}

async function getSlots() {
  if (!supabase) {
    return readJson(files.slots);
  }
  const { data, error } = await supabase.from("schedule_slots").select("slot_time").order("slot_time", { ascending: true });
  if (error) {
    throw new Error(error.message);
  }
  return (data || []).map((r) => r.slot_time);
}

async function addSlot(slot) {
  if (!supabase) {
    const slots = readJson(files.slots);
    if (slots.includes(slot)) {
      return { conflict: true };
    }
    const updated = [...slots, slot].sort();
    writeJson(files.slots, updated);
    return { slots: updated };
  }
  const { error } = await supabase.from("schedule_slots").insert({ slot_time: slot });
  if (error) {
    if (error.code === "23505") {
      return { conflict: true };
    }
    throw new Error(error.message);
  }
  return { slots: await getSlots() };
}

async function removeSlot(slot) {
  if (!supabase) {
    const slots = readJson(files.slots).filter((v) => v !== slot);
    writeJson(files.slots, slots);
    return slots;
  }
  const { error } = await supabase.from("schedule_slots").delete().eq("slot_time", slot);
  if (error) {
    throw new Error(error.message);
  }
  return getSlots();
}

async function getBookings() {
  if (!supabase) {
    return readJson(files.bookings);
  }
  const { data, error } = await supabase.from("bookings").select("*").order("booking_date", { ascending: true }).order("booking_time", { ascending: true });
  if (error) {
    throw new Error(error.message);
  }
  return (data || []).map(mapBookingRow);
}

async function createBooking(booking) {
  if (!supabase) {
    const bookings = readJson(files.bookings);
    bookings.push(booking);
    writeJson(files.bookings, bookings);
    return { ok: true, booking };
  }
  const row = {
    id: booking.id,
    profile_id: booking.profileId,
    service_id: booking.serviceId,
    booking_date: booking.date,
    booking_time: booking.time,
    created_at: booking.createdAt || new Date().toISOString()
  };
  const { data, error } = await supabase.from("bookings").insert(row).select("*").single();
  if (error) {
    if (error.code === "23505") {
      return { conflict: true };
    }
    throw new Error(error.message);
  }
  return { ok: true, booking: mapBookingRow(data) };
}

async function deleteBookingById(bookingId) {
  if (!supabase) {
    const bookings = readJson(files.bookings);
    const next = bookings.filter((b) => b.id !== bookingId);
    if (next.length === bookings.length) {
      return { ok: false, status: 404, message: "Reserva no encontrada." };
    }
    writeJson(files.bookings, next);
    return { ok: true };
  }
  const { data, error } = await supabase.from("bookings").delete().eq("id", bookingId).select("id");
  if (error) {
    throw new Error(error.message);
  }
  if (!data || data.length === 0) {
    return { ok: false, status: 404, message: "Reserva no encontrada." };
  }
  return { ok: true };
}

async function updateBooking(bookingId, payload, current) {
  if (!supabase) {
    const bookings = readJson(files.bookings);
    const idx = bookings.findIndex((b) => b.id === bookingId);
    if (idx === -1) {
      return { ok: false, status: 404, message: "Reserva no encontrada." };
    }
    const next = {
      ...bookings[idx],
      ...payload
    };
    const conflict = bookings.some((b, i) => i !== idx && b.date === next.date && b.time === next.time);
    if (conflict) {
      return { ok: false, status: 409, message: "Ese horario ya está reservado. Elige otra fecha u hora." };
    }
    const saved = {
      ...next,
      updatedAt: new Date().toISOString()
    };
    bookings[idx] = saved;
    writeJson(files.bookings, bookings);
    return { ok: true, booking: saved };
  }

  const nextDate = payload.date !== undefined ? String(payload.date).trim() : current.date;
  const nextTime = payload.time !== undefined ? String(payload.time).trim() : current.time;
  const nextProfile = payload.profileId !== undefined ? String(payload.profileId).trim() : current.profileId;
  const nextService = payload.serviceId !== undefined ? String(payload.serviceId).trim() : current.serviceId;

  const row = {
    profile_id: nextProfile,
    service_id: nextService,
    booking_date: nextDate,
    booking_time: nextTime,
    updated_at: new Date().toISOString()
  };

  const { data, error } = await supabase.from("bookings").update(row).eq("id", bookingId).select("*").single();
  if (error) {
    if (error.code === "23505") {
      return { ok: false, status: 409, message: "Ese horario ya está reservado. Elige otra fecha u hora." };
    }
    throw new Error(error.message);
  }
  if (!data) {
    return { ok: false, status: 404, message: "Reserva no encontrada." };
  }
  return { ok: true, booking: mapBookingRow(data) };
}

async function findBookingById(bookingId) {
  const bookings = await getBookings();
  return bookings.find((b) => b.id === bookingId) || null;
}

async function bookingExistsForSlot(date, time, excludeId) {
  const bookings = await getBookings();
  return bookings.some((b) => b.date === date && b.time === time && b.id !== excludeId);
}

/** Si las tablas están vacías, inserta servicios y franjas por defecto (misma lógica que /data). */
async function ensureSupabaseDefaultData() {
  if (!supabase) {
    return;
  }
  const services = await getServices();
  if (!services || services.length === 0) {
    for (const s of defaultServices) {
      await saveService({ id: s.id, name: s.name, description: s.description });
    }
  }
  const slots = await getSlots();
  if (!slots || slots.length === 0) {
    for (const t of defaultSlots) {
      await addSlot(t);
    }
  }
}

async function createBookingIfFree(booking) {
  if (!supabase) {
    const bookings = readJson(files.bookings);
    const exists = bookings.some((b) => b.date === booking.date && b.time === booking.time);
    if (exists) {
      return { conflict: true };
    }
    bookings.push(booking);
    writeJson(files.bookings, bookings);
    return { ok: true, booking };
  }
  return createBooking(booking);
}

const SITE_ASSETS_BUCKET = "site-assets";
const SITE_ASSET_MAX_BYTES = 8 * 1024 * 1024;

function normalizeSiteAssetObjectKey(key) {
  const s = String(key ?? "")
    .trim()
    .replace(/\\/g, "/");
  if (!s || s.length > 240) {
    return null;
  }
  if (s.includes("..") || s.startsWith("/")) {
    return null;
  }
  if (!/^[a-zA-Z0-9._/-]+$/.test(s)) {
    return null;
  }
  if (!/\.(png|jpe?g|webp|gif|svg)$/i.test(s)) {
    return null;
  }
  return s;
}

function contentTypeForSiteAssetKey(key) {
  const lower = String(key).toLowerCase();
  if (lower.endsWith(".png")) {
    return "image/png";
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (lower.endsWith(".webp")) {
    return "image/webp";
  }
  if (lower.endsWith(".gif")) {
    return "image/gif";
  }
  if (lower.endsWith(".svg")) {
    return "image/svg+xml";
  }
  return "application/octet-stream";
}

/**
 * Sube o reemplaza un objeto en el bucket público site-assets (requiere Supabase).
 */
async function uploadSiteAsset(objectKey, buffer, clientMime) {
  if (!supabase) {
    throw new Error("Supabase no está configurado.");
  }
  const key = normalizeSiteAssetObjectKey(objectKey);
  if (!key) {
    throw new Error(
      "Ruta inválida. Use solo letras, números, puntos, guiones y barras; sin .. y con extensión .png, .jpg, .webp, .gif o .svg."
    );
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error("Archivo vacío.");
  }
  if (buffer.length > SITE_ASSET_MAX_BYTES) {
    throw new Error("Archivo demasiado grande (máx. 8 MB).");
  }
  let contentType = contentTypeForSiteAssetKey(key);
  if (typeof clientMime === "string" && /^image\//i.test(clientMime)) {
    contentType = clientMime.split(";")[0].trim();
  }
  const { error } = await supabase.storage.from(SITE_ASSETS_BUCKET).upload(key, buffer, {
    contentType,
    upsert: true
  });
  if (error) {
    throw new Error(error.message || "Error de almacenamiento.");
  }
  return { key };
}

module.exports = {
  initDatabase,
  usingSupabase,
  mergeVehiclePricingWithServices,
  getProfiles,
  createProfile,
  removeProfileById,
  getServices,
  saveService,
  deleteService,
  saveVehiclePrices,
  getSlots,
  addSlot,
  removeSlot,
  getBookings,
  createBookingIfFree,
  deleteBookingById,
  updateBooking,
  findBookingById,
  bookingExistsForSlot,
  ensureSupabaseDefaultData,
  uploadSiteAsset
};
