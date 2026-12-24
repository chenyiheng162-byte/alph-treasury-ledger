import { describeAddress } from './address.mjs'
import { categories } from './purpose.mjs'
import { ALPH, monthly, recipients, sources } from './ledger.mjs'

export function units(value, decimals) {
  const sign = value < 0n ? '-' : ''
  const s = (value < 0n ? -value : value).toString().padStart(decimals + 1, '0')
  const frac = decimals ? s.slice(-decimals).replace(/0+$/, '') : ''
  return sign + s.slice(0, s.length - decimals) + (frac ? '.' + frac : '')
}

const day = (ts) => new Date(ts).toISOString().slice(0, 10)
export const short = (a) => (a.length > 24 ? `${a.slice(0, 8)}…${a.slice(-6)}` : a)
const cell = (s) => String(s).replace(/\s+/g, ' ').replace(/[\\|<>[\]`*_]/g, '\\$&')

// Rounds down for display only; the CSV keeps every digit.
export const alph = (v) => {
  const [whole, frac = ''] = units(v, 18).split('.')
  return whole.replace(/\B(?=(\d{3})+$)/g, ',') + (frac ? '.' + frac.slice(0, 2).padEnd(2, '0') : '')
}

function csvCell(value) {
  let s = String(value)
  if (/^[=+@\t\r]/.test(s) || /^-(?!\d)/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

const named = (labels, address) => labels[address] ?? ''
export const amountOf = (asset, n, tokens) =>
  asset === ALPH ? [units(n, 18), ALPH] : tokens[asset] ? [units(n, tokens[asset].decimals), tokens[asset].symbol] : [n.toString(), asset]

export function toCsv(ledger, { labels = {}, tokens = {} } = {}) {
  const out = [['date_utc', 'kind', 'amount', 'asset', 'counterparty', 'label', 'fee_alph', 'tx', 'category', 'note']]
  for (const row of ledger.rows) {
    const date = new Date(row.timestamp).toISOString()
    const fee = units(row.fee, 18)
    if (row.kind === 'out') {
      row.payments.forEach((p, i) => out.push([date, 'out', ...amountOf(p.asset, -p.amount, tokens), p.address, named(labels, p.address), i ? '0' : fee, row.hash, p.category ?? '', p.note ?? '']))
    } else if (row.kind === 'internal') {
      out.push([date, 'internal', '0', ALPH, '', '', fee, row.hash, '', ''])
    } else {
      const who = row.senders.join(' ')
      const label = row.senders.map((s) => named(labels, s)).filter(Boolean).join('; ')
      for (const [asset, n] of row.net) if (n !== 0n) out.push([date, row.kind, ...amountOf(asset, n, tokens), who, label, '0', row.hash, '', ''])
    }
  }
  return out.map((r) => r.map(csvCell).join(',')).join('\n') + '\n'
}

export function toMarkdown(ledger, { title, addresses, notes = [], labels = {}, tokens = {}, generatedAt, wallets = [], payoutWallets = [] }) {
  const link = (a) => `[${short(a)}](https://explorer.alephium.org/addresses/${encodeURIComponent(a)})`
  const L = [`# ${cell(title)}`, '', `Generated ${generatedAt}. Times are UTC. Amounts are ALPH unless stated, cut to two decimals; the CSV has full precision.`, '']
  L.push(ledger.reconciled
    ? `**Reconciled:** replaying ${ledger.rows.length} transactions gives exactly the balance the explorer reports.`
    : '**NOT RECONCILED:** the replayed balance differs from the explorer balance. Do not rely on this report.', '')
  L.push('| Asset | Replayed | Explorer | Match |', '|---|--:|--:|---|')
  for (const c of ledger.checks) {
    const [r, symbol] = amountOf(c.asset, c.replayed, tokens)
    L.push(`| ${cell(symbol)} | ${r} | ${amountOf(c.asset, c.chain, tokens)[0]} | ${c.ok ? 'yes' : 'NO'} |`)
  }
  L.push('', '## Addresses included', '', '| Address | Type | Why it is included |', '|---|---|---|')
  for (const a of addresses) {
    const d = describeAddress(a.address)
    L.push(`| ${link(a.address)} | ${d.m ? `${d.m}-of-${d.n} multisig` : d.kind} | ${cell(a.basis ?? '')} |`)
  }
  if (notes.length) L.push('', '## Notes', '', ...notes.map((n) => `- ${cell(n)}`))
  const others = (assets) => [...assets].filter(([id]) => id !== ALPH).map(([id, n]) => cell(amountOf(id, n, tokens).join(' '))).join(', ')
  L.push('', '## By month', '', 'ALPH only. Payments in tokens are in the Recipients table and the CSV.', '', '| Month | Received | Paid out | Payments | Mixed (net) | Fees | Closing balance |', '|---|--:|--:|--:|--:|--:|--:|')
  for (const m of monthly(ledger.rows).reverse()) {
    L.push(`| ${m.month} | ${alph(m.received)} | ${alph(m.paid)} | ${m.payments} | ${alph(m.mixed)} | ${units(m.fees, 18)} | ${alph(m.closing)} |`)
  }
  const kinds = categories(ledger.rows)
  if (kinds.some((c) => c.category !== null)) {
    L.push('', '## By purpose', '', 'Purposes come from the config, not from the chain.', '', '| Purpose | Payments | ALPH |', '|---|--:|--:|')
    for (const c of kinds) L.push(`| ${c.category === null ? 'no purpose supplied' : cell(c.category)} | ${c.payments} | ${alph(c.alph)} |`)
  }
  L.push('', '## Received from', '', '| Sender | Label | Transactions | ALPH | Other assets | Last |', '|---|---|--:|--:|---|---|')
  for (const r of sources(ledger.rows)) {
    L.push(`| ${r.address ? link(r.address) : 'several senders'} | ${cell(named(labels, r.address))} | ${r.count} | ${alph(r.assets.get(ALPH) ?? 0n)} | ${others(r.assets)} | ${day(r.last)} |`)
  }
  if (wallets.length) {
    L.push('', '## Payout wallets', '', 'These wallets are outside the treasury but mostly pass its money on. Totals only; payees are not listed here.', '',
      '| Wallet | From treasury | From others | Sent on | Payees | Sends | Returned | Balance | Why it is listed |', '|---|--:|--:|--:|--:|--:|--:|--:|---|')
    for (const w of wallets) {
      const basis = payoutWallets.find((p) => p.address === w.address)?.basis ?? ''
      L.push(`| ${link(w.address)}${w.reconciled ? '' : ' **NOT RECONCILED**'} | ${alph(w.fromTreasury)} | ${alph(w.fromOthers)} | ${alph(w.sentOn)} | ${w.payees} | ${w.sends} | ${alph(w.returned)} | ${alph(w.balance)} | ${cell(basis)} |`)
    }
  }
  L.push('', '## Recipients', '', '| Recipient | Label | Payments | ALPH | Other assets | Last paid |', '|---|---|--:|--:|---|---|')
  for (const r of recipients(ledger.rows)) {
    L.push(`| ${link(r.address)} | ${cell(named(labels, r.address))} | ${r.count} | ${alph(r.assets.get(ALPH) ?? 0n)} | ${others(r.assets)} | ${day(r.last)} |`)
  }
  return L.join('\n') + '\n'
}
