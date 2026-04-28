/* Comprueba API local y verify() SMTP; lee credenciales solo del archivo .env (ignora variables del sistema). */
const fs = require("fs");
const path = require("path");
const http = require("http");
const nodemailer = require("nodemailer");

const envPath = path.join(__dirname, "..", ".env");

function parseEnvFile(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const eq = trimmed.indexOf("=");
    if (eq === -1) {
      continue;
    }
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function maskEmail(email) {
  if (!email) {
    return "(vacío)";
  }
  const [a, dom] = email.split("@");
  if (!dom) {
    return "***";
  }
  return `${a.slice(0, 3)}***@${dom}`;
}

let envFromFile = {};
try {
  envFromFile = parseEnvFile(fs.readFileSync(envPath, "utf8"));
} catch (e) {
  console.error("No se pudo leer:", envPath, e.message);
  process.exit(1);
}

const user = String(envFromFile.SMTP_USER || "")
  .trim()
  .toLowerCase();
const pass = String(envFromFile.SMTP_PASS || "").replace(/\s+/g, "");
const host = (envFromFile.SMTP_HOST || "smtp.gmail.com").trim();
const port = Number(envFromFile.SMTP_PORT || 587);
const secure = String(envFromFile.SMTP_SECURE || "").toLowerCase() === "true";

console.log("Archivo .env:", envPath);
console.log("SMTP_USER (desde archivo, enmascarado):", maskEmail(user));
console.log("Longitud SMTP_PASS (desde archivo):", pass.length);

console.log("\nComprobando http://127.0.0.1:3000/api/public-config …");
http
  .get("http://127.0.0.1:3000/api/public-config", (r) => {
    let d = "";
    r.on("data", (c) => {
      d += c;
    });
    r.on("end", () => {
      console.log("  HTTP", r.statusCode, d.slice(0, 120));
      runSmtp();
    });
  })
  .on("error", (e) => {
    console.log("  No responde (¿`npm start` en marcha?):", e.message);
    runSmtp();
  });

function runSmtp() {
  console.log("\nSMTP verify con valores del archivo (no del entorno del sistema)…");
  if (!user || !pass) {
    console.log("Omitido — falta SMTP_USER o SMTP_PASS en .env");
    process.exit(1);
    return;
  }
  const t = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    tls: { minVersion: "TLSv1.2" },
    requireTLS: port === 587
  });
  t.verify()
    .then(() => {
      console.log("SMTP verify: OK — Gmail aceptó usuario y contraseña de aplicación.");
      console.log(
        "\nSi el servidor ya estaba en marcha, reinícialo para que server.js cargue el mismo .env desde disco."
      );
      process.exit(0);
    })
    .catch((err) => {
      console.log("SMTP verify: FALLA —", err.message);
      process.exit(1);
    });
}
