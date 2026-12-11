import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const here = dirname(fileURLToPath(import.meta.url));

const config: NextConfig = {
  reactStrictMode: true,
  // Standalone server for the Docker image; trace files from the monorepo root.
  output: 'standalone',
  outputFileTracingRoot: join(here, '..'),
};

export default config;
