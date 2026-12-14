// Shared by the server and the build scripts: Postgres (read-only use), Claude on Bedrock, paths.
const fs = require("fs");
const path = require("path");
const pg = require("pg");

const ROOT = __dirname;
const REAL = path.join(ROOT, "..", "real");
const DATA = path.join(ROOT, "data");
const DOCS = path.join(REAL, "docs");
// ASCEND Discover's output for this database, kept in the repo (discover_out/); DISCOVER_OUT overrides.
const DISCOVER_OUT = process.env.DISCOVER_OUT || path.join(ROOT, "..", "discover_out");

function readEnv(file, keys) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const i = line.indexOf("=");
    const k = i > 0 ? line.slice(0, i).trim() : "";
    if (k && (!keys || keys.includes(k))) out[k] = line.slice(i + 1).trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

// Dates stay as YYYY-MM-DD strings, never shifted into the local time zone.
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1700, (v) => Number(v));
pg.types.setTypeParser(20, (v) => Number(v));

const PGENV = readEnv(path.join(REAL, ".env"));
const pool = new pg.Pool({
  host: PGENV.PGHOST, port: Number(PGENV.PGPORT), database: PGENV.PGDATABASE,
  user: PGENV.PGUSER, password: PGENV.PGPASSWORD, max: 6,
});
const q = async (sql, params) => (await pool.query(sql, params)).rows;

// Read-only query for the agent: a READ ONLY transaction with a statement timeout and a row cap.
async function readOnly(sql, maxRows = 200) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN TRANSACTION READ ONLY");
    await c.query("SET LOCAL statement_timeout = 8000");
    const r = await c.query(sql);
    await c.query("ROLLBACK");
    return { columns: r.fields.map((f) => f.name), rows: r.rows.slice(0, maxRows), total: r.rows.length };
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

// Claude on Amazon Bedrock with Discovery's settings (AWS_PROFILE, AWS_REGION, BEDROCK_OPUS_MODEL).
// AWS_PROFILE, AWS_REGION and BEDROCK_OPUS_MODEL from the repo's .env (not committed); DISCOVERY_ENV points elsewhere.
const AENV = readEnv(process.env.DISCOVERY_ENV || path.join(ROOT, "..", ".env"),
  ["AWS_PROFILE", "AWS_REGION", "BEDROCK_OPUS_MODEL"]);
for (const [k, v] of Object.entries(AENV)) if (v && !process.env[k]) process.env[k] = v;
const MODEL = process.env.ASK_MODEL || process.env.BEDROCK_OPUS_MODEL;
// AWS credentials, resolved with retries and kept until five minutes before they expire. The sign-in
// portal is reached over a network that sometimes drops the first connection; without retries one
// dropped connection fails a question in front of an audience.
let _creds = null;
async function awsCredentials() {
  if (_creds && (!_creds.expiration || _creds.expiration.getTime() - Date.now() > 5 * 60e3)) return _creds;
  const { fromNodeProviderChain } = require("@aws-sdk/credential-providers");
  const provider = fromNodeProviderChain();
  let last;
  for (let i = 0; i < 6; i++) {
    try { _creds = await provider(); return _creds; } catch (e) { last = e; await new Promise((r) => setTimeout(r, 1500 * (i + 1))); }
  }
  throw last;
}
let _claude = null;
function claude() {
  if (_claude) return _claude;
  if (!MODEL || !process.env.AWS_REGION) return null;
  const { AnthropicBedrock } = require("@anthropic-ai/bedrock-sdk");
  _claude = new AnthropicBedrock({ awsRegion: process.env.AWS_REGION, providerChainResolver: async () => awsCredentials });
  awsCredentials().catch(() => {}); // warm the cache at start-up
  return _claude;
}

// One structured answer (structured outputs: the reply is JSON that fits `schema`).
async function structured({ system, user, schema, maxTokens = 8000 }) {
  const c = claude();
  if (!c) throw new Error("Claude is not configured (AWS_PROFILE, AWS_REGION, BEDROCK_OPUS_MODEL)");
  const stream = c.messages.stream({
    model: MODEL, max_tokens: maxTokens, system,
    output_config: { format: { type: "json_schema", schema } },
    messages: [{ role: "user", content: user }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "max_tokens") throw new Error("answer cut off at max_tokens");
  if (msg.stop_reason === "refusal") throw new Error("refused");
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return JSON.parse(text);
}

const readJson = (p, dflt = null) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : dflt);
const writeJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 1)); };

module.exports = { ROOT, REAL, DATA, DOCS, DISCOVER_OUT, pool, q, readOnly, claude, structured, MODEL, readJson, writeJson };
