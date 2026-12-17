import path from 'node:path'
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    serverActions: {
      // Word uploads go through a Server Action, capped at 1 MB by default.
      // The API accepts files up to 5 MB; the extra room is for the rest of
      // the form.
      bodySizeLimit: '6mb',
    },
  },
  // Produces a self-contained server in .next/standalone for the Docker image.
  output: 'standalone',
  // This is an npm workspace: dependencies are installed in the repository
  // root, one level up, so tracing has to start there.
  outputFileTracingRoot: path.join(__dirname, '..'),
  // The review queue is the home page.
  async redirects() {
    return [{ source: '/', destination: '/tickets', permanent: false }]
  },
  turbopack: {
    root: path.join(__dirname, '..'),
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
}

export default nextConfig
