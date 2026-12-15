import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import JSZip from "jszip";

globalThis.window = { JSZip };
globalThis.JSZip = JSZip;
const parserSource = await readFile(new URL("../js/lib/file-parser.js", import.meta.url), "utf8");
vm.runInThisContext(parserSource, { filename: "js/lib/file-parser.js" });

const { parseZip, validateFileSignature } = globalThis.window.TEST_SCORE_FILES;

test("rejects file extension spoofing", async () => {
  const fakePdf = new File(["this is not a PDF"], "spoofed.pdf", { type: "application/pdf" });
  await assert.rejects(() => validateFileSignature(fakePdf), /拡張子とファイルの実際の形式が一致しません/);
});

test("accepts a real PNG signature", async () => {
  const pngHeader = new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  const file = new File([pngHeader], "valid.png", { type: "image/png" });
  assert.equal(await validateFileSignature(file), true);
});

test("rejects binary data disguised as CSV", async () => {
  const binary = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0xff]);
  const file = new File([binary], "spoofed.csv", { type: "text/csv" });
  await assert.rejects(() => validateFileSignature(file), /拡張子とファイルの実際の形式が一致しません/);
});

test("accepts UTF-8 Japanese CSV content", async () => {
  const file = new File(["生徒番号,点数\\nA01,90"], "scores.csv", { type: "text/csv" });
  assert.equal(await validateFileSignature(file), true);
});

async function archive(entries, options = {}) {
  const zip = new JSZip();
  for (const [name, data] of entries) zip.file(name, data);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 9 }, ...options });
}
function asFile(bytes) {
  const file = Buffer.from(bytes);
  Object.defineProperties(file, {
    name: { value: "security-test.zip" },
    size: { value: file.byteLength },
    lastModified: { value: Date.now() }
  });
  return file;
}

test("rejects parent-directory traversal before extracting entries", async () => {
  const bytes = await archive([["../outside.unknown", "x"]]);
  await assert.rejects(() => parseZip(asFile(bytes)), /危険なファイルパス/);
});

test("rejects absolute and drive-prefixed archive paths", async () => {
  for (const name of ["/rooted.unknown", "C:\\rooted.unknown"]) {
    const bytes = await archive([[name, "x"]]);
    await assert.rejects(() => parseZip(asFile(bytes)), /危険なファイルパス/);
  }
});

test("rejects suspicious compression ratios before extraction", async () => {
  const bytes = await archive([["bomb.unknown", "A".repeat(128 * 1024)]]);
  await assert.rejects(() => parseZip(asFile(bytes)), /圧縮率が異常/);
});

test("rejects archives with more than 500 files during preflight", async () => {
  const entries = Array.from({ length: 501 }, (_, index) => [`page-${index}.unknown`, "x"]);
  const bytes = await archive(entries, { compression: "STORE" });
  await assert.rejects(() => parseZip(asFile(bytes)), /ファイル数が500件を超えています/);
});

test("allows a normal low-compression archive through preflight", async () => {
  const bytes = await archive([["ordinary.unknown", randomBytes(16 * 1024)]]);
  await assert.rejects(() => parseZip(asFile(bytes)), /未対応形式/);
});
