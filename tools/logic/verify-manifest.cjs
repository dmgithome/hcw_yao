#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * verify-manifest.cjs
 *
 * 目标：在本地 hook / GitHub Actions 中做“确定性门禁”，保证：
 * - logic/manifest.json 结构正确（最小必需字段齐全）
 * - 关键 id 唯一
 * - code_ref 指向的文件真实存在（防止“凭空写”）
 * - 禁止占位词（TODO/待补充等），逼迫自然语义
 * - (可选) PR 中如果业务文件有改动：manifest 必须更新，且改动文件必须在 manifest 的 code_ref 中出现
 *
 * 说明：这不是“AI 理解业务”的工具，而是“把你定义的语义契约变成可验证规则”的工具。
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

function exists(p) {
  try {
    fs.statSync(p);
    return true;
  } catch {
    return false;
  }
}

function isAbsoluteOrSuspicious(p) {
  if (path.isAbsolute(p)) return true;
  // Windows drive letter
  if (/^[a-zA-Z]:[\\/]/.test(p)) return true;
  // parent traversal
  if (p.split(/[\\/]/).includes("..")) return true;
  return false;
}

function collectCodeRefFiles(obj, out) {
  if (!obj || typeof obj !== "object") return;
  if (Array.isArray(obj)) {
    for (const v of obj) collectCodeRefFiles(v, out);
    return;
  }

  // code_ref: { file, function?, line? }
  if (obj.code_ref && typeof obj.code_ref === "object" && typeof obj.code_ref.file === "string") {
    out.add(obj.code_ref.file);
  }
  // code_refs: [{file,...}]
  if (Array.isArray(obj.code_refs)) {
    for (const r of obj.code_refs) {
      if (r && typeof r === "object" && typeof r.file === "string") out.add(r.file);
    }
  }

  for (const v of Object.values(obj)) collectCodeRefFiles(v, out);
}

function collectModuleOwnedFiles(modules, out) {
  if (!Array.isArray(modules)) return;
  for (const m of modules) {
    if (!m || typeof m !== "object") continue;
    if (m.id === "code_index") continue; // code_index 是“兜底索引”，不算“归属”
    if (!Array.isArray(m.code_refs)) continue;
    for (const r of m.code_refs) {
      if (r && typeof r === "object" && typeof r.file === "string") out.add(r.file);
    }
  }
}

function collectStrings(obj, out) {
  if (obj == null) return;
  if (typeof obj === "string") {
    out.push(obj);
    return;
  }
  if (Array.isArray(obj)) {
    for (const v of obj) collectStrings(v, out);
    return;
  }
  if (typeof obj === "object") {
    for (const v of Object.values(obj)) collectStrings(v, out);
  }
}

function assertHas(obj, key, type) {
  if (!(key in obj)) die(`manifest missing required field: ${key}`);
  if (type && typeof obj[key] !== type) die(`manifest field "${key}" must be ${type}`);
}

function assertArray(obj, key) {
  if (!(key in obj)) die(`manifest missing required field: ${key}`);
  if (!Array.isArray(obj[key])) die(`manifest field "${key}" must be array`);
}

function uniqueIdCheck(items, ctx) {
  const seen = new Set();
  for (const it of items) {
    if (!it || typeof it !== "object") die(`${ctx}: item must be object`);
    if (typeof it.id !== "string" || it.id.trim() === "") die(`${ctx}: item.id must be non-empty string`);
    if (seen.has(it.id)) die(`${ctx}: duplicate id "${it.id}"`);
    seen.add(it.id);
  }
}

function gitDiffNameOnly(base, head) {
  try {
    const out = cp.execFileSync("git", ["diff", "--name-only", `${base}...${head}`], { encoding: "utf-8" });
    return out.split("\n").map(s => s.trim()).filter(Boolean);
  } catch (e) {
    // 历史被重写/浅克隆/无共同祖先时，三点 diff 可能失败；此时跳过“变更门禁”，仅做结构/引用等校验。
    console.error(
      `WARN: failed to compute git diff ${base}...${head} (skip changed-files gate): ${e instanceof Error ? e.message : String(e)}`
    );
    return [];
  }
}

function gitLsFiles() {
  const out = cp.execFileSync("git", ["ls-files"], { encoding: "utf-8" });
  return out.split("\n").map(s => s.trim()).filter(Boolean);
}

function gitFileStagedChanged(fileRel) {
  try {
    cp.execFileSync("git", ["diff", "--cached", "--quiet", "--", fileRel], { stdio: "ignore" });
    return false;
  } catch {
    return true;
  }
}

function gitShowText(ref, fileRel) {
  try {
    return cp.execFileSync("git", ["show", `${ref}${ref ? ":" : ""}${fileRel}`], { encoding: "utf-8" });
  } catch {
    return null;
  }
}

function stableStringify(value) {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "string" || t === "number" || t === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (t === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(String(value));
}

function semanticSnapshot(manifest) {
  // 只用于“门禁”，避免通过改动自动生成/时间戳字段绕过语义更新要求。
  const m = JSON.parse(JSON.stringify(manifest));

  if (m.project && typeof m.project === "object") {
    // updated_at 是“记录时间”，不是业务语义；不纳入对比。
    delete m.project.updated_at;
  }

  // code_index 是“全量覆盖门禁”专用的自动模块，不纳入语义更新对比。
  if (Array.isArray(m.modules)) {
    m.modules = m.modules.filter(mod => !(mod && typeof mod === "object" && mod.id === "code_index"));
  }

  return stableStringify(m);
}

function readWatchRegex() {
  if (!exists(watchRegexPath)) return null;
  const lines = readText(watchRegexPath)
    .split("\n")
    .map(l => l.trim())
    .filter(l => l && !l.startsWith("#"));
  if (lines.length === 0) return null;
  return new RegExp(lines.join("|"));
}

function main() {
  if (!exists(manifestPath)) die(`missing ${path.relative(repoRoot, manifestPath)}`);

  let manifest;
  try {
    manifest = JSON.parse(readText(manifestPath));
  } catch (e) {
    die(`invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }

  // ====== Support modular structure ======
  const isModular = manifest.structure === 'modular';

  if (isModular) {
    // Load modules from separate files
    const modulesDir = path.join(repoRoot, 'logic', manifest.modules_dir || 'modules');
    const moduleIds = manifest.modules || [];
    manifest.modules = [];

    for (const modId of moduleIds) {
      if (typeof modId !== 'string') continue;
      const modPath = path.join(modulesDir, `${modId}.json`);
      if (exists(modPath)) {
        try {
          manifest.modules.push(JSON.parse(readText(modPath)));
        } catch (e) {
          die(`failed to parse module ${modId}: ${e instanceof Error ? e.message : String(e)}`);
        }
      } else {
        die(`module file not found: ${modPath}`);
      }
    }

    // Load data_models from external file if referenced
    if (manifest.data_models_ref && !Array.isArray(manifest.data_models)) {
      const dmPath = path.join(repoRoot, 'logic', manifest.data_models_ref);
      if (exists(dmPath)) {
        try {
          manifest.data_models = JSON.parse(readText(dmPath));
        } catch (e) {
          die(`failed to parse data_models: ${e instanceof Error ? e.message : String(e)}`);
        }
      } else {
        manifest.data_models = [];
      }
    }

    // Load entities from external file if referenced
    if (manifest.entities_ref && !Array.isArray(manifest.entities)) {
      const entPath = path.join(repoRoot, 'logic', manifest.entities_ref);
      if (exists(entPath)) {
        try {
          manifest.entities = JSON.parse(readText(entPath));
        } catch (e) {
          die(`failed to parse entities: ${e instanceof Error ? e.message : String(e)}`);
        }
      } else {
        manifest.entities = [];
      }
    }
  }

  // ====== Minimal structural checks (KISS) ======
  assertHas(manifest, "$schema", "string");
  assertHas(manifest, "project", "object");
  assertHas(manifest.project, "id", "string");
  assertHas(manifest.project, "name", "string");
  assertHas(manifest.project, "description", "string");
  assertHas(manifest.project, "version", "string");

  assertArray(manifest, "modules");
  assertArray(manifest, "entities");
  assertArray(manifest, "data_models");
  assertHas(manifest, "glossary", "object");
  assertArray(manifest, "changelog");

  uniqueIdCheck(manifest.modules, "modules");
  uniqueIdCheck(manifest.entities, "entities");
  uniqueIdCheck(manifest.data_models, "data_models");

  for (const m of manifest.modules) {
    if (typeof m.name !== "string" || typeof m.description !== "string") die(`module "${m.id}": name/description required`);
    if (!Array.isArray(m.flows) || !Array.isArray(m.rules) || !Array.isArray(m.state_machines) || !Array.isArray(m.pseudocodes)) {
      die(`module "${m.id}": flows/rules/state_machines/pseudocodes must be arrays`);
    }
    uniqueIdCheck(m.flows, `module:${m.id}:flows`);
    uniqueIdCheck(m.rules, `module:${m.id}:rules`);
    uniqueIdCheck(m.state_machines, `module:${m.id}:state_machines`);
    uniqueIdCheck(m.pseudocodes, `module:${m.id}:pseudocodes`);
  }

  // ====== No placeholders (natural language gate) ======
  const allStrings = [];
  collectStrings(manifest, allStrings);
  const banned = [
    "TODO",
    "TBD",
    "FIXME",
    "待补充",
    "待完善",
    "占位",
    "xxx",
  ];
  for (const s of allStrings) {
    for (const b of banned) {
      if (s.includes(b)) die(`placeholder detected: contains "${b}" -> "${s.slice(0, 80)}"`);
    }
  }

  // ====== code_ref existence checks ======
  const refFiles = new Set();
  collectCodeRefFiles(manifest, refFiles);
  for (const f of refFiles) {
    if (typeof f !== "string" || f.trim() === "") die("code_ref.file must be non-empty string");
    if (isAbsoluteOrSuspicious(f)) die(`code_ref.file must be safe relative path, got: ${f}`);
    const abs = path.join(repoRoot, f);
    if (!exists(abs)) die(`code_ref.file not found: ${f}`);
  }

  // ====== Optional: PR/business-change gate ======
  const baseSha = process.env.LOGIC_BASE_SHA;
  const headSha = process.env.LOGIC_HEAD_SHA;
  const watchRe = readWatchRegex();
  const moduleOwnedFiles = new Set();
  collectModuleOwnedFiles(manifest.modules, moduleOwnedFiles);

  if (baseSha && headSha && watchRe) {
    const changed = gitDiffNameOnly(baseSha, headSha);
    const businessChanged = changed.filter(p => watchRe.test(p));
    if (businessChanged.length > 0) {
      // Ensure manifest changed in this PR (cheap & effective).
      // In CI, we check via git diff list; in pre-commit, we check staged.
      const manifestTouched = changed.includes("logic/manifest.json");
      if (!manifestTouched) {
        die(`business code changed but manifest not updated. Changed: ${businessChanged.slice(0, 20).join(", ")}`);
      }

      // Stronger: every business file changed must be mentioned in code_refs somewhere.
      const missingRefs = businessChanged.filter(p => !refFiles.has(p));
      if (missingRefs.length > 0) {
        die(`business file changed but not referenced by any code_ref.file in manifest: ${missingRefs.slice(0, 20).join(", ")}`);
      }

      // B+1：要求“语义内容”必须变化，避免仅靠自动模块/时间戳过门禁。
      const baseText = gitShowText(baseSha, "logic/manifest.json");
      const headText = gitShowText(headSha, "logic/manifest.json");
      if (baseText && headText) {
        try {
          const baseManifest = JSON.parse(baseText);
          const headManifest = JSON.parse(headText);
          if (semanticSnapshot(baseManifest) === semanticSnapshot(headManifest)) {
            die("business code changed but manifest semantic content unchanged (code_index/updated_at changes do NOT count)");
          }
        } catch (e) {
          die(`failed to compare semantic snapshots: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
  }

  // ====== Optional: local pre-commit staged gate ======
  if (!baseSha && !headSha && watchRe) {
    // When used in pre-commit, block if business files staged but manifest not staged.
    let staged = [];
    try {
      const out = cp.execFileSync("git", ["diff", "--cached", "--name-only"], { encoding: "utf-8" });
      staged = out.split("\n").map(s => s.trim()).filter(Boolean);
    } catch {
      // ignore
    }
    const businessStaged = staged.filter(p => watchRe.test(p));
    if (businessStaged.length > 0 && !gitFileStagedChanged("logic/manifest.json")) {
      die(`business code staged but logic/manifest.json not staged`);
    }

    // 更严格：本地就要求“改动的业务文件必须在 manifest 的 code_ref.file 出现”
    if (businessStaged.length > 0) {
      const missingRefs = businessStaged.filter(p => !refFiles.has(p));
      if (missingRefs.length > 0) {
        die(`business file staged but not referenced by any code_ref.file in manifest: ${missingRefs.slice(0, 20).join(", ")}`);
      }
    }

    // B+1：本地也要求语义变化（仅改 code_index/updated_at 不算）
    if (businessStaged.length > 0) {
      const headText = gitShowText("HEAD", "logic/manifest.json");
      const stagedText = gitShowText("", ":logic/manifest.json");
      if (headText && stagedText) {
        try {
          const headManifest = JSON.parse(headText);
          const stagedManifest = JSON.parse(stagedText);
          if (semanticSnapshot(headManifest) === semanticSnapshot(stagedManifest)) {
            die("business code staged but manifest semantic content unchanged (code_index/updated_at changes do NOT count)");
          }
        } catch (e) {
          die(`failed to compare semantic snapshots: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
  }

  // ====== Optional: full coverage gate ======
  // 当你准备把 manifest 做到“全量覆盖”时，设置 LOGIC_FULL_COVERAGE=1
  if (process.env.LOGIC_FULL_COVERAGE === "1" && watchRe) {
    const tracked = gitLsFiles();
    const businessFiles = tracked.filter(p => watchRe.test(p));
    const missing = businessFiles.filter(p => !refFiles.has(p));
    if (missing.length > 0) {
      die(`full coverage required but missing code_ref for ${missing.length} files (showing first 20): ${missing.slice(0, 20).join(", ")}`);
    }

    // 更强：必须“归属”到某个模块（module.code_refs），而不是只躲在 code_index 里。
    const missingOwned = businessFiles.filter(p => !moduleOwnedFiles.has(p));
    if (missingOwned.length > 0) {
      die(
        `full coverage required but missing module ownership (module.code_refs) for ${missingOwned.length} files (showing first 20): ${missingOwned
          .slice(0, 20)
          .join(", ")}`
      );
    }
  }

  console.log("OK: manifest verified");
}

main();
