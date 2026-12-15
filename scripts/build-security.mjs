import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = process.cwd();
const output = path.join(root, ".security-build", "public");
const supabaseOrigin = "https://vwlxcregufhhfzjrnnrr.supabase.co";
const allowedScriptHosts = new Set(["cdn.jsdelivr.net", "cdnjs.cloudflare.com"]);
const failures = [];
const vendor = new Map();

function walk(dir) {
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if ([".git", "node_modules", ".security-build"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...walk(full));
    else if (entry.isFile()) result.push(full);
  }
  return result;
}
function sha(data, algorithm) {
  return crypto.createHash(algorithm).update(data).digest("base64");
}
function pinned(url) {
  const value = new URL(url);
  if (!allowedScriptHosts.has(value.hostname)) return false;
  if (value.hostname === "cdn.jsdelivr.net") return /@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\/|$)/.test(value.pathname);
  return /\/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\//.test(value.pathname);
}
function safeName(url, digest) {
  const base = path.posix.basename(new URL(url).pathname).replace(/[^a-zA-Z0-9._-]/g, "-") || "library.js";
  return digest.slice(0, 12) + "-" + base;
}
function injectCsp(html, inlineHashes) {
  const directives = [
    "default-src 'self'",
    "script-src 'self' " + inlineHashes.map(x => "'sha256-" + x + "'").join(" "),
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: " + supabaseOrigin,
    "connect-src 'self' " + supabaseOrigin + " wss://vwlxcregufhhfzjrnnrr.supabase.co",
    "worker-src 'self' blob:",
    "media-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "upgrade-insecure-requests"
  ].join("; ");
  const tag = '<meta http-equiv="Content-Security-Policy" content="' + directives.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '">';
  if (/<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/i.test(html)) {
    return html.replace(/<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/i, tag);
  }
  return html.replace(/<head\b[^>]*>/i, match => match + "\n" + tag);
}
function addSri(tag, src, integrity) {
  let cleaned = tag.replace(/\s+integrity=(["'])[^"']*\1/i, "").replace(/\s+crossorigin=(["'])[^"']*\1/i, "");
  const close = cleaned.lastIndexOf(">");
  return cleaned.slice(0, close) + ' integrity="sha384-' + integrity + '" crossorigin="anonymous"' + cleaned.slice(close);
}
function outputPathFor(htmlFile, src) {
  const clean = src.split(/[?#]/, 1)[0];
  const target = clean.startsWith("/")
    ? path.resolve(output, "." + clean)
    : path.resolve(path.dirname(htmlFile), clean);
  if (!target.startsWith(output + path.sep)) throw new Error("Script path escapes publish directory: " + src);
  return target;
}

const sourceFiles = walk(root);
fs.rmSync(path.dirname(output), { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
for (const file of sourceFiles) {
  const rel = path.relative(root, file);
  if (rel.startsWith("supabase" + path.sep) || rel.startsWith(".github" + path.sep) ||
      rel.startsWith("scripts" + path.sep) || [".env", ".env.local", ".env.production", ".npmrc", "render.yaml", "package.json", "package-lock.json", "server.js"].includes(rel)) continue;
  const dest = path.join(output, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(file, dest);
}

const htmlFiles = sourceFiles.filter(file => file.endsWith(".html"));
for (const sourceHtml of htmlFiles) {
  const rel = path.relative(root, sourceHtml);
  const destHtml = path.join(output, rel);
  let html = fs.readFileSync(sourceHtml, "utf8");
  const replacements = [];
  for (const match of html.matchAll(/<script\b[^>]*\bsrc=(["'])([^"']+)\1[^>]*>/gi)) {
    const tag = match[0], src = match[2];
    if (/^https?:\/\//i.test(src) || /^\/\//.test(src)) {
      const absolute = src.startsWith("//") ? "https:" + src : src;
      if (!pinned(absolute)) {
        failures.push("Unpinned or unapproved external script: " + rel + " -> " + absolute);
        continue;
      }
      let asset = vendor.get(absolute);
      if (!asset) {
        const response = await fetch(absolute, { signal: AbortSignal.timeout(45000), redirect: "error" });
        if (!response.ok) throw new Error("Unable to download pinned browser SDK: " + absolute + " (" + response.status + ")");
        const bytes = Buffer.from(await response.arrayBuffer());
        if (!bytes.length || bytes.length > 30 * 1024 * 1024) throw new Error("Unexpected script size: " + absolute);
        const digest = sha(bytes, "sha384");
        const filename = safeName(absolute, sha(absolute, "sha256"));
        const vendorPath = path.join(output, "vendor", filename);
        fs.mkdirSync(path.dirname(vendorPath), { recursive: true });
        fs.writeFileSync(vendorPath, bytes);
        asset = { src: "/vendor/" + filename, integrity: digest };
        vendor.set(absolute, asset);
      }
      replacements.push({ start: match.index, end: match.index + tag.length, value: addSri(tag.replace(src, asset.src), asset.src, asset.integrity) });
    } else {
      const target = outputPathFor(destHtml, src);
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        failures.push("Missing local script: " + rel + " -> " + src);
        continue;
      }
      const integrity = sha(fs.readFileSync(target), "sha384");
      replacements.push({ start: match.index, end: match.index + tag.length, value: addSri(tag, src, integrity) });
    }
  }
  for (const item of replacements.sort((a,b) => b.start - a.start)) {
    html = html.slice(0, item.start) + item.value + html.slice(item.end);
  }

  if (/\son[a-z][a-z0-9_-]*\s*=/i.test(html)) {
    failures.push("Inline event handler is not allowed by the strict CSP: " + rel);
  }
  const inlineHashes = [];
  for (const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\bsrc\s*=/i.test(script[1])) continue;
    if (!script[2].trim()) continue;
    inlineHashes.push(sha(script[2], "sha256"));
  }
  html = injectCsp(html, inlineHashes);
  fs.writeFileSync(destHtml, html);
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("Security build passed: " + htmlFiles.length + " HTML pages; " + vendor.size + " pinned browser libraries self-hosted; SRI applied; page-specific CSP generated.");
