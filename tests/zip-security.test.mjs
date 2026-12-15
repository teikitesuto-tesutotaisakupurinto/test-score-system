import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import JSZip from "jszip";

globalThis.window = { JSZip };
const parserSource = await readFile(new URL("../js/lib/file-parser.js", import.meta.url), "utf8");
vm.runInThisContext(parserSource, { filename: "js/lib/file-parser.js" });
const { parseZip } = globalThis.window.TEST_SCORE_FILES;

async function archive(entries, options = {}) {
  const zip = new JSZip();
  for (const [name, data] of entries) zip.file(name, data);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 9 }, ...options });
}
function asFile(bytes) {
  return new File([bytes], "security-test.zip", { type: "application/zip" });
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
