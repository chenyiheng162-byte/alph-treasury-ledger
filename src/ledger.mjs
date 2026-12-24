export const ALPH = 'ALPH'

const add = (map, key, amount) => map.set(key, (map.get(key) ?? 0n) + amount)

function assets(entry) {
  const list = [[ALPH, BigInt(entry.attoAlphAmount ?? 0)]]
  for (const t of entry.tokens ?? []) list.push([t.id, BigInt(t.amount)])
  return list
}

/**
 * One consolidated row per transaction for a set of owned addresses.
 * kind: in | out | internal | mixed. "mixed" means both sides funded the transaction
 * or a contract changed the amounts, so only the net effect is certain.
 */
export function classify(tx, owned) {
  const net = new Map()
  const external = new Map()
  const senders = new Set()
  let ownInputs = 0
  for (const input of tx.inputs ?? []) {
    if (owned.has(input.address)) {
      ownInputs++
      for (const [id, n] of assets(input)) add(net, id, -n)
    } else senders.add(input.address ?? 'unknown')
  }
  for (const output of tx.outputs ?? []) {
    if (owned.has(output.address)) for (const [id, n] of assets(output)) add(net, id, n)
    else {
      if (!external.has(output.address)) external.set(output.address, new Map())
      for (const [id, n] of assets(output)) add(external.get(output.address), id, n)
    }
  }
  const row = { hash: tx.hash, timestamp: tx.timestamp, net, fee: 0n, payments: [], senders: [...senders] }
  if (ownInputs === 0) return { ...row, kind: 'in' }

  const fee = BigInt(tx.gasAmount) * BigInt(tx.gasPrice)
  const paid = new Map([[ALPH, fee]])
  for (const amounts of external.values()) for (const [id, n] of amounts) add(paid, id, n)
  const balanced = [...new Set([...net.keys(), ...paid.keys()])].every((id) => (net.get(id) ?? 0n) === -(paid.get(id) ?? 0n))
  if (senders.size > 0 || !balanced) return { ...row, kind: 'mixed' }

  for (const [address, amounts] of external) {
    for (const [asset, amount] of amounts) if (amount > 0n) row.payments.push({ address, asset, amount })
  }
  return { ...row, fee, kind: external.size ? 'out' : 'internal' }
}

/** Builds the ledger and compares the replayed balance with what the chain reports. */
export function buildLedger(snapshots) {
  const owned = new Set(snapshots.map((s) => s.address))
  const txs = new Map()
  const chain = new Map([[ALPH, 0n]])
  for (const s of snapshots) {
    for (const tx of s.txs) if (tx.conflicted !== true) txs.set(tx.hash, tx)
    add(chain, ALPH, BigInt(s.balance))
    for (const t of s.tokens) add(chain, t.tokenId, BigInt(t.balance))
  }
  const rows = [...txs.values()]
    .map((tx) => classify(tx, owned))
    .sort((a, b) => a.timestamp - b.timestamp || (a.hash < b.hash ? -1 : 1))
  const replayed = new Map([[ALPH, 0n]])
  for (const row of rows) for (const [id, n] of row.net) add(replayed, id, n)
  const checks = [...new Set([...chain.keys(), ...replayed.keys()])]
    .map((asset) => ({ asset, replayed: replayed.get(asset) ?? 0n, chain: chain.get(asset) ?? 0n }))
    .map((c) => ({ ...c, ok: c.replayed === c.chain }))
  return { rows, checks, reconciled: checks.every((c) => c.ok) }
}

export function monthly(rows) {
  const months = new Map()
  let balance = 0n
  for (const row of rows) {
    const key = new Date(row.timestamp).toISOString().slice(0, 7)
    if (!months.has(key)) months.set(key, { month: key, received: 0n, paid: 0n, mixed: 0n, fees: 0n, payments: 0 })
    const m = months.get(key)
    const net = row.net.get(ALPH) ?? 0n
    if (row.kind === 'in') m.received += net
    else if (row.kind === 'mixed') m.mixed += net
    else {
      m.fees += row.fee
      m.paid += -net - row.fee
      m.payments += new Set(row.payments.map((p) => p.address)).size
    }
    balance += net
    m.closing = balance
  }
  return [...months.values()]
}

const ranked = (totals) => {
  const size = (r) => r.assets.get(ALPH) ?? 0n
  return [...totals.values()].sort((a, b) => (size(a) < size(b) ? 1 : size(a) > size(b) ? -1 : b.last - a.last))
}

function tally(totals, address, timestamp, amounts) {
  const r = totals.get(address) ?? { address, count: 0, assets: new Map() }
  r.count++
  r.last = timestamp
  for (const [asset, amount] of amounts) add(r.assets, asset, amount)
  totals.set(address, r)
}

/** Totals per outside address. A transaction counts once per address, whatever assets it moved. */
export function recipients(rows) {
  const totals = new Map()
  for (const row of rows) {
    const byAddress = new Map()
    for (const p of row.payments) {
      if (!byAddress.has(p.address)) byAddress.set(p.address, [])
      byAddress.get(p.address).push([p.asset, p.amount])
    }
    for (const [address, amounts] of byAddress) tally(totals, address, row.timestamp, amounts)
  }
  return ranked(totals)
}

/** Totals per sender for "in" rows. Transactions with several senders are grouped, not split. */
export function sources(rows) {
  const totals = new Map()
  for (const row of rows) {
    if (row.kind !== 'in') continue
    const address = row.senders.length === 1 ? row.senders[0] : null
    tally(totals, address, row.timestamp, [...row.net].filter(([, n]) => n !== 0n))
  }
  return ranked(totals)
}

/**
 * Where a payout wallet's ALPH came from and how much it sent on. The wallet stays
 * outside the treasury. Money is fungible, so this does not trace individual payments.
 */
export function payoutWallet(snapshot, treasury) {
  const { rows, reconciled } = buildLedger([snapshot])
  const w = { address: snapshot.address, reconciled, balance: BigInt(snapshot.balance), fromTreasury: 0n, fromOthers: 0n, returned: 0n, sentOn: 0n, mixed: 0n, payees: 0, sends: 0 }
  const payees = new Set()
  for (const row of rows) {
    const net = row.net.get(ALPH) ?? 0n
    if (row.kind === 'in') {
      if (row.senders.every((s) => treasury.has(s))) w.fromTreasury += net
      else w.fromOthers += net
    } else if (row.kind === 'mixed') w.mixed += net
    for (const p of row.payments) {
      if (p.asset !== ALPH) continue
      if (treasury.has(p.address)) w.returned += p.amount
      else {
        w.sentOn += p.amount
        w.sends++
        payees.add(p.address)
      }
    }
  }
  w.payees = payees.size
  return w
}
