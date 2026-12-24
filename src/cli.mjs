#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describeAddress } from './address.mjs'
import { client } from './api.mjs'
import { buildLedger } from './ledger.mjs'
import { short, toCsv, toMarkdown } from './report.mjs'

const USAGE = `usage:
  alph-treasury-ledger report <config.json> <output-dir>
  alph-treasury-ledger inspect <address> [<address> …]   show m-of-n and shared signer keys`

async function report(configPath, outDir) {
  const config = JSON.parse(await readFile(configPath, 'utf8'))
  if (!config.title || !Array.isArray(config.addresses) || !config.addresses.length) throw new Error('config needs "title" and "addresses"')
  for (const a of config.addresses) describeAddress(a.address)
  const api = client({ backend: config.backend })
  const snapshots = []
  for (const { address } of config.addresses) snapshots.push(await api.snapshot(address))
  const ledger = buildLedger(snapshots)
  const options = { ...config, generatedAt: new Date().toISOString().slice(0, 16) + 'Z' }
  await mkdir(outDir, { recursive: true })
  await writeFile(join(outDir, 'report.md'), toMarkdown(ledger, options))
  await writeFile(join(outDir, 'ledger.csv'), toCsv(ledger, options))
  console.log(`${ledger.rows.length} transactions, ${ledger.reconciled ? 'reconciled' : 'NOT RECONCILED'}`)
  if (!ledger.reconciled) process.exitCode = 1
}

function inspect(addresses) {
  const all = addresses.map((address) => ({ address, ...describeAddress(address) }))
  for (const a of all) console.log(short(a.address), a.m ? `${a.m}-of-${a.n} multisig` : a.kind)
  const multisigs = all.filter((a) => a.m)
  for (let i = 0; i < multisigs.length; i++) {
    for (let j = i + 1; j < multisigs.length; j++) {
      const shared = multisigs[i].keyHashes.filter((k) => multisigs[j].keyHashes.includes(k)).length
      console.log(`${short(multisigs[i].address)} and ${short(multisigs[j].address)} share ${shared} signer key(s)`)
    }
  }
}

const [command, ...args] = process.argv.slice(2)
try {
  if (command === 'report' && args.length === 2) await report(...args)
  else if (command === 'inspect' && args.length) inspect(args)
  else {
    console.error(USAGE)
    process.exitCode = 2
  }
} catch (e) {
  console.error(`error: ${e.message}`)
  process.exitCode = 1
}
