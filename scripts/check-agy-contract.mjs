#!/usr/bin/env node
// Zero-quota developer self-check for Antigravity Desktop's agy Core CLI/ACP contracts.
// Bundles src/main/agy/contract-self-check.ts in memory with Vite so no prior build is needed.
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const entry = resolve(root, 'src/main/agy/contract-self-check.ts')

const bundled = await build({
  configFile: false,
  logLevel: 'silent',
  build: {
    ssr: entry,
    write: false,
    target: 'node24',
    rolldownOptions: {
      output: { format: 'es', codeSplitting: false }
    }
  }
})

const outputs = Array.isArray(bundled) ? bundled : [bundled]
const chunk = outputs.flatMap((o) => o.output ?? []).find((a) => a.type === 'chunk')
if (!chunk) {
  console.error('Failed to bundle contract self-check runner')
  process.exit(1)
}

const url = 'data:text/javascript;base64,' + Buffer.from(chunk.code, 'utf8').toString('base64')
const { runContractSelfCheck, formatContractReport } = await import(url)

const report = await runContractSelfCheck()
console.log(formatContractReport(report))
process.exitCode = report.exitCode
