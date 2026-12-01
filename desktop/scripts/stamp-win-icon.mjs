#!/usr/bin/env node
/**
 * Stamps our multi-resolution Windows icon (desktop/assets/icon.ico) and
 * clean version metadata directly into a Windows Electron executable using
 * pure-JS `resedit` (works identically on macOS, Linux, and Windows).
 *
 * Usage:
 *   node desktop/scripts/stamp-win-icon.mjs <path-to-exe> [path-to-ico]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ResEdit from "../node_modules/resedit/dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const exePath = process.argv[2];
const icoPath =
  process.argv[3] || path.resolve(__dirname, "..", "assets", "icon.ico");

if (!exePath) {
  console.error("Usage: node stamp-win-icon.mjs <exePath> [icoPath]");
  process.exit(2);
}

if (!fs.existsSync(exePath)) {
  console.error(`Executable not found: ${exePath}`);
  process.exit(1);
}
if (!fs.existsSync(icoPath)) {
  console.error(`Icon file not found: ${icoPath}`);
  process.exit(1);
}

const exeBuf = fs.readFileSync(exePath);
const exe = ResEdit.NtExecutable.from(exeBuf, { ignoreCert: true });
const res = ResEdit.NtExecutableResource.from(exe);

// 1. Replace the main Electron icon group (ID 1) with our multi-res icon.ico
const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
const existingGroups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
const targetGroupId = existingGroups.length > 0 ? existingGroups[0].id : 1;
const targetLang = existingGroups.length > 0 ? existingGroups[0].lang : 1033;

ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
  res.entries,
  targetGroupId,
  targetLang,
  iconFile.icons.map((item) => item.data)
);

// 2. Clean up Windows VersionInfo strings so Explorer/Taskbar show "Studio for OpenCode"
const viList = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
if (viList.length > 0) {
  const vi = viList[0];
  const langs = vi.getAllLanguagesForStringValues();
  const lang = langs.length > 0 ? langs[0] : { lang: 1033, codepage: 1200 };
  vi.setStringValues(lang, {
    ProductName: "Studio for OpenCode",
    FileDescription: "Studio for OpenCode",
    InternalName: "Studio for OpenCode",
    OriginalFilename: "Studio for OpenCode.exe",
    CompanyName: "Studio for OpenCode",
  });
  vi.outputToResourceEntries(res.entries);
}

res.outputResource(exe);
const outBuf = Buffer.from(exe.generate());

// Atomic write via sibling temp file
const tmpPath = `${exePath}.stamp-tmp`;
fs.writeFileSync(tmpPath, outBuf);
fs.renameSync(tmpPath, exePath);

console.log(
  `Stamped ${iconFile.icons.length} icon sizes from ${path.basename(icoPath)} into ${exePath} (group=${targetGroupId}, lang=${targetLang}, bytes=${outBuf.length})`
);
