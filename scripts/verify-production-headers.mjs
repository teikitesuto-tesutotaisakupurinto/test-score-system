const origin = "https://test-score-system.onrender.com";
const required = ["strict-transport-security","x-content-type-options","x-frame-options","referrer-policy","permissions-policy","content-security-policy"];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let last = "not checked";
for (let attempt = 0; attempt < 72; attempt++) {
  try {
    const response = await fetch(origin + "/?security-check=" + Date.now(), { redirect: "follow", cache: "no-store" });
    const missing = required.filter(name => !response.headers.get(name));
    const csp = response.headers.get("content-security-policy") || "";
    const script = csp.match(/(?:^|;\s*)script-src\s+([^;]+)/i)?.[1] || "";
    const attrs = csp.match(/(?:^|;\s*)script-src-attr\s+([^;]+)/i)?.[1] || "";
    const style = csp.match(/(?:^|;\s*)style-src\s+([^;]+)/i)?.[1] || "";
    const styleAttrs = csp.match(/(?:^|;\s*)style-src-attr\s+([^;]+)/i)?.[1] || "";
    const unsafe = /'unsafe-inline'/.test(script) || /'unsafe-inline'/.test(attrs) || /'unsafe-inline'/.test(style) || /'unsafe-inline'/.test(styleAttrs);
    const attrValid = /'unsafe-hashes'/.test(attrs) || /script-src-attr\s+'none'/.test(csp);
    const styleAttrValid = /'unsafe-hashes'/.test(styleAttrs) || /style-src-attr\s+'none'/.test(csp);
    if (response.ok && !missing.length && !unsafe && /'sha256-/.test(script) && attrValid && /'sha256-/.test(style) && styleAttrValid) {
      const html = await response.text();
      if (!/http-equiv=["']Content-Security-Policy["']/.test(html)) throw new Error("HTML meta CSP is missing.");
      if (!/script-src[^;]*'sha256-/.test(html) || /script-src[^;]*'unsafe-inline'/.test(html) || /style-src[^;]*'unsafe-inline'/.test(html) || /style-src-attr[^;]*'unsafe-inline'/.test(html)) throw new Error("HTML page CSP is not strict.");
      console.log("Production security headers verified. Status=" + response.status + ", CSP bytes=" + Buffer.byteLength(csp));
      process.exit(0);
    }
    last = "status=" + response.status + ", missing=" + missing.join(",") + ", unsafeScript=" + unsafe + ", CSP=" + csp.slice(0,300);
  } catch (error) { last = String(error); }
  await sleep(10000);
}
throw new Error("Production security headers did not converge to the strict CSP within 12 minutes. Last check: " + last);
