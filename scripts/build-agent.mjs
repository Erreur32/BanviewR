// Builds the agent as one executable file, for machines without Docker:
//   node scripts/build-agent.mjs     (result: dist-agent/banviewr-agent)
// esbuild puts server/agent.ts and its dependencies in one script, then Node's "single executable
// application" support injects it into a copy of the Node binary that runs this script: build on
// the platform you target. No argument on purpose: every path is fixed here.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { inject } from 'postject';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'dist-agent', 'banviewr-agent');
const work = join(root, 'dist-agent', '.build');
mkdirSync(work, { recursive: true });

const script = join(work, 'agent.cjs');
const { metafile } = await build({
  entryPoints: [join(root, 'server', 'agent.ts')],
  outfile: script,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  metafile: true,
  logLevel: 'warning',
});

// A native module cannot go into the file, and the web server or the central's database have no
// place in it: an import that drags one in must fail here, not on someone's machine.
const FORBIDDEN = ['better-sqlite3', 'drizzle-orm', 'fastify', '@node-rs/argon2', 'argon2'];
const dragged = Object.keys(metafile.inputs).filter((file) =>
  FORBIDDEN.some((name) => file.includes(`node_modules/${name}/`)),
);
if (dragged.length > 0) {
  console.error(`The agent must not depend on:\n  ${dragged.slice(0, 10).join('\n  ')}`);
  process.exit(1);
}

const blob = join(work, 'agent.blob');
const seaConfig = join(work, 'sea-config.json');
writeFileSync(seaConfig, JSON.stringify({ main: script, output: blob, disableExperimentalSEAWarning: true }));
execFileSync(process.execPath, ['--experimental-sea-config', seaConfig], { stdio: ['ignore', 'ignore', 'inherit'] });

copyFileSync(process.execPath, out);
chmodSync(out, 0o755);
await inject(out, 'NODE_SEA_BLOB', readFileSync(blob), {
  sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
});

console.log(`${out} (${Math.round(statSync(out).size / 1024 / 1024)} MB)`);
