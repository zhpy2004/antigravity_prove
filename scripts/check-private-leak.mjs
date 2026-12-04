#!/usr/bin/env node
// Searches every git-tracked file for terms that must stay out of this repository.
// The terms come from AGY_PRIVATE_TERMS (comma-separated) and are never written to the repo.
// Exit codes: 0 no hits, 1 hits (printed as file:line), 2 no terms given.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const terms = (process.env.AGY_PRIVATE_TERMS ?? '')
  .split(',')
  .map((t) => t.trim().toLowerCase())
  .filter(Boolean)

if (terms.length === 0) {
  console.error('usage: set AGY_PRIVATE_TERMS to a comma-separated list of terms, then run')
  console.error('  node scripts/check-private-leak.mjs')
  process.exit(2)
}

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 << 20 })
  .split('\0')
  .filter(Boolean)

let hits = 0
for (const file of files) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    continue // deleted in the working tree, or unreadable
  }
  if (text.includes('\0')) continue // binary
  const lower = text.toLowerCase()
  if (!terms.some((t) => lower.includes(t))) continue
  const lines = lower.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    if (terms.some((t) => lines[i].includes(t))) {
      // The term itself is not printed, so the output can be shared.
      console.log(`${file}:${i + 1}`)
      hits++
    }
  }
}

if (hits > 0) {
  console.error(`${hits} line(s) contain a private term`)
  process.exit(1)
}
console.log(`no private terms in ${files.length} tracked files`)
