// Agent side: replaces this binary by another release of the project, when the central asks it and
// AGENT_AUTO_UPDATE=true here. The central only names a version: the binary and its checksum come
// from the project's GitHub releases, as with install-agent.sh, so a central taken over cannot send
// code of its own; and their signature is checked, so a release page taken over cannot either. Never
// back to an older version. The previous binary is kept next to it (.bak).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { accessSync, chmodSync, constants, copyFileSync, createWriteStream, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { agentVersion, olderThan } from '../shared/agents.ts';
import { AppError } from './appError.ts';
import { isReleaseSigned, RELEASE_KEYS } from './releaseSignature.ts';

export const RELEASES = 'https://github.com/Erreur32/BanviewR/releases/download';
// The binary is about 120 MB: well above, a broken or hostile answer stops early
const MAX_BINARY = 400 * 1024 * 1024;
const SUMS_MAX = 64 * 1024;
const SIGNATURE_MAX = 1024;

const assetName = (arch: string) => {
  if (arch === 'x64') return 'banviewr-agent-linux-amd64';
  if (arch === 'arm64') return 'banviewr-agent-linux-arm64';
  return null;
};

// The binary's folder must be writable: the installer opens it only with --auto-update
export function canSelfUpdate(binary: string) {
  try {
    accessSync(dirname(binary), constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

// Each part as it arrives, never more than max bytes. GitHub redirects to its file storage: never
// from https down to http.
async function download(url: string, max: number, onPart: (part: Uint8Array) => void | Promise<void>) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) });
  if (new URL(res.url || url).protocol !== new URL(url).protocol) {
    throw new AppError('UNAVAILABLE', `Redirected off ${new URL(url).protocol} for ${url}`);
  }
  if (!res.ok || !res.body) throw new AppError('UNAVAILABLE', `Download failed (HTTP ${res.status}): ${url}`);
  if (Number(res.headers.get('content-length') ?? 0) > max) {
    throw new AppError('UNAVAILABLE', `Download too large: ${url}`);
  }
  let size = 0;
  for await (const part of res.body) {
    size += part.length;
    if (size > max) throw new AppError('UNAVAILABLE', `Download too large: ${url}`);
    await onPart(part);
  }
}

async function downloadText(url: string, max: number) {
  const parts: Uint8Array[] = [];
  await download(url, max, (part) => {
    parts.push(part);
  });
  return Buffer.concat(parts).toString('utf8');
}

// Written to disk as it comes (about 120 MB, not held in memory), hashed on the way
async function downloadFile(url: string, max: number, target: string) {
  const hash = createHash('sha256');
  const out = createWriteStream(target, { mode: 0o755 });
  // A disk error must fail this update, never crash the agent as an unhandled 'error' event
  let failed: Error | undefined;
  out.on('error', (err) => {
    failed = err;
  });
  try {
    await download(url, max, async (part) => {
      hash.update(part);
      if (!out.write(part)) await once(out, 'drain');
    });
  } finally {
    out.end();
    if (!out.closed) await once(out, 'close');
  }
  if (failed) throw new AppError('UNAVAILABLE', `Could not write ${target}: ${failed.message}`);
  return hash.digest('hex');
}

// The line "<sha256>  <file>" of SHA256SUMS
function expectedSum(sums: string, file: string) {
  for (const line of sums.split('\n')) {
    const [sum, name] = line.trim().split(/\s+\*?/);
    if (name === file && /^[a-f0-9]{64}$/.test(sum ?? '')) return sum;
  }
  throw new AppError('UNAVAILABLE', `${file} is not in the release's SHA256SUMS`);
}

type Options = {
  current: string;
  // This binary (process.execPath), replaced in its folder
  binary: string;
  arch?: string;
  // Tests only: another release server and its keys
  releases?: string;
  keys?: readonly string[];
};

export async function selfUpdate(
  wanted: string,
  { current, binary, arch = process.arch, releases = RELEASES, keys = RELEASE_KEYS }: Options,
) {
  const version = agentVersion.parse(wanted);
  if (!olderThan(current, version)) {
    throw new AppError('BAD_REQUEST', `Already at ${current}: an update only goes to a newer version`);
  }
  const file = assetName(arch);
  if (!file) throw new AppError('BAD_REQUEST', `No binary for ${arch}`);
  if (!canSelfUpdate(binary)) {
    throw new AppError('FORBIDDEN', `${dirname(binary)} is read-only: run install-agent.sh again with --auto-update`);
  }
  const base = `${releases}/v${version}`;
  const sums = await downloadText(`${base}/SHA256SUMS`, SUMS_MAX);
  // Before the binary is even downloaded. A release without a signature has no such file: refused.
  if (!isReleaseSigned(version, sums, await downloadText(`${base}/SHA256SUMS.sig`, SIGNATURE_MAX), keys)) {
    throw new AppError('UNAVAILABLE', `The signature of release ${version} is not valid: update refused`);
  }
  const sum = expectedSum(sums, file);
  const next = `${binary}.new`;
  try {
    if ((await downloadFile(`${base}/${file}`, MAX_BINARY, next)) !== sum) {
      throw new AppError('UNAVAILABLE', `Checksum mismatch for ${file} ${version}`);
    }
    chmodSync(next, 0o755);
    // It must run here and say the version asked, as the installer checks
    const { stdout } = await promisify(execFile)(next, ['--version'], { timeout: 30_000 });
    if (stdout.trim() !== version) {
      throw new AppError(
        'UNAVAILABLE',
        `The downloaded binary says ${stdout.trim().slice(0, 32)}, ${version} expected`,
      );
    }
    copyFileSync(binary, `${binary}.bak`);
    // A rename swaps it whole: the running process keeps the old file until it restarts
    renameSync(next, binary);
  } finally {
    rmSync(next, { force: true });
  }
  return { from: current, to: version };
}
