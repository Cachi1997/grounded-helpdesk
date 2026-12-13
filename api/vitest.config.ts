import { existsSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

// Locally the values come from the root .env. In CI there is no .env file and
// the variables are provided by the pipeline instead.
const envFile = new URL('../.env', import.meta.url)
if (existsSync(envFile)) {
  process.loadEnvFile(envFile)
}

export default defineConfig({
  test: {
    // Only the TypeScript sources. Without this, Vitest also runs the compiled
    // copies that `npm run build` leaves in dist/, which can be out of date.
    include: ['src/**/*.test.ts'],
    // Tests that touch the database use a separate one, so running them never
    // wipes the documents loaded for development.
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
    },
    // Database tests clean the tables before each case. Running test files one
    // at a time keeps one file from deleting rows another file is still using.
    fileParallelism: false,
  },
})
