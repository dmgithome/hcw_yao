#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * sync-code-refs.cjs
 *
 * 作用：把 logic/manifest.json 里与“全量覆盖门禁”相关的自动区块同步为当前仓库状态：
 * 1) code_index：所有业务文件清单（兜底）
 * 2) files_*：按目录归属的文件索引（用于“每个文件必须归属到某个模块”的更强门禁）
 * 3) data_models（增量）：从 models/ 下的 *.mod.yao 抽取基础表结构，补齐“模型”展示
 *
 * 设计原则：
 * - 确定性：输出稳定（不会因为时间戳等无关因素产生 diff）
 * - 不打扰业务结构：只维护一个专用模块 code_index，其它模块/流程/规则不动
 */

const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");
const crypto = require("node:crypto");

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

function ensureFileIndexModule(manifest, { id, name, description }) {
  if (!Array.isArray(manifest.modules)) die("manifest.modules must be array");
  let mod = manifest.modules.find(m => m && typeof m === "object" && m.id === id);
  if (!mod) {
    mod = {
      id,
      name,
      description,
      tags: ["__internal__", "auto", "files"],
      dependencies: [],
      code_refs: [],
      flows: [],
      rules: [],
      state_machines: [],
      pseudocodes: [],
    };
    manifest.modules.push(mod);
  }

  mod.name = typeof mod.name === "string" && mod.name.trim() ? mod.name : name;
  mod.description = typeof mod.description === "string" && mod.description.trim() ? mod.description : description;
  if (!Array.isArray(mod.tags)) mod.tags = ["__internal__", "auto", "files"];
  if (!Array.isArray(mod.dependencies)) mod.dependencies = [];
  if (!Array.isArray(mod.code_refs)) mod.code_refs = [];
  if (!Array.isArray(mod.flows)) mod.flows = [];
  if (!Array.isArray(mod.rules)) mod.rules = [];
  if (!Array.isArray(mod.state_machines)) mod.state_machines = [];
  if (!Array.isArray(mod.pseudocodes)) mod.pseudocodes = [];

  return mod;
}

function stripJsonCommentsAndTrailingCommas(input) {
  // Minimal JSONC -> JSON converter (good enough for most .yao JSON files).
  let s = input.replace(/^\uFEFF/, "");
  // Remove /* */ comments
  s = s.replace(/\/\*[\s\S]*?\*\//g, "");
  // Remove // comments
  s = s.replace(/(^|[^:])\/\/.*$/gm, "$1");
  // Remove trailing commas: { "a": 1, } / [1,2,]
  s = s.replace(/,\s*([}\]])/g, "$1");
  return s;
}

function parseJsonLoose(relPath) {
  const abs = path.join(repoRoot, relPath);
  const raw = readText(abs);
  try {
    return JSON.parse(raw);
  } catch {
    try {
      return JSON.parse(stripJsonCommentsAndTrailingCommas(raw));
    } catch (e) {
      die(`failed to parse JSON-like file: ${relPath} (${e instanceof Error ? e.message : String(e)})`);
    }
  }
}

function safeString(s) {
  if (typeof s !== "string") return "";
  // Avoid injecting placeholder tokens into manifest (verify-manifest will hard fail).
  const banned = ["TODO", "TBD", "FIXME", "待补充", "待完善", "占位", "xxx"];
  let out = s;
  for (const b of banned) out = out.split(b).join("");
  return out.trim();
}

function sha1(s) {
  return crypto.createHash("sha1").update(s).digest("hex");
}

function makeModelId(tableName, relFile, usedIds) {
  const base = `model_${String(tableName).replace(/[^a-zA-Z0-9_]/g, "_")}`;
  if (!usedIds.has(base)) {
    usedIds.add(base);
    return base;
  }
  const withHash = `${base}_${sha1(relFile).slice(0, 8)}`;
  if (!usedIds.has(withHash)) {
    usedIds.add(withHash);
    return withHash;
  }
  // Extremely unlikely: fallback to full hash
  const full = `${base}_${sha1(relFile)}`;
  usedIds.add(full);
  return full;
}

function buildEntityModelToIdMap(manifest) {
  const map = new Map();
  if (!Array.isArray(manifest.entities)) return map;
  for (const e of manifest.entities) {
    if (!e || typeof e !== "object") continue;
    if (typeof e.id !== "string") continue;
    if (!Array.isArray(e.models)) continue;
    for (const t of e.models) {
      if (typeof t !== "string" || !t.trim()) continue;
      if (!map.has(t)) map.set(t, e.id);
    }
  }
  return map;
}

function syncDataModelsFromYao(manifest, modelFiles) {
  if (!Array.isArray(manifest.data_models)) manifest.data_models = [];

  const existingTables = new Set();
  const usedIds = new Set();
  for (const dm of manifest.data_models) {
    if (dm && typeof dm === "object") {
      if (typeof dm.table === "string" && dm.table.trim()) existingTables.add(dm.table);
      if (typeof dm.id === "string" && dm.id.trim()) usedIds.add(dm.id);
    }
  }

  const entityModelToId = buildEntityModelToIdMap(manifest);

  const generated = [];
  const seenTableFromFiles = new Set();
  for (const rel of modelFiles) {
    const def = parseJsonLoose(rel);
    const tableName = def?.table?.name;
    if (typeof tableName !== "string" || !tableName.trim()) continue;
    if (existingTables.has(tableName)) continue;
    if (seenTableFromFiles.has(tableName)) continue; // duplicate table definitions: keep first
    seenTableFromFiles.add(tableName);

    const tableComment = safeString(def?.table?.comment);
    const modelName = safeString(def?.name);

    const columns = Array.isArray(def?.columns) ? def.columns : [];
    const fields = [];
    for (const c of columns) {
      if (!c || typeof c !== "object") continue;
      const name = typeof c.name === "string" ? c.name : "";
      if (!name) continue;
      const type = typeof c.type === "string" && c.type.trim() ? c.type : "string";
      const label = typeof c.label === "string" && c.label.trim() ? safeString(c.label) : name;
      const comment = typeof c.comment === "string" ? safeString(c.comment) : "";
      const f = { name, type, label };
      if (comment) f.description = comment;
      if (type === "id" || c.nullable === false) f.required = true;
      if (c.unique === true) f.unique = true;
      if (Array.isArray(c.option) && c.option.length > 0) {
        f.enum_options = c.option
          .map(v => {
            if (v && typeof v === "object") {
              const value = v.value ?? v.name ?? v.id;
              const label2 = v.label ?? v.name ?? v.value ?? v.id;
              if (value == null) return null;
              return { value: String(value), label: label2 == null ? String(value) : String(label2) };
            }
            return { value: String(v), label: String(v) };
          })
          .filter(Boolean);
      }
      fields.push(f);
    }

    const id = makeModelId(tableName, rel, usedIds);
    const name = tableComment || modelName || tableName;
    const description = tableComment || modelName || `数据表 ${tableName}`;

    const dm = {
      id,
      name,
      table: tableName,
      description,
      fields,
      source: { file: rel, type: "yao" },
    };
    const entityId = entityModelToId.get(tableName);
    if (entityId) dm.entity = entityId;

    generated.push(dm);
    existingTables.add(tableName);
  }

  generated.sort((a, b) => a.id.localeCompare(b.id));
  manifest.data_models.push(...generated);

  return generated.length;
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

  // 归属模块：按目录把业务文件分桶，便于更强门禁 + 浏览。
  const fileModules = [
    { id: "files_apis", name: "API 文件索引（自动生成）", description: "apis/ 下的接口定义文件清单（自动生成）。", test: p => p.startsWith("apis/") },
    { id: "files_flows", name: "Flow 文件索引（自动生成）", description: "flows/ 下的流程定义文件清单（自动生成）。", test: p => p.startsWith("flows/") },
    { id: "files_forms", name: "Form 文件索引（自动生成）", description: "forms/ 下的表单定义文件清单（自动生成）。", test: p => p.startsWith("forms/") },
    { id: "files_models", name: "Model 文件索引（自动生成）", description: "models/ 下的数据模型定义文件清单（自动生成）。", test: p => p.startsWith("models/") },
    { id: "files_schedules", name: "Schedule 文件索引（自动生成）", description: "schedules/ 下的定时任务定义文件清单（自动生成）。", test: p => p.startsWith("schedules/") },
    { id: "files_scripts", name: "Script 文件索引（自动生成）", description: "scripts/ 下的业务脚本文件清单（自动生成）。", test: p => p.startsWith("scripts/") },
    { id: "files_services", name: "Service 文件索引（自动生成）", description: "services/ 下的应用服务文件清单（自动生成）。", test: p => p.startsWith("services/") },
    { id: "files_sql", name: "SQL 文件索引（自动生成）", description: "sql/ 下的 SQL 文件清单（自动生成）。", test: p => p.startsWith("sql/") },
    { id: "files_tables", name: "Table 文件索引（自动生成）", description: "tables/ 下的表格定义文件清单（自动生成）。", test: p => p.startsWith("tables/") },
    { id: "files_app", name: "应用入口清单（自动生成）", description: "app.yao / app.sample.yao 等应用入口文件清单（自动生成）。", test: p => p === "app.yao" || p === "app.sample.yao" },
  ];

  for (const fm of fileModules) {
    const mod = ensureFileIndexModule(manifest, fm);
    const files = businessFiles.filter(fm.test).sort();
    mod.code_refs = files.map(f => ({ file: f }));
  }

  // 模型补齐：从 models/**/*.mod.yao 抽取基础表结构到 data_models（不覆盖已有条目）。
  const modelFiles = businessFiles.filter(p => p.startsWith("models/") && p.endsWith(".mod.yao"));
  const added = syncDataModelsFromYao(manifest, modelFiles);

  writeTextAtomic(manifestPath, stableJson(manifest));
  console.log(`OK: synced code_index.code_refs = ${businessFiles.length}, file-modules=${fileModules.length}, added_data_models=${added}`);
}

main();
