import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const output = path.join(root, ".security-build", "public");
const yamlPath = path.join(root, "render.yaml");
const failures = [];
const hashes = { script: new Set(), attributes: new Set(), styles: new Set(), styleAttributes: new Set() };

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.isFile() && entry.name.endsWith(".html")) files.push(full);
  }
  return files;
}
function decode(value) {
  return value.replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}
const htmlFiles = walk(output);
if (!htmlFiles.length) throw new Error("Security build output contains no HTML pages.");
for (const file of htmlFiles) {
  const html = fs.readFileSync(file, "utf8");
  const tag = html.match(/<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i)?.[0];
  const content = tag?.match(/\bcontent="([^"]*)"/i)?.[1] ?? tag?.match(/\bcontent='([^']*)'/i)?.[1];
  if (!content) { failures.push("Missing page CSP: " + path.relative(output, file)); continue; }
  const policy = decode(content);
  const script = policy.match(/(?:^|;)\s*script-src\s+([^;]+)/i);
  const attrs = policy.match(/(?:^|;)\s*script-src-attr\s+([^;]+)/i);
  const style = policy.match(/(?:^|;)\s*style-src\s+([^;]+)/i);
  const styleAttrs = policy.match(/(?:^|;)\s*style-src-attr\s+([^;]+)/i);
  if (!script || !attrs || !style || !styleAttrs ||
      /'unsafe-inline'/.test(script?.[1] || "") || /'unsafe-inline'/.test(attrs?.[1] || "") ||
      /'unsafe-inline'/.test(style?.[1] || "") || /'unsafe-inline'/.test(styleAttrs?.[1] || "")) {
    failures.push("Page CSP is not strict: " + path.relative(output, file) + " script=" + JSON.stringify(script?.[1]) + " attrs=" + JSON.stringify(attrs?.[1]) + " policy=" + policy.slice(0,450)); continue;
  }
  for (const hash of script[1].match(/'sha256-[A-Za-z0-9+/=]+'/g) || []) hashes.script.add(hash);
  for (const hash of attrs[1].match(/'sha256-[A-Za-z0-9+/=]+'/g) || []) hashes.attributes.add(hash);
  for (const hash of style[1].match(/'sha256-[A-Za-z0-9+/=]+'/g) || []) hashes.styles.add(hash);
  for (const hash of styleAttrs[1].match(/'sha256-[A-Za-z0-9+/=]+'/g) || []) hashes.styleAttributes.add(hash);
}
if (failures.length) throw new Error(failures.join("\n"));
if (!hashes.script.size) throw new Error("No inline script hashes were found.");
const yaml = fs.readFileSync(yamlPath, "utf8");
const header = yaml.match(/- path:\s*\/\*\s*\n\s*name:\s*Content-Security-Policy\s*\n\s*value:\s*"([^"]*)"/);
if (!header) throw new Error("Could not find the global CSP header in render.yaml.");
let policy = header[1];
const scriptDirective = "script-src 'self' " + [...hashes.script].sort().join(" ");
const attrDirective = hashes.attributes.size
  ? "script-src-attr 'unsafe-hashes' " + [...hashes.attributes].sort().join(" ")
  : "script-src-attr 'none'";
const styleDirective = "style-src 'self' https://fonts.googleapis.com " + [...hashes.styles].sort().join(" ");
const styleAttrDirective = hashes.styleAttributes.size
  ? "style-src-attr 'unsafe-hashes' " + [...hashes.styleAttributes].sort().join(" ")
  : "style-src-attr 'none'";
policy = policy.replace(/script-src\s+[^;]+/, scriptDirective);
if (/script-src-attr\s+[^;]+/.test(policy)) policy = policy.replace(/script-src-attr\s+[^;]+/, attrDirective);
else policy = policy.replace(scriptDirective, scriptDirective + "; " + attrDirective);
if (/style-src\s+[^;]+/.test(policy)) policy = policy.replace(/style-src\s+[^;]+/, styleDirective);
else policy += "; " + styleDirective;
if (/style-src-attr\s+[^;]+/.test(policy)) policy = policy.replace(/style-src-attr\s+[^;]+/, styleAttrDirective);
else policy += "; " + styleAttrDirective;
if (/script-src[^;]*'unsafe-inline'|script-src-attr[^;]*'unsafe-inline'|style-src[^;]*'unsafe-inline'|style-src-attr[^;]*'unsafe-inline'/.test(policy)) {
  throw new Error("Unsafe inline script permission remains in the generated response CSP.");
}
const next = yaml.slice(0, header.index) + header[0].replace(header[1], policy) + yaml.slice(header.index + header[0].length);
fs.writeFileSync(yamlPath, next);
console.log("Generated strict response CSP for " + htmlFiles.length + " pages; script hashes=" + hashes.script.size +
  ", event-handler hashes=" + hashes.attributes.size + ", header bytes=" + Buffer.byteLength(policy));
