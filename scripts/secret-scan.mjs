#!/usr/bin/env node
// Fails (exit 1) if anything that looks like a secret is in the working tree or, with
// --history, in any commit. Prints file and line only, never the matched value.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const RULES = [
  { name: 'CoinGecko API key', re: /CG-[A-Za-z0-9]{20,}/ },
  { name: 'Groq API key', re: /gsk_[A-Za-z0-9]{20,}/ },
  { name: 'OpenAI/Anthropic-style key', re: /\bsk-(?:ant-)?[A-Za-z0-9_-]{32,}/ },
  { name: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}/ },
  { name: 'Telegram bot token', re: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/ },
  { name: 'PEM private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  // Solana keypair file: a JSON array of 64 byte values.
  { name: 'Solana keypair byte array', re: /\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/ },
  // base58 64-byte secret key. Tx signatures have the same shape, so only flag it next to a
  // key-like word.
  {
    name: 'base58 secret key',
    re: /(?:secret|private|priv_?key|keypair)[^\n]{0,40}\b[1-9A-HJ-NP-Za-km-z]{86,88}\b/i,
  },
];

// Known fake values, never real keys: the alphabet placeholder once used in server/test/health.test.ts
// (commit a953225). Matched exactly, so a real key is still caught.
const ALLOW = [/^CG-abcdefghijklmnopqrstuvwxyz(?:123)?$/];

const FORBIDDEN_FILES = [
  /(^|\/)\.env$/,
  /(^|\/)\.env\.(?!example$)[^/]+$/,
  /keypair\.json$/,
  /(^|\/)id\.json$/,
];
const SKIP = [/^pnpm-lock\.yaml$/, /\.(png|jpe?g|gif|webp|ico|pdf|mp4|woff2?)$/i];
const MAX_BYTES = 5 * 1024 * 1024;

const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 30 });
const findings = [];

function allowed(line, re) {
  const all =
    line.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')) ?? [];
  return all.length > 0 && all.every((m) => ALLOW.some((a) => a.test(m)));
}

function scanText(label, text) {
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const rule of RULES)
      if (rule.re.test(line) && !allowed(line, rule.re))
        findings.push(`${label}:${i + 1}  ${rule.name}`);
  });
}

if (process.argv.includes('--history')) {
  const commits = git(['rev-list', '--all']).split('\n').filter(Boolean);
  for (const sha of commits) {
    const files = git(['show', '--name-only', '--pretty=format:', sha]).split('\n').filter(Boolean);
    for (const f of files)
      if (FORBIDDEN_FILES.some((r) => r.test(f)))
        findings.push(`${sha.slice(0, 8)} ${f}  forbidden file committed`);
    const diff = git(['show', '--pretty=format:', '--unified=0', sha]);
    const added = diff
      .split('\n')
      .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
      .join('\n');
    scanText(`commit ${sha.slice(0, 8)}`, added);
  }
  console.log(`secret-scan: checked ${commits.length} commits`);
} else {
  const files = git(['ls-files', '--cached', '--others', '--exclude-standard'])
    .split('\n')
    .filter(Boolean);
  let checked = 0;
  for (const f of files) {
    if (FORBIDDEN_FILES.some((r) => r.test(f)))
      findings.push(`${f}  forbidden file (should be gitignored)`);
    if (SKIP.some((r) => r.test(f))) continue;
    let st;
    try {
      st = statSync(f);
    } catch {
      continue; // deleted in working tree
    }
    if (!st.isFile() || st.size > MAX_BYTES) continue;
    scanText(f, readFileSync(f, 'utf8'));
    checked++;
  }
  console.log(`secret-scan: checked ${checked} files`);
}

if (findings.length) {
  console.error(`secret-scan: ${findings.length} possible secret(s):\n  ${findings.join('\n  ')}`);
  process.exit(1);
}
console.log('secret-scan: clean');
