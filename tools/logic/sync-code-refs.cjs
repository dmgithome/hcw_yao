#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * sync-code-refs.cjs
 *
 * 作用：把 logic/manifest.json 里的 “code_index” 模块同步为当前仓库所有业务文件列表，
 * 用于配合 LOGIC_FULL_COVERAGE=1 做不可绕过的全量覆盖门禁。
 *
 * 设计原则：
 * - 确定性：输出稳定（不会因为时间戳等无关因素产生 diff）
 * - 不打扰业务结构：只维护一个专用模块 code_index，其它模块/流程/规则不动
 */

const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");

const repoRoot = process.cwd();
const manifestPath = path.join(repoRoot, "logic", "manifest.json");
const watchRegexPath = path.join(repoRoot, "logic", "watch.regex");

function die(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

function readText(p) {
  return fs.readFileSync(p, "utf-8");
}

function writeTextAtomic(p, content) {
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, content, "utf-8");
  fs.renameSync(tmp, p);
}

function readWatchRegex() {
  if (!fs.existsSync(watchRegexPath)) die(`missing ${path.relative(repoRoot, watchRegexPath)}`);
  const lines = readText(watchRegexPath)
    .split("\n")
    .map(l => l.trim())
    .filter(l => l && !l.startsWith("#"));
  if (lines.length === 0) die("logic/watch.regex is empty");
  return new RegExp(lines.join("|"));
}

function gitLsFiles() {
  const out = cp.execFileSync("git", ["ls-files"], { encoding: "utf-8" });
  return out.split("\n").map(s => s.trim()).filter(Boolean);
}

function stableJson(obj) {
  // Keep it simple and stable: 2 spaces, trailing newline.
  return JSON.stringify(obj, null, 2) + "\n";
}

function ensureCodeIndexModule(manifest) {
  if (!Array.isArray(manifest.modules)) die("manifest.modules must be array");

  const id = "code_index";
  let mod = manifest.modules.find(m => m && typeof m === "object" && m.id === id);
  if (!mod) {
    mod = {
      id,
      name: "代码索引（自动生成）",
      description: "用于保证逻辑清单与仓库业务文件一一对应，避免遗漏（全量覆盖门禁）。",
      tags: ["__internal__", "auto"],
      dependencies: [],
      code_refs: [],
      flows: [],
      rules: [],
      state_machines: [],
      pseudocodes: [],
    };
    manifest.modules.push(mod);
  }

  // Ensure required fields exist for our TypeScript/verify expectations.
  mod.name = typeof mod.name === "string" && mod.name.trim() ? mod.name : "代码索引（自动生成）";
  mod.description = typeof mod.description === "string" && mod.description.trim()
    ? mod.description
    : "用于保证逻辑清单与仓库业务文件一一对应，避免遗漏（全量覆盖门禁）。";
  if (!Array.isArray(mod.tags)) mod.tags = ["__internal__", "auto"];
  if (!Array.isArray(mod.dependencies)) mod.dependencies = [];
  if (!Array.isArray(mod.code_refs)) mod.code_refs = [];
  if (!Array.isArray(mod.flows)) mod.flows = [];
  if (!Array.isArray(mod.rules)) mod.rules = [];
  if (!Array.isArray(mod.state_machines)) mod.state_machines = [];
  if (!Array.isArray(mod.pseudocodes)) mod.pseudocodes = [];

  return mod;
}

function main() {
  if (!fs.existsSync(manifestPath)) die(`missing ${path.relative(repoRoot, manifestPath)}`);

  const watchRe = readWatchRegex();
  const tracked = gitLsFiles();
  const businessFiles = tracked.filter(p => watchRe.test(p)).sort();

  let manifest;
  try {
    manifest = JSON.parse(readText(manifestPath));
  } catch (e) {
    die(`invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }

  const codeIndex = ensureCodeIndexModule(manifest);

  // Replace code_refs fully (no stale refs).
  codeIndex.code_refs = businessFiles.map(f => ({ file: f }));

  writeTextAtomic(manifestPath, stableJson(manifest));
  console.log(`OK: synced code_index.code_refs = ${businessFiles.length}`);
}

main();

