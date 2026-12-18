import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const failures = [];
const checked = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if ([".git", "node_modules"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else checked.push(full);
  }
}

walk(root);

const jsFiles = checked.filter(file => /\.(?:js|mjs|cjs)$/.test(file));
for (const file of jsFiles) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) failures.push(`JavaScript syntax: ${path.relative(root, file)}\n${result.stderr || result.stdout}`);
}

for (const file of checked.filter(file => file.endsWith(".html"))) {
  const html = fs.readFileSync(file, "utf8");
  const pattern = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
  for (const match of html.matchAll(pattern)) {
    const src = match[1].trim();
    if (/^(?:https?:)?\/\//i.test(src) || /^(?:data:|blob:|#)/i.test(src)) continue;
    const clean = src.split(/[?#]/, 1)[0];
    const target = clean.startsWith("/")
      ? path.join(root, clean.slice(1))
      : path.resolve(path.dirname(file), clean);
    const generatedVendorScripts = new Set(["/vendor/supabase-js-2.120.0.js"]);
    if (!fs.existsSync(target) && !generatedVendorScripts.has(clean)) {
      failures.push(`Missing script: ${path.relative(root, file)} -> ${src}`);
    }
  }
}

const renderPath = path.join(root, "render.yaml");
if (fs.existsSync(renderPath)) {
  const render = fs.readFileSync(renderPath, "utf8");
  for (const match of render.matchAll(/^\s*destination:\s*["']?([^\s"'#]+)["']?\s*$/gm)) {
    const destination = match[1];
    if (/^https?:\/\//i.test(destination)) continue;
    const target = path.join(root, destination.replace(/^\//, ""));
    if (!fs.existsSync(target)) failures.push(`Missing Render route destination: ${destination}`);
  }
}


const renderConfig = fs.readFileSync(path.join(root, "render.yaml"), "utf8");
const canonicalRoutes = new Set([...renderConfig.matchAll(/^\s*source:\s*([^\s#]+)\s*$/gm)].map(match => match[1]));
const serverSource = fs.readFileSync(path.join(root, "server.js"), "utf8");
const aliasBlock = serverSource.match(/const ALIASES=\{([\s\S]*?)\};/)?.[1] || "";
const serverAliases = new Set([...aliasBlock.matchAll(/"([^"]+)"\s*:/g)].map(match => match[1]));
const publicBlock = serverSource.match(/const PUBLIC_PATHS=new Set\(\[([\s\S]*?)\]\)/)?.[1] || "";
const serverPublicPaths = new Set([...publicBlock.matchAll(/"([^"]+)"/g)].map(match => match[1]));
const blockedBlock = serverSource.match(/const ADMIN_DENY_PREFIXES=\[([\s\S]*?)\]/)?.[1] || "";
const serverBlockedPrefixes = [...blockedBlock.matchAll(/"([^"]+)"/g)].map(match => match[1]);
function serverHandlesPath(pathname) {
  if (serverAliases.has(pathname) || serverPublicPaths.has(pathname) ||
      serverBlockedPrefixes.some(prefix => pathname === prefix || pathname.startsWith(prefix + "/"))) return true;
  const relative = pathname.replace(/^\//, "");
  return fs.existsSync(path.join(root, relative)) ||
    fs.existsSync(path.join(root, relative + ".html")) ||
    fs.existsSync(path.join(root, relative, "index.html"));
}
for (const file of checked.filter(file => file.endsWith(".html"))) {
  const html = fs.readFileSync(file, "utf8");
  if (/href\s*=\s*["']#["']/i.test(html)) {
    failures.push("Dead placeholder link href=\"#\" remains: " + path.relative(root, file));
  }
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    const href = match[1].trim();
    if (!href.startsWith("/") || href.startsWith("//")) continue;
    const pathname = href.split(/[?#]/, 1)[0];
    if (/\.html$/i.test(pathname)) {
      failures.push("Internal navigation must use the canonical clean URL, not an .html path: " + path.relative(root, file) + " -> " + href);
      continue;
    }
    const directFile = path.join(root, pathname.replace(/^\//, ""));
    if (!canonicalRoutes.has(pathname) && !fs.existsSync(directFile) && !serverHandlesPath(pathname) && pathname !== "/") {
      failures.push("Internal link has no canonical Render route or file: " + path.relative(root, file) + " -> " + href);
    }
  }
}
for (const file of checked.filter(file => /\.(?:js|html)$/.test(file))) {
  const source = fs.readFileSync(file, "utf8");
  if (/\/teacher\/marking\/select/.test(source) || /marking-select\.js/.test(source)) {
    failures.push("Legacy marking compatibility URL or script remains: " + path.relative(root, file));
  }
}

// Supabase Clientはconfig.jsだけが生成し、全画面で同じインスタンスを共有する。
const configSource = fs.readFileSync(path.join(root, "js/config.js"), "utf8");
const authSource = fs.readFileSync(path.join(root, "js/auth.js"), "utf8");
const createClientCount = jsFiles.reduce((count, file) => {
  const source = fs.readFileSync(file, "utf8");
  return count + (source.match(/supabase\.createClient\s*\(/g) || []).length;
}, 0);
if (createClientCount !== 1 || !/window\.__APP_SUPABASE_CLIENT__\s*=\s*client/.test(configSource)) {
  failures.push("Supabase Client must be created exactly once in js/config.js.");
}
if (/supabase\.createClient\s*\(/.test(authSource) ||
    !/window\.__APP_SUPABASE_CLIENT__/.test(authSource)) {
  failures.push("auth.js must reuse the shared Supabase Client and must not create another one.");
}
for (const file of checked.filter(file => file.endsWith(".html"))) {
  const html = fs.readFileSync(file, "utf8");
  const authAt = html.indexOf("/js/auth.js");
  if (authAt < 0) continue;
  const configAt = html.indexOf("/js/config.js");
  const sdkAt = html.indexOf("supabase-js");
  if (configAt < 0 || configAt > authAt || sdkAt < 0 || sdkAt > configAt) {
    failures.push(`Supabase load order must be SDK -> config.js -> auth.js: ${path.relative(root, file)}`);
  }
}

const upload = fs.readFileSync(path.join(root, "js/teacher/answer-upload.js"), "utf8");
if (!/original_file_path:\s*originalPath/.test(upload) ||
    !/uploadOriginalSource\(file,\s*testId\)/.test(upload) ||
    !/DB\.storage\.from\(["']test-files["']\)\.upload\(path,\s*blob/s.test(upload)) {
  failures.push("Answer upload must store the original file and persist its Storage path.");
}

const publish = fs.readFileSync(path.join(root, "js/teacher/test-publish.js"), "utf8");
if (!/\.in\(\s*["']layout_box_id["']\s*,\s*boxChunk\s*\)/s.test(publish) ||
    !/\.from\(\s*["']canonical_answer_scores["']\s*\)/s.test(publish)) {
  failures.push("Publication readiness must count only registered answer boxes from the canonical score view.");
}
if (!/const latestByStudentSubject = new Map\(\)/.test(publish) ||
    !/latestByStudentSubject\.values\(\)/.test(publish) ||
    !/expected\.map\(item => item\.answer\.id\)/.test(publish) ||
    !/const excluded = new Set\(/.test(publish) ||
    !/!excluded\.has\(String\(box\.label/.test(publish)) {
  failures.push("Publication readiness must use the latest answer per student and the same answer-box exclusions as marking.");
}
const latestAnswerSelection = publish.indexOf("const latest = [...latestByStudentSubject.values()]");
const answerStatusFilter = publish.indexOf("const notFinal = latest.filter(answer => answer.status");
if (latestAnswerSelection < 0 || answerStatusFilter < latestAnswerSelection) {
  failures.push("Publication readiness must select the latest linked answer before filtering by answer status.");
}

const security = fs.readFileSync(path.join(root, "supabase/security-hardening.sql"), "utf8");
if (!/and\s+public\.student_has_published_answer\(id\)/i.test(security)) {
  failures.push("Student test RLS must require the student's own published answer.");
}


const storagePolicy = security.slice(security.indexOf("create policy student_own_published_answer_storage"));
if (!/answer_regions\s+r[\s\S]*?r\.image_path\s*=\s*storage\.objects\.name/i.test(storagePolicy)) {
  failures.push("Student Storage policy must permit only the student's own published answer-region crop images.");
}

const marking = fs.readFileSync(path.join(root, "js/teacher/marking.js"), "utf8");
const answerCardSource = marking.slice(
  marking.indexOf("async function createAnswerCard"),
  marking.indexOf("/* =========================================================", marking.indexOf("async function createAnswerCard") + 1)
);
if (/student\?\.name|student\?\.student_no|studentsById\.get\(answer\.student_id\)/.test(answerCardSource) ||
    !/answerNumberLabel\.textContent\s*=\s*`答案/.test(answerCardSource)) {
  failures.push("Anonymous marking cards must display only an answer number, not student identity.");
}
const answerProcessing = fs.readFileSync(path.join(root, "js/teacher/answer-processing.js"), "utf8");
if (!/answer\.status ===\s*"marked"[\s\S]*?answer\.status ===\s*"published"/.test(answerProcessing)) {
  failures.push("Teacher answer processing must keep the answer-view action available after publication.");
}
if (!/const pageSize = 1000/.test(answerProcessing) ||
    !/\.range\(from, from \+ pageSize - 1\)/.test(answerProcessing) ||
    !/\.order\("id", \{ ascending: false \}\)/.test(answerProcessing)) {
  failures.push("Teacher answer processing must paginate all records with a stable order instead of silently stopping at the Supabase row limit.");
}


const reportPermissionMigrationPath = path.join(root, "supabase/migrations/20261206_report_download_permission.sql");
if (!fs.existsSync(reportPermissionMigrationPath)) {
  failures.push("Report download permission RPC migration is missing.");
} else {
  const reportRpc = fs.readFileSync(reportPermissionMigrationPath, "utf8");
  if (!reportRpc.includes("CREATE OR REPLACE FUNCTION public.set_test_report_download_permission") ||
      !reportRpc.includes("p_test_id uuid") ||
      !reportRpc.includes("p_enabled boolean") ||
      !reportRpc.includes("COALESCE(public.my_role()::text, '') <> 'teacher'") ||
      !reportRpc.includes("student_report_download_enabled = p_enabled")) {
    failures.push("Report download permission RPC must allow the unified teacher role and persist the selected test setting.");
  }
}
const allInOneSqlForRpc = fs.readFileSync(path.join(root, "supabase/ALL_IN_ONE_SAFE_SETUP.sql"), "utf8");
if (!allInOneSqlForRpc.includes("CREATE OR REPLACE FUNCTION public.set_test_report_download_permission")) {
  failures.push("All-in-one SQL setup must include the report download permission RPC.");
}
const hardeningSql = fs.readFileSync(path.join(root, "supabase/security-hardening.sql"), "utf8");
const hardeningPublication = hardeningSql.slice(hardeningSql.toLowerCase().indexOf("create or replace function public.set_test_publication"));
if (!hardeningPublication.includes("DISTINCT ON (a.student_id)") ||
    !hardeningPublication.includes("canonical_answer_scores") ||
    !hardeningPublication.includes("ORDER BY a.student_id, a.created_at DESC, a.id DESC")) {
  failures.push("Security hardening must preserve the latest-answer publication implementation.");
}
if (hardeningSql.includes("Storage policies are intentionally not modified")) {
  failures.push("Security hardening must not claim storage policies are untouched when it recreates them.");
}
for (const [name, source] of [
  ["marking", marking],
  ["teacher summary", fs.readFileSync(path.join(root, "js/teacher/results-summary.js"), "utf8")],
  ["publication", publish]
]) {
  if (!source.includes('.order("id", { ascending: false })') ||
      !source.includes(".range(from, from + pageSize - 1)")) {
    failures.push(name + " must page through records with stable ordering.");
  }
}
const qrPaginationSource = fs.readFileSync(path.join(root, "js/teacher/qr.js"), "utf8");
if (!qrPaginationSource.includes("fetchQrRows") || !qrPaginationSource.includes(".range(from,from+pageSize-1)")) {
  failures.push("QR student and class lists must be paginated.");
}
const studentListSource = fs.readFileSync(path.join(root, "js/teacher/students.js"), "utf8");
if (!studentListSource.includes(".range(from, from + pageSize - 1)") ||
    !studentListSource.includes('.order("id", { ascending: true })')) {
  failures.push("Teacher student list must paginate with stable ordering.");
}

const teacherSummary = fs.readFileSync(path.join(root, "js/teacher/results-summary.js"), "utf8");
const studentResult = fs.readFileSync(path.join(root, "js/student/result.js"), "utf8");
const atomicMigrationPath = path.join(root, "supabase/migrations/20261128_atomic_marking_and_canonical_scores.sql");
if (!marking.includes('DB.rpc("save_answer_marking"')) {
  failures.push("Marking UI must save score, marks, and answer status through the atomic database RPC.");
}
if (!teacherSummary.includes('"canonical_answer_scores"') ||
    !studentResult.includes('"canonical_answer_scores"') ||
    !publish.includes('"canonical_answer_scores"')) {
  failures.push("Teacher summary, publication readiness, and student result screens must read from the same canonical score view.");
}
if (!/const excluded =\s*new Set\(/.test(teacherSummary) ||
    !/!excluded\.has\(label\)/.test(teacherSummary)) {
  failures.push("Teacher summary must exclude reserved labels even when box_role is explicitly answer.");
}
if (!studentResult.includes("const reservedAnswerLabels = new Set(") ||
    !studentResult.includes("reservedAnswerLabels.has(label)")) {
  failures.push("Student result must exclude reserved labels from answer boxes while retaining subtotal and total roles.");
}

if (!fs.existsSync(atomicMigrationPath)) {
  failures.push("Atomic marking and canonical score migration is missing.");
} else {
  const migration = fs.readFileSync(atomicMigrationPath, "utf8");
  if (!/CREATE OR REPLACE FUNCTION public\.save_answer_marking/i.test(migration) ||
      !/CREATE OR REPLACE VIEW public\.canonical_answer_scores/i.test(migration) ||
      !/get_student_test_standard_scores[\s\S]*?canonical_answer_scores/i.test(migration) ||
      !/set_test_publication[\s\S]*?canonical_answer_scores/i.test(migration)) {
    failures.push("Database migration must define atomic marking and use canonical scores for student standard scores.");
  }
}

// QR発行: 選択IDの文字列統一、番号未登録の事前検出、15枚/人の生成数を検証する。
const qrSource = fs.readFileSync(path.join(root, "js/teacher/qr.js"), "utf8");
if (!/selectedStudentIds\.has\(String\(s\.id\)\)/.test(qrSource) ||
    !/selectedStudentIds\.add\(String\(s\.id\)\)/.test(qrSource) ||
    !/selectedStudentIds\.delete\(String\(s\.id\)\)/.test(qrSource)) {
  failures.push("QR selection IDs must be normalized to strings in every selection path.");
}
if (!/missingStudentNo/.test(qrSource) ||
    !/expectedQrCount\s*=\s*rows\.length\s*\*\s*15/.test(qrSource) ||
    !/generatedQrCount\s*!==\s*expectedQrCount/.test(qrSource) ||
    !/stickerCount\s*!==\s*expectedQrCount/.test(qrSource)) {
  failures.push("QR generation must reject missing student numbers and verify exactly 15 QR stickers per selected student.");
}

// Student report download setting must exist in both migration paths.
const reportSettingMigration = fs.readFileSync(
  path.join(root, "supabase/migrations/20261128_atomic_marking_and_canonical_scores.sql"),
  "utf8"
);
const reportSettingSetup = fs.readFileSync(
  path.join(root, "supabase/ALL_IN_ONE_SAFE_SETUP.sql"),
  "utf8"
);
for (const [name, sql] of [
  ["migration", reportSettingMigration],
  ["all-in-one setup", reportSettingSetup]
]) {
  if (!/ADD COLUMN IF NOT EXISTS student_report_download_enabled boolean NOT NULL DEFAULT true/i.test(sql)) {
    failures.push(`Student report download setting is missing from the ${name} SQL.`);
  }
}


const latestPublicationMigrationPath = path.join(root, "supabase/migrations/20261205_align_latest_answer_publication.sql");
if (!fs.existsSync(latestPublicationMigrationPath)) {
  failures.push("Latest-answer publication migration is missing.");
} else {
  const latestPublicationMigration = fs.readFileSync(latestPublicationMigrationPath, "utf8");
  const publicationFunction = latestPublicationMigration.slice(
    latestPublicationMigration.indexOf("CREATE OR REPLACE FUNCTION public.set_test_publication(")
  );
  if (!/DISTINCT ON \(a\.student_id\)/.test(publicationFunction) ||
      !/ORDER BY a\.student_id, a\.created_at DESC, a\.id DESC/.test(publicationFunction) ||
      !/canonical_answer_scores/.test(publicationFunction) ||
      !/UPDATE public\.answer_sheets AS target[\s\S]*?FROM latest_answers AS latest/.test(publicationFunction)) {
    failures.push("Database publication must validate scores and publish only each student's latest answer.");
  }
}



const browserSdkVersion = "@supabase/supabase-js@2.120.0";
for (const file of checked.filter(file => file.endsWith(".html"))) {
  const html = fs.readFileSync(file, "utf8");
  for (const match of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']*supabase-js[^"']*)["'][^>]*>/gi)) {
    if (!match[1].includes(browserSdkVersion) && match[1] !== "/vendor/supabase-js-2.120.0.js") {
      failures.push(`Supabase browser SDK must be pinned to ${browserSdkVersion}: ${path.relative(root, file)} -> ${match[1]}`);
    }
  }
}
const edgeRoot = path.join(root, "supabase", "functions");
if (fs.existsSync(edgeRoot)) {
  for (const file of checked.filter(file => file.startsWith(edgeRoot) && file.endsWith(".ts"))) {
    const source = fs.readFileSync(file, "utf8");
    for (const match of source.matchAll(/(?:https:\/\/[^"']+|jsr:|npm:)[^"']*supabase-js@([^"'\s]+)/g)) {
      if (!/^2\.120\.0$/.test(match[1]) && !/^2\.49\.1$/.test(match[1])) {
        failures.push(`Supabase Edge SDK import must use an approved exact version: ${path.relative(root, file)} -> ${match[0]}`);
      }
    }
  }
  for (const entry of fs.readdirSync(edgeRoot, { withFileTypes: true }).filter(x => x.isDirectory())) {
    const config = path.join(edgeRoot, entry.name, "deno.json");
    if (fs.existsSync(path.join(edgeRoot, entry.name, "index.ts")) && !fs.existsSync(config)) {
      failures.push(`Edge Function must enable Deno dependency locking with deno.json: supabase/functions/${entry.name}`);
    } else if (fs.existsSync(config)) {
      const parsed = JSON.parse(fs.readFileSync(config, "utf8"));
      if (parsed.lock !== true) failures.push(`Deno lockfile generation must be enabled: ${path.relative(root, config)}`);
    }
  }
}
if (failures.length) {
  console.error(failures.join("\n\n"));
  console.error(`\nValidation failed: ${failures.length} issue(s).`);
  process.exit(1);
}
console.log(`Validation passed: ${jsFiles.length} JavaScript files parsed; local script references and Render destinations checked; workflow invariants verified.`);
