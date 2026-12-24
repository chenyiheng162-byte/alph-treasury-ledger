import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { base58Decode, describeAddress } from '../src/address.mjs'
import { client } from '../src/api.mjs'
import { ALPH, buildLedger, classify, monthly, payoutWallet, recipients, sources } from '../src/ledger.mjs'
import { toCsv, toMarkdown, units } from '../src/report.mjs'

const E = 10n ** 18n
const io = (address, alph, tokens) => ({ address, attoAlphAmount: (BigInt(alph) * E).toString(), tokens })
const tx = (hash, inputs, outputs, extra = {}) => ({ hash, timestamp: Date.UTC(2026, 0, 5), gasAmount: 1, gasPrice: E.toString(), inputs, outputs, ...extra })
const snap = (address, txs, balance, tokens = []) => ({ address, txs, balance: (BigInt(balance) * E).toString(), tokens })
const config = JSON.parse(readFileSync(new URL('../config/blockflow-dao.json', import.meta.url)))

test('decodes the published multisig and the current vaults', () => {
  const d = config.addresses.map((a) => describeAddress(a.address))
  assert.deepEqual(d.map((x) => `${x.m}/${x.n}`), ['4/6', '4/6', '3/6', '4/8', '3/8'])
  assert.deepEqual([...d[3].keyHashes].sort(), [...d[4].keyHashes].sort())
})

test('rejects malformed addresses', () => {
  assert.throws(() => base58Decode('0OIl'))
  assert.throws(() => describeAddress(''))
  assert.throws(() => describeAddress('14q1KmUVLjKEkRDd7XJeUHvyRKWPZcaYx3Z5bhoVdVo3'), /address/)
  assert.throws(() => describeAddress(config.addresses[0].address.slice(0, -5)))
})

test('payment: change is ignored, fee is separated', () => {
  const row = classify(tx('a', [io('T', 10)], [io('X', 4), io('T', 5)]), new Set(['T']))
  assert.equal(row.kind, 'out')
  assert.equal(row.net.get(ALPH), -5n * E)
  assert.equal(row.fee, E)
  assert.deepEqual(row.payments, [{ address: 'X', asset: ALPH, amount: 4n * E }])
})

test('receipt, internal transfer and mixed transaction', () => {
  const own = new Set(['T', 'U'])
  assert.equal(classify(tx('a', [io('X', 9)], [io('T', 8)]), own).kind, 'in')
  const internal = classify(tx('b', [io('T', 9)], [io('U', 8)]), own)
  assert.equal(internal.kind, 'internal')
  assert.equal(internal.net.get(ALPH), -E)
  assert.equal(classify(tx('c', [io('T', 9), io('X', 5)], [io('U', 8), io('X', 5)]), own).kind, 'mixed')
})

test('a contract that changes amounts is mixed, not a guessed payment', () => {
  const row = classify(tx('a', [io('T', 10)], [io('X', 4), io('T', 2)]), new Set(['T']))
  assert.equal(row.kind, 'mixed')
  assert.deepEqual(row.payments, [])
})

test('internal transfers are counted once and the ledger reconciles', () => {
  const t1 = tx('1', [io('X', 11)], [io('T', 10)])
  const t2 = tx('2', [io('T', 10)], [io('U', 9)], { timestamp: Date.UTC(2026, 1, 1) })
  const t3 = tx('3', [io('U', 9)], [io('P', 3), io('U', 5)], { timestamp: Date.UTC(2026, 1, 2) })
  const ledger = buildLedger([snap('T', [t1, t2], 0), snap('U', [t2, t3], 5)])
  assert.equal(ledger.rows.length, 3)
  assert.ok(ledger.reconciled)
  assert.deepEqual(monthly(ledger.rows).map((m) => [m.month, m.received / E, m.paid / E, m.fees / E, m.closing / E]), [['2026-01', 10n, 0n, 0n, 10n], ['2026-02', 0n, 3n, 2n, 5n]])
  assert.equal(recipients(ledger.rows)[0].assets.get(ALPH), 3n * E)
})

test('token payments and senders appear in the tables', () => {
  const tok = [{ id: 'tok', amount: '700' }]
  const t1 = tx('1', [io('X', 11, tok)], [io('T', 10, tok)])
  const t2 = tx('2', [io('T', 10, tok)], [io('P', 0, tok), io('T', 9)], { timestamp: Date.UTC(2026, 1, 1) })
  const ledger = buildLedger([snap('T', [t1, t2], 9)])
  assert.ok(ledger.reconciled)
  const [p] = recipients(ledger.rows)
  assert.deepEqual([p.address, p.count, p.assets.get('tok')], ['P', 1, 700n])
  assert.equal(sources(ledger.rows)[0].assets.get(ALPH), 10n * E)
  const md = toMarkdown(ledger, { title: 't', addresses: [], tokens: { tok: { symbol: 'USD', decimals: 2 } }, generatedAt: 'now' })
  assert.equal(md.match(/\| 7 USD \|/g).length, 2)
})

test('payout wallet: treasury money, other money and returns are kept apart', () => {
  const txs = [
    tx('1', [io('T', 11)], [io('W', 10)]),
    tx('2', [io('X', 3)], [io('W', 2)]),
    tx('3', [io('W', 12)], [io('P', 4), io('Q', 1), io('W', 6)]),
    tx('4', [io('W', 6)], [io('T', 2), io('W', 3)]),
  ]
  const w = payoutWallet(snap('W', txs, 3), new Set(['T']))
  assert.deepEqual([w.fromTreasury, w.fromOthers, w.sentOn, w.returned, w.balance].map((n) => n / E), [10n, 2n, 5n, 2n, 3n])
  assert.deepEqual([w.payees, w.sends, w.reconciled], [2, 2, true])
  assert.equal(payoutWallet(snap('W', txs, 4), new Set(['T'])).reconciled, false)
})

test('missing history or tokens fail reconciliation', () => {
  const t1 = tx('1', [io('X', 11)], [io('T', 10, [{ id: 'tok', amount: '7' }])])
  assert.equal(buildLedger([snap('T', [t1], 10)]).reconciled, false)
  assert.equal(buildLedger([snap('T', [t1], 12, [{ tokenId: 'tok', balance: '7' }])]).reconciled, false)
  assert.equal(buildLedger([snap('T', [t1], 10, [{ tokenId: 'tok', balance: '7' }])]).reconciled, true)
})

test('exact decimal formatting', () => {
  assert.equal(units(1n, 18), '0.000000000000000001')
  assert.equal(units(-1500000000000000000n, 18), '-1.5')
  assert.equal(units(7n, 0), '7')
})

test('CSV neutralises formulas and Markdown escapes labels', () => {
  const ledger = buildLedger([snap('T', [tx('a', [io('T', 10)], [io('X', 4), io('T', 5)])], 5)])
  assert.match(toCsv(ledger, { labels: { X: '=HYPERLINK("x")' } }), /"'=HYPERLINK\(""x""\)"/)
  const md = toMarkdown(ledger, { title: 'a|b', addresses: config.addresses.slice(0, 1), labels: { X: '<img>|' }, generatedAt: 'now' })
  assert.match(md, /# a\\\|b/)
  assert.ok(!md.includes('<img>'))
  assert.match(md, /NOT RECONCILED/)
})

test('client retries server errors, pages, and refuses a moving history', async () => {
  let calls = 0
  const txs = Array.from({ length: 101 }, (_, i) => ({ hash: String(i) }))
  const reply = (body, status = 200) => ({ ok: status === 200, status, json: async () => body })
  const serve = (total) => async (url) => {
    calls++
    if (calls === 1) return reply({}, 503)
    const u = new URL(url)
    const page = Number(u.searchParams.get('page'))
    if (u.pathname.endsWith('/total-transactions')) return reply(total())
    if (u.pathname.endsWith('/transactions')) return reply(txs.slice((page - 1) * 100, page * 100))
    if (u.pathname.endsWith('/balance')) return reply({ balance: '0' })
    return reply([])
  }
  const wait = async () => {}
  const s = await client({ fetchFn: serve(() => 101), wait }).snapshot('T')
  assert.equal(s.txs.length, 101)
  let n = 101
  await assert.rejects(client({ fetchFn: serve(() => n++), wait }).snapshot('T'), /consistent history/)
  await assert.rejects(client({ fetchFn: async () => reply({}, 404), wait }).snapshot('T'), /HTTP 404/)
})
