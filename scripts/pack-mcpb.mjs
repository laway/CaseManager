#!/usr/bin/env node
// Assemble and pack the MCPB bundle: build, stage dist/ + production
// node_modules + package.json + manifest in a temp folder, then pack
// with the @anthropic-ai/mcpb CLI via npx (no new dependency).
// Usage: node scripts/pack-mcpb.mjs [output.mcpb]
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const outFile = process.argv[2] ?? join(repoRoot, `casemanager-${pkg.version}.mcpb`);

// Node cannot spawn .cmd shims directly on Windows; go through the shell there.
const shell = process.platform === 'win32';

if (!existsSync(join(repoRoot, 'dist', 'mcp', 'server.js'))) {
  execFileSync(npm, ['run', 'build'], { cwd: repoRoot, stdio: 'inherit', shell });
}

const staging = mkdtempSync(join(tmpdir(), 'casemanager-mcpb-'));
try {
  cpSync(join(repoRoot, 'dist'), join(staging, 'dist'), { recursive: true });
  cpSync(join(repoRoot, 'package.json'), join(staging, 'package.json'));
  cpSync(join(repoRoot, 'package-lock.json'), join(staging, 'package-lock.json'));
  execFileSync(npm, ['ci', '--omit=dev', '--ignore-scripts'], { cwd: staging, stdio: 'inherit', shell });
  cpSync(join(repoRoot, 'packaging', 'mcpb', 'manifest.json'), join(staging, 'manifest.json'));

  execFileSync(npx, ['-y', '@anthropic-ai/mcpb', 'pack', staging, outFile], {
    cwd: repoRoot,
    stdio: 'inherit',
    shell,
  });
  console.log(`packed ${outFile} (${statSync(outFile).size} bytes)`);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
