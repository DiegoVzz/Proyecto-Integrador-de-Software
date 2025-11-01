// Actividad10/generar_pesos.js  (ESM)


import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PARENT = path.resolve(__dirname, "..");

// Entradas por defecto
const A7_OUT = path.join(PARENT, "Actividad7", "salida");
const TOKENS = path.join(PARENT, "tokens");
const OUT_DIR = path.join(__dirname, "salida");
const MAT_FILE = path.join(PARENT, "a5_matricula.txt");

// Anchos fijos (cumplen múltiplos de 80)
const W_TOKEN = 13; // diccionario: 13 + 3 + 4 = 20
const W_DF = 3;
const W_START = 4;
const W_DOC = 3; // posting: 3 + 7 = 10
const W_WT = 7; // peso con 3 decimales, p.ej. "34.200"

// ---------------- utilidades ----------------
function now() {
  return process.hrtime.bigint();
}
function fmtS(ns) {
  return (Number(ns) / 1e9).toFixed(3);
}

function padRight(s, n) {
  const str = String(s ?? "");
  return str.length >= n ? str.slice(0, n) : str + " ".repeat(n - str.length);
}
function padLeft(s, n) {
  const str = String(s ?? "");
  return str.length >= n ? str.slice(0, n) : " ".repeat(n - str.length) + str;
}

async function readMatricula() {
  try {
    const s = await fs.readFile(MAT_FILE, "utf8");
    const m = s.match(/\b\d{7,10}\b/) || s.match(/\b\d{5,}\b/);
    return m ? m[0] : "00000000";
  } catch {
    return "00000000";
  }
}

async function loadDictionary(dictPath) {
  const raw = await fs.readFile(dictPath, "utf8");
  const rows = [];
  for (const line of raw.split(/\r?\n/)) {
    const L = line.trim();
    if (!L) continue;
    const [token, numDocsStr, offsetStr] = L.split(";");
    rows.push({
      token,
      numDocs: Number(numDocsStr || "0"),
      offset: Number(offsetStr || "0"),
    });
  }
  return rows;
}

async function loadPosting(postPath) {
  const raw = await fs.readFile(postPath, "utf8");
  const rows = [];
  for (const line of raw.split(/\r?\n/)) {
    const L = line.trim();
    if (!L) continue;
    const [docId, freqStr] = L.split(";");
    rows.push({ docId, freq: Number(freqStr || "0") });
  }
  return rows;
}

// Suma tokens por documento a partir de NNN_tokens.txt (flexible: "tok freq" o lista cruda)
async function loadTotalsFromTokens(tokensDir) {
  const entries = await fs.readdir(tokensDir, { withFileTypes: true });
  const tokenFiles = entries
    .filter((e) => e.isFile() && /_tokens\.txt$/i.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const totals = new Map(); // "NNN.html" -> totalTokens

  for (const name of tokenFiles) {
    const abs = path.join(tokensDir, name);
    const raw = await fs.readFile(abs, "utf8");
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    // ¿viene como "token;freq" / "token freq"?
    let looksPairs = 0;
    for (let i = 0; i < Math.min(lines.length, 50); i++) {
      if (/^(\S+)\s*[;,\t ]\s*(\d+)\s*$/.test(lines[i])) looksPairs++;
    }

    let sum = 0;
    if (looksPairs > 0) {
      for (const l of lines) {
        const m = l.match(/^(\S+)\s*[;,\t ]\s*(\d+)\s*$/);
        if (!m) continue;
        sum += Number(m[2]);
      }
    } else {
      // lista cruda → cuenta
      sum = lines.join(" ").split(/\s+/).filter(Boolean).length;
    }

    const base = name.replace(/_tokens\.txt$/i, "");
    const docId = `${base}.html`;
    totals.set(docId, sum);
  }

  return totals;
}

// Mapea "005.html" -> 5 (para columna DocID de 3 chars)
function toDocNum(docId) {
  const m = docId.match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

// Formato fijo (sin separadores; solo CRLF al final de cada línea)
function formatDictionaryRowFixed(token, numDocs, start) {
  const c1 = padRight(token, W_TOKEN);
  const c2 = padLeft(numDocs.toString(), W_DF);
  const c3 = padLeft(start.toString(), W_START);
  return c1 + c2 + c3; // 20 bytes
}
function formatPostingRowFixed(docId, weight) {
  // weight: a 3 decimales, cabe en 7 (ej: "34.200", "100.000")
  const docNum = toDocNum(docId);
  const w = Math.max(0, Math.min(100, weight)); // [0,100]
  const wStr = w.toFixed(3);
  const c1 = padLeft(docNum.toString(), W_DOC);
  const c2 = padLeft(wStr, W_WT);
  return c1 + c2; // 10 bytes
}

// ---------------- main ----------------
(async function main() {
  try {
    await fs.mkdir(OUT_DIR, { recursive: true });

    const dictPath = path.join(A7_OUT, "dictionary.txt");
    const postPath = path.join(A7_OUT, "posting.txt");

    const tStart = now();

    const tLoadStart = now();
    const [dictRows, posting, totalsByDoc] = await Promise.all([
      loadDictionary(dictPath),
      loadPosting(postPath),
      loadTotalsFromTokens(TOKENS),
    ]);
    const tLoadEnd = now();

    // Calcular pesos (tf% por documento) y emitir posting fijo (10 bytes)
    const tBuildStart = now();
    const postingFixedLines = [];
    for (const row of dictRows) {
      const { numDocs, offset } = row;
      for (let i = 0; i < numDocs; i++) {
        const p = posting[offset + i];
        if (!p) continue;
        const totalTokens = totalsByDoc.get(p.docId) || 1;
        const weight = (p.freq * 100) / totalTokens; // tf "percentil"
        postingFixedLines.push(formatPostingRowFixed(p.docId, weight));
      }
    }

    // Emitir diccionario fijo (20 bytes)
    const dictFixedLines = dictRows.map((r) =>
      formatDictionaryRowFixed(r.token, r.numDocs, r.offset)
    );
    const tBuildEnd = now();

    const postingFixedPath = path.join(OUT_DIR, "posting_weighted_fixed.txt");
    const dictFixedPath = path.join(OUT_DIR, "dictionary_fixed.txt");

    await fs.writeFile(
      postingFixedPath,
      postingFixedLines.join("\r\n") + "\r\n",
      "utf8"
    );
    await fs.writeFile(
      dictFixedPath,
      dictFixedLines.join("\r\n") + "\r\n",
      "utf8"
    );

    const mat = await readMatricula();
    const tEnd = now();

    // Verificaciones de longitud fija (muestra)
    const anyPost = postingFixedLines[0] ?? "";
    const anyDict = dictFixedLines[0] ?? "";
    const okPost = anyPost.length === W_DOC + W_WT;
    const okDict = anyDict.length === W_TOKEN + W_DF + W_START;

    // Log
    const log = [];
    log.push(
      `${path.resolve(dictPath)}\t${dictRows.length} tokens en diccionario`
    );
    log.push(`${path.resolve(postPath)}\t${posting.length} filas en posting`);
    log.push(
      `${path.resolve(TOKENS)}\t${totalsByDoc.size} documentos con totales`
    );
    log.push("");
    log.push(
      `record_len_dictionary=${
        W_TOKEN + W_DF + W_START
      } bytes (13+3+4)  → divisor de 80: ${
        80 % (W_TOKEN + W_DF + W_START) === 0
      }`
    );
    log.push(
      `record_len_posting=${
        W_DOC + W_WT
      } bytes (3+7)           → divisor de 80: ${80 % (W_DOC + W_WT) === 0}`
    );
    log.push(`check_sample_lengths: dict=${okDict} posting=${okPost}`);
    log.push("");
    log.push(`tiempo_carga: ${fmtS(tLoadEnd - tLoadStart)} s`);
    log.push(`tiempo_pesado_y_formato: ${fmtS(tBuildEnd - tBuildStart)} s`);
    log.push(`tiempo_total: ${fmtS(tEnd - tStart)} s`);

    const logPath = path.join(OUT_DIR, `a10_${mat}.txt`);
    await fs.writeFile(logPath, log.join("\n") + "\n", "utf8");

    console.log("Generados:");
    console.log(path.resolve(postingFixedPath));
    console.log(path.resolve(dictFixedPath));
    console.log(path.resolve(logPath));
  } catch (err) {
    console.error("error:", err.message);
    process.exit(1);
  }
})();
