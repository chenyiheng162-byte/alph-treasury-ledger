export const DEFAULT_BACKEND = 'https://backend.mainnet.alephium.org'
const PAGE = 100
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function client({ backend = DEFAULT_BACKEND, fetchFn = fetch, wait = sleep } = {}) {
  async function get(path) {
    for (let attempt = 0; ; attempt++) {
      let problem
      try {
        const res = await fetchFn(backend + path, { signal: AbortSignal.timeout(30000) })
        if (res.ok) return await res.json()
        problem = new Error(`HTTP ${res.status} for ${path.slice(0, 60)}`)
        if (res.status !== 429 && res.status < 500) throw Object.assign(problem, { fatal: true })
      } catch (e) {
        if (e.fatal) throw e
        problem = e
      }
      if (attempt === 4) throw problem
      await wait(1000 * 2 ** attempt)
    }
  }

  async function paged(path) {
    const all = []
    for (let page = 1; ; page++) {
      const rows = await get(`${path}?page=${page}&limit=${PAGE}`)
      all.push(...rows)
      if (rows.length < PAGE) return all
    }
  }

  /** All data for one address. Retries if a transaction lands while we are paging. */
  async function snapshot(address) {
    const a = encodeURIComponent(address)
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = await get(`/addresses/${a}/total-transactions`)
      const txs = [...new Map((await paged(`/addresses/${a}/transactions`)).map((t) => [t.hash, t])).values()]
      const { balance } = await get(`/addresses/${a}/balance`)
      const tokens = await paged(`/addresses/${a}/tokens-balance`)
      const after = await get(`/addresses/${a}/total-transactions`)
      if (before === after && txs.length === after) return { address, txs, balance, tokens }
    }
    throw new Error(`could not read a consistent history for ${address.slice(0, 12)}…`)
  }

  return { snapshot }
}
