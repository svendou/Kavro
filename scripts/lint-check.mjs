import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..", "src");
const exts = new Set([".ts", ".tsx", ".js", ".mjs", ".css"]);
const issues = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (exts.has(path.extname(entry.name))) check(full);
  }
}

function check(file) {
  const rel = path.relative(path.resolve(import.meta.dirname, ".."), file);
  const raw = fs.readFileSync(file, "utf8");
  if (raw.charCodeAt(0) === 0xfeff) {
    issues.push(`${rel}: contains UTF-8 BOM`);
  }
  if (raw.includes("\r\n")) {
    issues.push(`${rel}: contains CRLF line endings`);
  }
  if (file.endsWith(".ts") || file.endsWith(".tsx")) {
    if (/\bas\s+any\b/.test(raw)) {
      issues.push(`${rel}: contains 'as any' type assertion`);
    }
    if (/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(raw)) {
      issues.push(`${rel}: contains empty catch block`);
    }
  }
}

walk(root);

if (issues.length) {
  console.error("Lint hygiene check failed:");
  for (const msg of issues) console.error(" -", msg);
  process.exit(1);
}
console.log("Lint hygiene check passed.");
