// Creates an agent who can log in to the web app. There is no sign-up page on
// purpose: agents are staff, so someone with access to the server adds them.
//
//   npm run agent:create -w api -- ana@example.com "Ana Pérez"
//
// The password is asked for in the terminal, so it never ends up in the shell
// history or in a file.

import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { pool } from '../db.js'
import {
  AgentError,
  createAgent,
  MIN_PASSWORD_LENGTH,
} from '../services/auth.js'

// Echoes the prompt but not what is typed after it, like a login prompt.
async function askHidden(question: string): Promise<string> {
  let muted = false
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) process.stdout.write(chunk)
      done()
    },
  })
  const rl = createInterface({ input: process.stdin, output, terminal: true })
  const answer = rl.question(question)
  muted = true
  const value = await answer
  rl.close()
  process.stdout.write('\n')
  return value
}

async function readFirstLine(): Promise<string> {
  let input = ''
  for await (const chunk of process.stdin) input += chunk
  return input.split(/\r?\n/)[0]
}

async function main() {
  const [email, name] = process.argv.slice(2)
  if (!email || !name) {
    console.error('Usage: create-agent <email> "<full name>"')
    process.exitCode = 1
    return
  }

  // Typed by a person, or piped in (for example from a password manager).
  const password = process.stdin.isTTY
    ? await askHidden(
        `Password for ${email} (at least ${MIN_PASSWORD_LENGTH} characters): `,
      )
    : await readFirstLine()
  if (process.stdin.isTTY) {
    const repeated = await askHidden('Repeat the password: ')
    if (repeated !== password) {
      console.error('The passwords do not match.')
      process.exitCode = 1
      return
    }
  }

  try {
    const agent = await createAgent(email, name, password)
    console.log(`Created ${agent.name} <${agent.email}>.`)
  } catch (error) {
    if (error instanceof AgentError) {
      console.error(error.message)
      process.exitCode = 1
      return
    }
    throw error
  }
}

try {
  await main()
} finally {
  await pool.end()
}
