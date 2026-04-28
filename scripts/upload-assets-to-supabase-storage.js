/**
 * Sube la carpeta local assets/ al bucket Supabase "site-assets" (crear bucket con SQL 002 primero).
 * Imprime SUPABASE_PUBLIC_ASSETS_URL para .env / Render.
 *
 *   npm run upload:assets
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

function contentType(filePath) {
  const lower = filePath.toLowerCase();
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
  return "application/octet-stream";
}

function walkFiles(dir, baseDir, out) {
  if (!fs.existsSync(dir)) {
    return;
  }
  for (const name of fs.readdirSync(dir)) {
    const fp = path.join(dir, name);
    const st = fs.statSync(fp);
    if (st.isDirectory()) {
      walkFiles(fp, baseDir, out);
    } else {
      const key = path.relative(baseDir, fp).replace(/\\/g, "/");
      out.push({ fp, key });
    }
  }
}

async function main() {
  const url = envValue("SUPABASE_URL", "");
  const key = unwrapEnvQuotes(envValue("SUPABASE_SERVICE_ROLE_KEY", ""));
  if (!url || !key) {
    console.error("Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en .env");
    process.exit(1);
  }

  const assetsDir = path.join(__dirname, "..", "assets");
  if (!fs.existsSync(assetsDir)) {
    console.error("No existe la carpeta assets/ junto al proyecto.");
    process.exit(1);
  }

  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const bucket = "site-assets";

  const files = [];
  walkFiles(assetsDir, assetsDir, files);
  if (files.length === 0) {
    console.error("La carpeta assets/ está vacía.");
    process.exit(1);
  }

  console.log(`Subiendo ${files.length} archivo(s) al bucket "${bucket}"…`);

  for (const { fp, key } of files) {
    const body = fs.readFileSync(fp);
    const { error } = await supabase.storage.from(bucket).upload(key, body, {
      contentType: contentType(fp),
      upsert: true
    });
    if (error) {
      console.error(`Error subiendo ${key}:`, error.message);
      process.exit(1);
    }
    console.log("  OK", key);
  }

  const base = `${url.replace(/\/+$/, "")}/storage/v1/object/public/${bucket}`;
  console.log("\n--- Copia esto en Render → Environment (y en .env local si quieres) ---\n");
  console.log(`SUPABASE_PUBLIC_ASSETS_URL=${base}`);
  console.log("\nLuego redeploy en Render. Las imágenes ya no dependen de GitHub ni del disco del contenedor.");
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
