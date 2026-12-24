import { describeAddress } from './address.mjs'
import { ALPH, monthly } from './ledger.mjs'
import { alph, amountOf, short } from './report.mjs'
import { categories } from './purpose.mjs'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const EXPLORER = 'https://explorer.alephium.org'
const NUMERIC = new Set(['Payments', 'ALPH', 'Received', 'Paid out', 'Closing balance', 'Amount', 'From treasury', 'From others', 'Sent on', 'Payees', 'Balance'])
const row = (cells) => `<tr>${cells.join('')}</tr>`
const td = (html, cls) => `<td${cls ? ` class="${cls}"` : ''}>${html}</td>`
const table = (head, rows, id = '') =>
  `<div class="scroll"><table${id}><thead><tr>${head.map((h) => `<th scope="col"${NUMERIC.has(h) ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>\n${rows.join('\n')}\n</tbody></table></div>`

/** One self-contained page: totals, monthly table and a payment list that can be filtered. */
export function toPage(ledger, { title, addresses = [], notes = [], labels = {}, tokens = {}, generatedAt, wallets = [], payoutWallets = [] }) {
  const balance = ledger.checks.find((c) => c.asset === ALPH)?.chain ?? 0n
  const payments = ledger.rows.filter((r) => r.kind === 'out').reverse().flatMap((r) => r.payments.map((p) => ({ ...p, row: r })))
  const months = monthly(ledger.rows).reverse().map((m) =>
    row([td(m.month), td(alph(m.received), 'n'), td(alph(m.paid), 'n'), td(m.payments, 'n'), td(alph(m.closing), 'n')]))
  const kinds = categories(ledger.rows).map((c) =>
    row([td(c.category === null ? 'no purpose supplied' : esc(c.category)), td(c.payments, 'n'), td(alph(c.alph), 'n')]))
  const link = (a) => `<a href="${EXPLORER}/addresses/${encodeURIComponent(a)}">${esc(short(a))}</a>`
  const included = addresses.map((a) => {
    const d = describeAddress(a.address)
    return row([td(link(a.address)), td(esc(d.m ? `${d.m}-of-${d.n} multisig` : d.kind)), td(esc(a.basis ?? ''))])
  })
  const passed = wallets.map((w) => row([
    td(link(w.address) + (w.reconciled ? '' : ' <strong>NOT RECONCILED</strong>')),
    td(alph(w.fromTreasury), 'n'), td(alph(w.fromOthers), 'n'), td(alph(w.sentOn), 'n'), td(w.payees, 'n'), td(alph(w.balance), 'n'),
    td(esc(payoutWallets.find((p) => p.address === w.address)?.basis ?? '')),
  ]))
  const passesOn = new Set(wallets.map((w) => w.address))
  const list = payments.map((p) => {
    const [n, symbol] = amountOf(p.asset, p.amount, tokens)
    return row([
      td(new Date(p.row.timestamp).toISOString().slice(0, 10)),
      td(`${esc(n)} ${esc(short(symbol))}`, 'n'),
      `<td data-find="${esc(p.address)}">${link(p.address)} ${esc(labels[p.address] ?? '')}${passesOn.has(p.address) ? ' (payout wallet)' : ''}</td>`,
      td(esc([p.category, p.note].filter(Boolean).join(': ') || 'not supplied')),
      td(`<a href="${EXPLORER}/transactions/${encodeURIComponent(p.row.hash)}">view</a>`),
    ])
  })
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,sans-serif;max-width:60rem;margin:0 auto;padding:1.5rem 1rem}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:.35rem .6rem;border-bottom:1px solid #8885}
.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.scroll{overflow-x:auto}
.bad{border:2px solid #c22;padding:.6rem}
input{font:inherit;padding:.4rem;width:100%;box-sizing:border-box;margin-bottom:.6rem}
</style></head><body>
<h1>${esc(title)}</h1>
${ledger.reconciled
    ? `<p>Balance <strong>${alph(balance)} ALPH</strong>. Replaying ${ledger.rows.length} transactions gives exactly the balances the explorer reports.</p>`
    : '<p class="bad"><strong>NOT RECONCILED.</strong> The replayed balance differs from the explorer balance. Do not rely on this page.</p>'}
<p>Updated ${esc(generatedAt)} (UTC). <a href="ledger.csv" download>Download CSV</a> with full precision. ALPH totals are cut to two decimals.</p>
${notes.length ? `<ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
${included.length ? `<h2>Addresses included</h2>\n${table(['Address', 'Type', 'Why it is included'], included)}` : ''}
${passed.length ? `<h2>Payout wallets</h2>\n<p>Outside the treasury, but they mostly pass its money on. Totals only.</p>\n${table(['Wallet', 'From treasury', 'From others', 'Sent on', 'Payees', 'Balance', 'Why it is listed'], passed)}` : ''}
<h2>By purpose</h2>
${table(['Purpose', 'Payments', 'ALPH'], kinds)}
<h2>By month</h2>
${table(['Month', 'Received', 'Paid out', 'Payments', 'Closing balance'], months)}
<h2>Payments</h2>
<label for="q">Filter by date, address, amount or purpose</label>
<input id="q" type="search" autocomplete="off">
<p id="count" role="status">${payments.length} payments</p>
${table(['Date', 'Amount', 'Recipient', 'Purpose', 'Transaction'], list, ' id="payments"')}
<script>
const rows = [...document.querySelectorAll('#payments tbody tr')]
  .map((el) => [el, (el.textContent + ' ' + el.querySelector('[data-find]').dataset.find).toLowerCase()])
document.getElementById('q').addEventListener('input', (e) => {
  const q = e.target.value.trim().toLowerCase()
  let shown = 0
  for (const [el, text] of rows) { el.hidden = !text.includes(q); if (!el.hidden) shown++ }
  document.getElementById('count').textContent = shown + ' payments'
})
</script>
</body></html>
`
}
