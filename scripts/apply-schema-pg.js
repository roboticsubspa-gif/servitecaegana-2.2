/**
 * Crea tablas en Supabase Postgres leyendo supabase/migrations/001_initial_schema.sql
 * usando DATABASE_URL (postgresql://postgres:...@db....supabase.co:5432/postgres).
 *
 *   npm run db:schema
 */
const dns = require("dns").promises;
const fs = require("fs");
const path = require("path");
const { parse } = require("pg-connection-string");
const { Client } = require("pg");

/* db.*.supabase.co suele ser solo AAAA; resolutores del sistema a veces devuelven ENOTFOUND en Node. */
const dnsList = process.env.DNS_SERVERS
  ? process.env.DNS_SERVERS.split(/[\s,]+/).filter(Boolean)
  : ["8.8.8.8", "1.1.1.1"];
require("dns").setServers(dnsList);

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

function stripComments(sql) {
  return sql
    .split("\n")
    .filter((line) => !/^\s*--/.test(line))
    .join("\n");
}

function splitStatements(sql) {
  const cleaned = stripComments(sql);
  return cleaned
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** db.PROJECT.supabase.co → PROJECT */
function projectRefFromDbHost(hostname) {
  const m = String(hostname || "").match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
  return m ? m[1] : "";
}

const POOLER_REGIONS_BASE = [
  "sa-east-1",
  "us-east-1",
  "us-east-2",
  "us-west-1",
  "us-west-2",
  "eu-west-1",
  "eu-west-2",
  "eu-central-1",
  "eu-north-1",
  "ap-southeast-1",
  "ap-southeast-2",
  "ap-northeast-1",
  "ap-south-1",
  "ca-central-1",
  "af-south-1",
  "me-south-1"
];

function poolerRegionsOrdered() {
  const fromEnv = envValue("SUPABASE_REGION").replace(/^aws-0-/i, "").trim();
  if (!fromEnv) {
    return [...POOLER_REGIONS_BASE];
  }
  const rest = POOLER_REGIONS_BASE.filter((r) => r !== fromEnv);
  return [fromEnv, ...rest];
}

async function buildClientFromDirectUrl(connectionString) {
  const cfg = parse(connectionString);
  const origHost = cfg.host;
  if (!origHost) {
    throw new Error("DATABASE_URL sin host.");
  }

  let resolved;
  try {
    resolved = (await dns.resolve6(origHost))[0];
  } catch {
    resolved = (await dns.resolve4(origHost))[0];
  }

  cfg.host = resolved.includes(":") ? `[${resolved}]` : resolved;
  cfg.ssl =
    typeof cfg.ssl === "object" && cfg.ssl !== null
      ? { ...cfg.ssl, rejectUnauthorized: false, servername: origHost }
      : { rejectUnauthorized: false, servername: origHost };

  return new Client(cfg);
}

/** Conexión IPv4 vía pooler modo sesión (DDL permitido); user postgres.PROJECT */
async function buildClientFromSessionPooler(connectionString) {
  const base = parse(connectionString);
  const ref = projectRefFromDbHost(base.host);
  if (!ref || !base.password) {
    throw new Error("No se pudo derivar pooler: host debe ser db.<ref>.supabase.co y con contraseña.");
  }
  const user = `postgres.${ref}`;
  const pass = encodeURIComponent(base.password);
  const explicit = envValue("SUPABASE_POOLER_URL");
  if (explicit) {
    return new Client({
      connectionString: explicit,
      ssl: { rejectUnauthorized: false }
    });
  }
  const lastErrors = [];
  for (const region of poolerRegionsOrdered()) {
    for (const prefix of ["aws-0", "aws-1"]) {
      const host = `${prefix}-${region}.pooler.supabase.com`;
      const cs = `postgresql://${user}:${pass}@${host}:5432/postgres`;
      const c = new Client({ connectionString: cs, ssl: { rejectUnauthorized: false } });
      try {
        await c.connect();
        console.log(`[db:schema] Conectado vía pooler sesión (${prefix}-${region}).`);
        return c;
      } catch (e) {
        lastErrors.push(`${host}: ${e.message}`);
        try {
          await c.end();
        } catch {
          /* ignore */
        }
      }
    }
  }
  throw new Error(`Pooler: ninguna región respondió.\n${lastErrors.join("\n")}`);
}

async function main() {
  const connectionString = envValue("DATABASE_URL");
  if (!connectionString || !connectionString.startsWith("postgresql://")) {
    console.error("Falta DATABASE_URL en .env (URI postgresql://postgres:...@db....supabase.co:5432/postgres).");
    process.exit(1);
  }

  const sqlPath = path.join(__dirname, "..", "supabase", "migrations", "001_initial_schema.sql");
  if (!fs.existsSync(sqlPath)) {
    console.error("No existe:", sqlPath);
    process.exit(1);
  }

  const raw = fs.readFileSync(sqlPath, "utf8");
  const statements = splitStatements(raw);
  if (statements.length === 0) {
    console.error("No hay sentencias SQL en el archivo.");
    process.exit(1);
  }

  let client;
  try {
    client = await buildClientFromDirectUrl(connectionString);
    await client.connect();
  } catch (e) {
    const code = e && e.code;
    if (client) {
      try {
        await client.end();
      } catch {
        /* ignore */
      }
    }
    if (code === "ENOTFOUND" || code === "ENETUNREACH" || code === "EHOSTUNREACH") {
      console.warn("[db:schema] Conexión directa falló (" + (e.message || code) + "), probando pooler (IPv4)…");
      client = await buildClientFromSessionPooler(connectionString);
    } else {
      throw e;
    }
  }
  try {
    for (let i = 0; i < statements.length; i++) {
      const q = statements[i];
      await client.query(q);
      console.log(`OK ${i + 1}/${statements.length}:`, q.split(/\s+/).slice(0, 4).join(" ") + "…");
    }
    console.log("Esquema aplicado correctamente.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
