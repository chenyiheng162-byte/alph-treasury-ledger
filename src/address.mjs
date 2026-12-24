const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

export function base58Decode(text) {
  if (typeof text !== 'string' || text === '') throw new Error('empty address')
  let n = 0n
  for (const c of text) {
    const i = ALPHABET.indexOf(c)
    if (i < 0) throw new Error(`invalid base58 character ${JSON.stringify(c)}`)
    n = n * 58n + BigInt(i)
  }
  let hex = n === 0n ? '' : n.toString(16)
  if (hex.length % 2) hex = '0' + hex
  const zeros = text.match(/^1*/)[0].length
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex, 'hex')])
}

// Alephium compact signed integer; script sizes only need the 1- and 2-byte forms.
function compactInt(bytes, at) {
  const first = bytes[at]
  if (first === undefined) throw new Error('truncated address')
  if (first < 0x20) return [first, at + 1]
  if (first >= 0x40 && first < 0x60) {
    if (bytes[at + 1] === undefined) throw new Error('truncated address')
    return [((first & 0x3f) << 8) | bytes[at + 1], at + 2]
  }
  throw new Error('unsupported integer in address')
}

/** Describes an address; multisig (P2MPKH) addresses expose their m-of-n and key hashes. */
export function describeAddress(address) {
  const bytes = base58Decode(address.split(':')[0])
  const kind = { 0: 'P2PKH', 1: 'P2MPKH', 2: 'P2SH', 3: 'P2C', 4: 'P2PK', 5: 'P2HMPK' }[bytes[0]]
  if (!kind) throw new Error('unknown address type')
  if (bytes[0] !== 1 && bytes[0] < 4 && bytes.length !== 33) throw new Error('wrong address length')
  if (kind !== 'P2MPKH') return { kind }
  let [n, at] = compactInt(bytes, 1)
  const keyHashes = []
  for (let i = 0; i < n; i++, at += 32) {
    if (at + 32 > bytes.length) throw new Error('truncated address')
    keyHashes.push(bytes.subarray(at, at + 32).toString('hex'))
  }
  const [m, end] = compactInt(bytes, at)
  if (end !== bytes.length || m < 1 || m > n) throw new Error('malformed multisig address')
  return { kind, m, n, keyHashes }
}
