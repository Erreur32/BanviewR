import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Files the server keeps (blocklist copies, GeoIP) go to a scratch folder, never ./data
    env: { DATA_DIR: join(tmpdir(), `bvr-vitest-${process.pid}`) },
    include: ['server/**/*.test.ts', 'shared/**/*.test.ts', 'web/**/*.test.{ts,tsx}'],
  },
});
