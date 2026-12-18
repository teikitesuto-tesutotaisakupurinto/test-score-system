import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = process.cwd();
const OUT = path.join(ROOT, ".security-build", "public");
const SUPABASE_ORIGIN = "https://vwlxcregufhhfzjrnnrr.supabase.co";
const NODE_ORIGIN = "https://test-score-system-node.onrender.com";
const assets = [
  ["@supabase/supabase-js", "dist/umd/supabase.js", "supabase-js-2.120.0.js"],
  ["jspdf", "dist/jspdf.umd.min.js", "jspdf-4.2.1.js"],
  ["chart.js", "dist/chart.umd.js", "chart-4.4.7.js"],
  ["jsqr", "dist/jsQR.js", "jsqr-1.4.0.js"],
  ["jszip", "dist/jszip.min.js", "jszip-3.10.1.js"],
  ["exceljs", "dist/exceljs.min.js", "exceljs-4.4.0.js"],
  ["pdf-lib", "dist/pdf-lib.min.js", "pdf-lib-1.17.1.js"],
  ["@pdf-lib/fontkit", "dist/fontkit.umd.min.js", "fontkit-1.1.1.js"],
  ["mammoth", "mammoth.browser.min.js", "mammoth-1.13.1.js"],
  ["html2canvas", "dist/html2canvas.min.js", "html2canvas-1.4.1.js"],
  ["xlsx", "dist/xlsx.full.min.js", "xlsx-0.20.3.js"]
];
const failures = [];
const integrityMap = {};
const sha = (data, algorithm) => crypto.createHash(algorithm).update(data).digest("base64");
function walk(dir) {
  const files = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if ([".git", "node_modules", ".security-build"].includes(item.name)) continue;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) files.push(...walk(full));
    else if (item.isFile()) files.push(full);
  }
  return files;
}
function writeVendor(source, name) {
  if (!fs.existsSync(source)) throw new Error("Pinned vendor asset is missing: " + source);
  const destination = path.join(OUT, "vendor", name);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination);
  const key = "/vendor/" + name;
  integrityMap[key] = "sha384-" + sha(fs.readFileSync(destination), "sha384");
  return key;
}
function decodeEntities(value) {
  return value.replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#([0-9]+);/g, (_, n) => String.fromCodePoint(Number(n)));
}
function getExternalAsset(src) {
  const u = new URL(src.startsWith("//") ? "https:" + src : src);
  const p = u.pathname;
  const rules = [
    [/\/npm\/@supabase\/supabase-js@2\.120\.0(?:\/|$)/, "supabase-js-2.120.0.js"],
    [/\/npm\/jspdf@4\.2\.1\/dist\/jspdf\.umd\.min\.js$/, "jspdf-4.2.1.js"],
    [/\/npm\/chart\.js@4\.4\.7\/dist\/chart\.umd\.min\.js$/, "chart-4.4.7.js"],
    [/\/npm\/jsqr@1\.4\.0\/dist\/jsQR\.js$/, "jsqr-1.4.0.js"],
    [/\/npm\/jszip@3\.10\.1\/dist\/jszip\.min\.js$/, "jszip-3.10.1.js"],
    [/\/npm\/exceljs@4\.4\.0\/dist\/exceljs\.min\.js$/, "exceljs-4.4.0.js"],
    [/\/npm\/pdf-lib@1\.17\.1\/dist\/pdf-lib\.min\.js$/, "pdf-lib-1.17.1.js"],
    [/\/npm\/@pdf-lib\/fontkit@1\.1\.1\/dist\/fontkit\.umd\.min\.js$/, "fontkit-1.1.1.js"],
    [/\/npm\/mammoth@1\.8\.0\/mammoth\.browser\.min\.js$/, "mammoth-1.13.1.js"],
    [/\/npm\/html2canvas@1\.4\.1\/dist\/html2canvas\.min\.js$/, "html2canvas-1.4.1.js"],
    [/\/xlsx-0\.20\.3\/package\/dist\/xlsx\.full\.min\.js$/, "xlsx-0.20.3.js"]
  ];
  const rule = rules.find(([pattern]) => pattern.test(p));
  if (!rule) return null;
  if (u.hostname !== "cdn.jsdelivr.net" && u.hostname !== "cdnjs.cloudflare.com" && u.hostname !== "cdn.sheetjs.com") return null;
  return "/vendor/" + rule[1];
}
function resolveLocalScript(htmlFile, src) {
  const clean = src.split(/[?#]/, 1)[0];
  const resolved = clean.startsWith("/") ? path.resolve(OUT, "." + clean) : path.resolve(path.dirname(htmlFile), clean);
  if (!resolved.startsWith(OUT + path.sep)) throw new Error("Script path escapes output: " + src);
  return resolved;
}
function sriTag(tag, newSrc, integrity) {
  let next = tag.replace(/\s+integrity=(["'])[^"']*\1/i, "").replace(/\s+crossorigin=(["'])[^"']*\1/i, "");
  if (newSrc) next = next.replace(/\bsrc=(["'])[^"']+\1/i, 'src="' + newSrc + '"');
  return next.replace(/>$/, ' integrity="' + integrity + '" crossorigin="anonymous">');
}
function cspMeta(html, inlineHashes, handlerHashes, vendorScriptHash) {
  const scriptSources = ["'self'", ...inlineHashes.map(x => "'sha256-" + x + "'"), "'sha256-" + vendorScriptHash + "'"].join(" ");
  const attrSources = handlerHashes.length
    ? ["'unsafe-hashes'", ...handlerHashes.map(x => "'sha256-" + x + "'")].join(" ")
    : "'none'";
  const policy = [
    "default-src 'self'",
    "script-src " + scriptSources,
    "script-src-attr " + attrSources,
    "style-src 'self' https://fonts.googleapis.com",
    "style-src-attr 'none'",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: " + SUPABASE_ORIGIN,
    "connect-src 'self' " + SUPABASE_ORIGIN + " " + NODE_ORIGIN + " wss://vwlxcregufhhfzjrnnrr.supabase.co",
    "worker-src 'self' blob:",
    "media-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "upgrade-insecure-requests"
  ].join("; ");
  const tag = '<meta http-equiv="Content-Security-Policy" content="' + policy.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '">';
  if (!/<head\b[^>]*>/i.test(html)) throw new Error("HTML has no head element.");
  html = html.replace(/<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/i, "");
  const vendorTag = '<script>' + "window.__TEST_SCORE_VENDOR_INTEGRITY__=" + JSON.stringify(integrityMap) + ";" + '</script>';
  return html.replace(/<head\b[^>]*>/i, match => match + "\n" + tag + "\n" + vendorTag);
}

fs.rmSync(path.dirname(OUT), { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
// Self-host the Japanese PDF font so student browsers never need a cross-origin font request.
const japaneseFontResponse = await fetch("https://raw.githubusercontent.com/google/fonts/main/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf");
if (!japaneseFontResponse.ok) throw new Error("Could not download the pinned Japanese PDF font during the security build: HTTP " + japaneseFontResponse.status);
const japaneseFontBytes = Buffer.from(await japaneseFontResponse.arrayBuffer());
if (japaneseFontBytes.length < 1000000) throw new Error("Japanese PDF font asset is unexpectedly small.");
const japaneseFontPath = path.join(OUT, "vendor", "NotoSansJP.ttf");
fs.mkdirSync(path.dirname(japaneseFontPath), { recursive: true });
fs.writeFileSync(japaneseFontPath, japaneseFontBytes);
integrityMap["/vendor/NotoSansJP.ttf"] = "sha384-" + sha(japaneseFontBytes, "sha384");
// The original-answer viewer is teacher-only. Do not publish the student route or its loader.
const STUDENT_PRIVATE_FILES = new Set([
  "student/tests/answer.html",
  "js/student/answer.js"
]);
const sourceFiles = walk(ROOT).filter(file =>
  !STUDENT_PRIVATE_FILES.has(path.relative(ROOT, file).split(path.sep).join("/"))
);
for (const source of sourceFiles) {
  const rel = path.relative(ROOT, source);
  if (rel.startsWith("supabase" + path.sep) || rel.startsWith(".github" + path.sep) ||
      rel.startsWith("scripts" + path.sep) || ["package.json", "package-lock.json", "render.yaml", "server.js", ".gitignore"].includes(rel) ||
      rel.startsWith(".env")) continue;
  const dest = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(source, dest);
}
for (const [packageName, file, target] of assets) {
  writeVendor(path.join(ROOT, "node_modules", packageName, file), target);
}
const pdfjsDir = path.join(ROOT, "node_modules", "pdfjs-dist", "build");
for (const name of ["pdf.mjs", "pdf.worker.mjs"]) writeVendor(path.join(pdfjsDir, name), "pdfjs-6.5.438-" + name);

const parserPath = path.join(OUT, "js/lib/file-parser.js");
if (!fs.existsSync(parserPath)) throw new Error("Missing shared file parser.");
let parser = fs.readFileSync(parserPath, "utf8");
parser = parser
  .replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/jszip@3\.10\.1\/dist\/jszip\.min\.js/g, "/vendor/jszip-3.10.1.js")
  .replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/mammoth@1\.8\.0\/mammoth\.browser\.min\.js/g, "/vendor/mammoth-1.13.1.js")
  .replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/xlsx@0\.18\.5\/dist\/xlsx\.full\.min\.js/g, "/vendor/xlsx-0.20.3.js")
  .replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/html2canvas@1\.4\.1\/dist\/html2canvas\.min\.js/g, "/vendor/html2canvas-1.4.1.js");
fs.writeFileSync(parserPath, parser);
const pdfLoaderPath = path.join(OUT, "js/lib/pdf-loader.js");
if (!fs.existsSync(pdfLoaderPath)) throw new Error("Missing PDF loader.");
let pdfLoader = fs.readFileSync(pdfLoaderPath, "utf8")
  .replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/pdfjs-dist@4\.10\.38\/build\/pdf\.mjs/g, "/vendor/pdfjs-6.5.438-pdf.mjs")
  .replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/pdfjs-dist@4\.10\.38\/build\/pdf\.worker\.mjs/g, "/vendor/pdfjs-6.5.438-pdf.worker.mjs");
fs.writeFileSync(pdfLoaderPath, pdfLoader);

const vendorScript = "window.__TEST_SCORE_VENDOR_INTEGRITY__=" + JSON.stringify(integrityMap) + ";";
const vendorScriptHash = sha(vendorScript, "sha256");
const htmlFiles = sourceFiles.filter(file => file.endsWith(".html"));
for (const sourceHtml of htmlFiles) {
  const rel = path.relative(ROOT, sourceHtml);
  const destHtml = path.join(OUT, rel);
  let html = fs.readFileSync(destHtml, "utf8");
  const changes = [];
  for (const match of html.matchAll(/<script\b[^>]*\bsrc=(["'])([^"']+)\1[^>]*>/gi)) {
    const tag = match[0], src = match[2];
    let target, rewritten = src;
    if (/^https?:\/\//i.test(src) || /^\/\//.test(src)) {
      rewritten = getExternalAsset(src);
      if (!rewritten) { failures.push("Unapproved external script: " + rel + " -> " + src); continue; }
      target = path.join(OUT, rewritten.slice(1));
    } else target = resolveLocalScript(destHtml, src);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) { failures.push("Missing script asset: " + rel + " -> " + src); continue; }
    const digest = sha(fs.readFileSync(target), "sha384");
    changes.push({ start: match.index, end: match.index + tag.length, value: sriTag(tag, rewritten, digest) });
  }
  for (const change of changes.sort((a,b) => b.start - a.start)) html = html.slice(0, change.start) + change.value + html.slice(change.end);

  const handlers = [];
  for (const m of html.matchAll(/\s(on[a-z][a-z0-9_-]*)\s*=\s*(["'])([\s\S]*?)\2/gi)) handlers.push(sha(decodeEntities(m[3]), "sha256"));
  if (/\son[a-z][a-z0-9_-]*\s*=\s*[^\s"'][^\s>]*/i.test(html)) failures.push("Unquoted inline event handler must be converted: " + rel);
  if (/\bhref\s*=\s*["']\s*javascript:/i.test(html)) failures.push("javascript: URL must be removed: " + rel);
  if (/https?:\/\/(?:cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|cdn\.sheetjs\.com)/i.test(html)) failures.push("External CDN reference remains in HTML: " + rel);

  const inlineHashes = [];
  const inlineStyleHashes = [];
  const styleAttributeHashes = [];
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    if (m[1].trim()) inlineStyleHashes.push(sha(m[1], "sha256"));
  }
  for (const m of html.matchAll(/\sstyle\s*=\s*(["'])([\s\S]*?)\1/gi)) {
    styleAttributeHashes.push(sha(decodeEntities(m[2]), "sha256"));
  }
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\bsrc\s*=/i.test(m[1]) || !m[2].trim()) continue;
    if (m[2].includes("__TEST_SCORE_VENDOR_INTEGRITY__")) continue;
    inlineHashes.push(sha(m[2], "sha256"));
  }
  const csp = [
    "default-src 'self'",
    "script-src 'self' " + [...inlineHashes, vendorScriptHash].map(x => "'sha256-" + x + "'").join(" "),
    "script-src-attr " + (handlers.length ? ["'unsafe-hashes'", ...handlers.map(x => "'sha256-" + x + "'")].join(" ") : "'none'"),
    "style-src 'self' https://fonts.googleapis.com " + inlineStyleHashes.map(x => "'sha256-" + x + "'").join(" "),
    "style-src-attr " + (styleAttributeHashes.length ? ["'unsafe-hashes'", ...styleAttributeHashes.map(x => "'sha256-" + x + "'")].join(" ") : "'none'"),
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: " + SUPABASE_ORIGIN,
    "connect-src 'self' " + SUPABASE_ORIGIN + " " + NODE_ORIGIN + " wss://vwlxcregufhhfzjrnnrr.supabase.co",
    "worker-src 'self' blob:", "media-src 'self' blob:", "manifest-src 'self'",
    "frame-src 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
    "upgrade-insecure-requests"
  ].join("; ");
  const cspTag = '<meta http-equiv="Content-Security-Policy" content="' + csp.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '">';
  const integrityTag = '<script>' + vendorScript + '</script>';
  if (!/<head\b[^>]*>/i.test(html)) failures.push("Missing head element: " + rel);
  html = html.replace(/<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/i, "");
  html = html.replace(/<head\b[^>]*>/i, match => match + "\n" + cspTag + "\n" + integrityTag);
  fs.writeFileSync(destHtml, html);
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("Security build passed: " + htmlFiles.length + " HTML pages; " + assets.length + " pinned browser SDKs self-hosted; PDF.js self-hosted; SRI and per-page hash CSP generated.");
