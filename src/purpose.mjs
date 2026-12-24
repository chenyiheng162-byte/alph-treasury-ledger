import { ALPH } from './ledger.mjs'

/**
 * Attaches the purposes from the config to the payments. A key is a transaction hash, or
 * "hash:address" when one transaction pays several recipients for different reasons.
 * A key that matches no payment is an error, so a typo cannot pass unnoticed.
 */
export function applyPurposes(rows, purposes = {}) {
  const unused = new Set(Object.keys(purposes))
  for (const row of rows) {
    for (const p of row.payments) {
      const key = [`${row.hash}:${p.address}`, row.hash].find((k) => Object.hasOwn(purposes, k))
      if (!key) continue
      const { category, note = '' } = purposes[key]
      if (typeof category !== 'string' || !category.trim()) throw new Error(`purposes: ${key.slice(0, 12)}… needs a "category"`)
      p.category = category.trim()
      p.note = note
      unused.delete(key)
      if (key !== row.hash) unused.delete(row.hash)
    }
  }
  if (unused.size) throw new Error(`purposes: no payment matches ${[...unused].join(', ')}`)
}

/** ALPH paid per category, largest first. Payments without a supplied purpose stay under null. */
export function categories(rows) {
  const totals = new Map()
  for (const row of rows) {
    for (const p of row.payments) {
      const key = p.category ?? null
      const c = totals.get(key) ?? { category: key, payments: 0, alph: 0n }
      c.payments++
      if (p.asset === ALPH) c.alph += p.amount
      totals.set(key, c)
    }
  }
  return [...totals.values()].sort((a, b) => (a.alph < b.alph ? 1 : a.alph > b.alph ? -1 : 0))
}
