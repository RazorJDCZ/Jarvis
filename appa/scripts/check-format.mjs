import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const roots = ["src", "src-tauri", "docs", "scripts"].filter((path) => exists(path));
const extensions = new Set([".ts", ".tsx", ".rs", ".md", ".json", ".js", ".mjs", ".css"]);
const ignored = new Set(["node_modules", "target", "dist", "backups", "gen"]);
const failures = [];

function exists(path) {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

function extname(path) {
  const index = path.lastIndexOf(".");
  return index >= 0 ? path.slice(index) : "";
}

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (ignored.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full);
      continue;
    }
    if (!extensions.has(extname(full))) continue;
    const text = readFileSync(full, "utf8");
    if (text.includes("\t")) failures.push(`${full}: contiene tabs`);
    const lines = text.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (/[ \t]+$/.test(line)) failures.push(`${full}:${index + 1}: espacios finales`);
    });
    if (!text.endsWith("\n")) failures.push(`${full}: falta newline final`);
  }
}

roots.forEach(walk);

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

console.log("Formato basico OK.");
