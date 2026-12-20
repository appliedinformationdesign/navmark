#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

/**
 * Navmark Build Script
 *
 * Reads the version from manifest.json, copies all necessary extension files
 * to a clean build folder, and zips it ready for store upload.
 *
 * Usage:
 *   node build.js              — Chrome build (default)
 *   node build.js --firefox    — Firefox build
 *
 * Chrome output:  C:\dev\NavmarkNewBuild_V{version}\
 * Firefox output: C:\dev\NavmarkNewBuild_Firefox_V{version}\
 */

'use strict';

const fs   = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// ── Target browser ────────────────────────────────────────────────────────────

const FIREFOX = process.argv.includes('--firefox');
const BROWSER = FIREFOX ? 'firefox' : 'chrome';

// ── Exclusions ────────────────────────────────────────────────────────────────

// Exact file/folder names to skip (always excluded from both builds)
const EXCLUDE_NAMES = new Set([
  'jsconfig.json',
  'build.js',                   // this script itself
  'package.json',
  'package-lock.json',
  'node_modules',
  'CLAUDE.md',
  'docs',                       // roadmap and mockups, not part of the extension
  'manifest.firefox.json',      // handled separately — not copied as-is
]);

// Chrome build excludes Firefox-only files
if (!FIREFOX) {
  EXCLUDE_NAMES.add('browser-compat.js');
}

// All dot-files and dot-folders (e.g. .git, .gitignore, .vs, .vscode)
const EXCLUDE_DOT = true;

// File extensions to skip
const EXCLUDE_EXTS = new Set(['.md', '.jsonl', '.log']);

// True for files the build leaves out: listed names, dot-files, and .md/.jsonl/.log files.
function shouldExclude(name) {
  if (EXCLUDE_NAMES.has(name)) return true;
  if (EXCLUDE_DOT && name.startsWith('.')) return true;
  if (EXCLUDE_EXTS.has(path.extname(name).toLowerCase())) return true;
  return false;
}

// ── File copy ─────────────────────────────────────────────────────────────────

let fileCount = 0;
let byteCount = 0;

// Copies a folder into the build folder, skipping excluded files, and counts files and bytes.
function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (shouldExclude(entry.name)) continue;
    const srcPath  = path.join(src,  entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
      fileCount++;
      byteCount += fs.statSync(destPath).size;
    }
  }
}

// ── HTML injection (Firefox only) ─────────────────────────────────────────────

const HTML_FILES = ['index.html', 'options.html', 'howto.html', 'popup.html'];

// Firefox build only: adds browser-compat.js as the first script and
// css/firefox-overrides.css as the last stylesheet in each extension page.
function injectFirefoxExtras(destDir) {
  for (const htmlFile of HTML_FILES) {
    const filePath = path.join(destDir, htmlFile);
    if (!fs.existsSync(filePath)) continue;

    let html = fs.readFileSync(filePath, 'utf8');

    // Inject browser-compat.js as first script (before any other <script> tag)
    if (!html.includes('browser-compat.js')) {
      html = html.replace(
        /(<script\b)/i,
        '<script src="browser-compat.js"></script>\n  $1'
      );
    }

    // Inject firefox-overrides.css as last stylesheet (before </head>)
    if (!html.includes('firefox-overrides.css')) {
      html = html.replace(
        /(<\/head>)/i,
        '  <link rel="stylesheet" href="css/firefox-overrides.css" />\n$1'
      );
    }

    fs.writeFileSync(filePath, html);
    console.log(`  Injected Firefox extras → ${htmlFile}`);
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

const SRC = __dirname;  // extension root (where this script lives)

// Read version from manifest
const manifestPath = path.join(SRC, 'manifest.json');
if (!fs.existsSync(manifestPath)) {
  console.error('ERROR: manifest.json not found. Run this script from the extension root.');
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const version   = manifest.version;
const buildName = FIREFOX
  ? `NavmarkNewBuild_Firefox_V${version}`
  : `NavmarkNewBuild_V${version}`;
const storeLabel = FIREFOX ? 'Firefox Add-ons (addons.mozilla.org)' : 'Chrome Web Store';

const OUTPUT_BASE = path.dirname(SRC);  // folder that holds the repo (C:\dev for C:\dev\navmark)
const DEST        = path.join(OUTPUT_BASE, buildName);
const ZIP         = path.join(OUTPUT_BASE, `${buildName}.zip`); // alongside DEST, not inside it

console.log(`\nNavmark Build Script`);
console.log(`  Browser : ${BROWSER}`);
console.log(`  Version : ${version}`);
console.log(`  Source  : ${SRC}`);
console.log(`  Output  : ${DEST}`);
console.log(`  Zip     : ${ZIP}`);
console.log('');

// Warn if this build already exists
if (fs.existsSync(DEST)) {
  console.warn(`WARNING: Build folder already exists: ${DEST}`);
  console.warn('         It will be overwritten. Press Ctrl+C within 5 seconds to cancel.');
  execSync('ping -n 6 127.0.0.1 > NUL 2>&1 || sleep 5');
}

// Remove old build folder if present
if (fs.existsSync(DEST)) {
  fs.rmSync(DEST, { recursive: true, force: true });
}
if (fs.existsSync(ZIP)) {
  fs.unlinkSync(ZIP);
}

// Copy all files
copyDir(SRC, DEST);
const kb = (byteCount / 1024).toFixed(1);
console.log(`  Copied ${fileCount} files (${kb} KB)`);

// Firefox-specific post-processing
if (FIREFOX) {
  // Replace manifest.json with the Firefox manifest
  // Keep one version number for both browsers: stamp manifest.json's version in
  const ffManifest = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.firefox.json'), 'utf8'));
  ffManifest.version = version;
  fs.writeFileSync(path.join(DEST, 'manifest.json'), JSON.stringify(ffManifest, null, 2) + '\n');
  console.log(`  Replaced manifest.json with manifest.firefox.json (version ${version})`);

  // Inject compat script + CSS into HTML files
  injectFirefoxExtras(DEST);
}

// Verify key files made it across
const required = ['manifest.json', 'index.html', 'index.js', 'background.js'];
const missing  = required.filter(f => !fs.existsSync(path.join(DEST, f)));
if (missing.length) {
  console.error(`\nERROR: Missing required files in build: ${missing.join(', ')}`);
  process.exit(1);
}

// Zip with explicit forward-slash entry names (required by Firefox AMO and Chrome Web Store).
// ZipFile::CreateFromDirectory uses backslashes on Windows, so we iterate files manually.
const psScript = `
Add-Type -Assembly System.IO.Compression.FileSystem
$dest = '${DEST.replace(/'/g, "''")}'
$zip  = '${ZIP.replace(/'/g, "''")}'
$archive = [System.IO.Compression.ZipFile]::Open($zip, 'Create')
Get-ChildItem -Path $dest -Recurse -File | ForEach-Object {
  $entry = $_.FullName.Substring($dest.Length + 1).Replace('\\', '/')
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $_.FullName, $entry) | Out-Null
}
$archive.Dispose()
`.trim().replace(/\n/g, '; ');
execSync(`powershell -Command "${psScript}"`, { stdio: 'inherit' });

const zipKb = (fs.statSync(ZIP).size / 1024).toFixed(1);
console.log(`  Zipped  ${zipKb} KB  ->  ${path.basename(ZIP)}`);
console.log(`\nDone. Upload ${path.basename(ZIP)} to ${storeLabel}.\n`);
