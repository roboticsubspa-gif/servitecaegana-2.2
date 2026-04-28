/**
 * Lee data/*.json y vuelca filas a Supabase (requiere SQL de supabase/migrations/001_initial_schema.sql).
 * Uso: configurar SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en .env, luego:
 *   npm run migrate:supabase
 */
const fs = require("fs");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");

require("dotenv").config({
  path: path.join(__dirname, "..", ".env"),
  override: true
});

function envValue(key) {
  const raw = process.env[key];
  if (raw === undefined || raw === null) {
    return "";
  }
  return String(raw).replace(/\r/g, "").trim();
}

function unwrapEnvQuotes(value) {
  const s = String(value ?? "").trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1);
  }
  return s;
}

function readJson(rel) {
  const full = path.join(__dirname, "..", "data", rel);
  if (!fs.existsSync(full)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(full, "utf8"));
}

async function main() {
  const url = envValue("SUPABASE_URL");
  const key = unwrapEnvQuotes(envValue("SUPABASE_SERVICE_ROLE_KEY"));
  if (!url || !key) {
    console.error("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en .env");
    process.exit(1);
  }

  const supabase = createClient(url, key, { auth: { persistSession: false } });

  const profiles = readJson("profiles.json") || [];
  const services = readJson("services.json") || [];
  const bookings = readJson("bookings.json") || [];
  const slots = readJson("slots.json") || [];
  const vehiclePricing = readJson("vehicle-pricing.json") || { prices: {} };
  const prices = vehiclePricing.prices || {};

  console.log(
    `Migrando: ${profiles.length} perfiles, ${services.length} servicios, ${bookings.length} reservas, ${slots.length} franjas…`
  );

  if (services.length) {
    const rows = services.map((s) => ({ id: s.id, name: s.name, description: s.description }));
    const { error } = await supabase.from("services").upsert(rows, { onConflict: "id" });
    if (error) {
      throw new Error(`services: ${error.message}`);
    }
  }

  if (profiles.length) {
    const rows = profiles.map((p) => ({
      id: p.id,
      name: p.name,
      rut: p.rut,
      email: p.email,
      phone: p.phone,
      plate: p.plate,
      vehicle_model: p.vehicleModel,
      vehicle_category: p.vehicleCategory
    }));
    const { error } = await supabase.from("profiles").upsert(rows, { onConflict: "id" });
    if (error) {
      throw new Error(`profiles: ${error.message}`);
    }
  }

  const priceRows = [];
  for (const s of services) {
    const row = prices[s.id] || { city: 0, suv: 0, pickup: 0 };
    priceRows.push({
      service_id: s.id,
      price_city: Math.max(0, Math.round(Number(row.city) || 0)),
      price_suv: Math.max(0, Math.round(Number(row.suv) || 0)),
      price_pickup: Math.max(0, Math.round(Number(row.pickup) || 0))
    });
  }
  if (priceRows.length) {
    const { error } = await supabase.from("vehicle_prices").upsert(priceRows, { onConflict: "service_id" });
    if (error) {
      throw new Error(`vehicle_prices: ${error.message}`);
    }
  }

  for (const slot of slots) {
    const t = String(slot || "").trim();
    if (!t) {
      continue;
    }
    const { error } = await supabase.from("schedule_slots").upsert({ slot_time: t }, { onConflict: "slot_time" });
    if (error && error.code !== "23505") {
      throw new Error(`schedule_slots ${t}: ${error.message}`);
    }
  }

  if (bookings.length) {
    const rows = bookings.map((b) => ({
      id: b.id,
      profile_id: b.profileId,
      service_id: b.serviceId,
      booking_date: b.date,
      booking_time: b.time,
      created_at: b.createdAt || new Date().toISOString(),
      updated_at: b.updatedAt || null
    }));
    const { error } = await supabase.from("bookings").upsert(rows, { onConflict: "id" });
    if (error) {
      throw new Error(`bookings: ${error.message}`);
    }
  }

  console.log("Migración terminada sin errores.");
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
