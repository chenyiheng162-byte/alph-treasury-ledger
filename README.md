# alph-treasury-ledger

One reconciled ledger for an Alephium treasury that is spread over several addresses.

The explorer exports one address at a time. A DAO that has changed multisigs or keeps a main vault and a spending vault then sees its own internal transfers as income and spending. This tool merges the addresses, removes internal transfers, separates fees, and checks the result against the chain.

**[Example: Blockflow DAO treasury, September 2023 to December 2026](reports/blockflow-dao/report.md)** ([CSV](reports/blockflow-dao/ledger.csv)). It is unofficial: only the first of its five addresses was published by Alephium. The others are inferred, and the report says how.

## Use

Node 20 or newer. No dependencies, no keys, no wallet: it only reads the public explorer API.

```sh
node src/cli.mjs report config/blockflow-dao.json reports/blockflow-dao
node src/cli.mjs inspect <address> <address>   # m-of-n and number of shared signer keys
npm test
```

`report` writes three files: `report.md`, `ledger.csv` with every digit, and `index.html`, a single page with the addresses and why each is included, monthly totals and a payment list you can filter. [`examples/weekly.yml`](examples/weekly.yml) is a GitHub Actions job that rebuilds the page every Monday and keeps the old one if the balances do not match. It is not active here.

For another treasury, copy the config and change `title` and `addresses`. Optional fields: `purposes` (see below), `payoutWallets` (wallets outside the treasury that pass its money on, shown as totals), `notes`, `labels` (address to name), `tokens` (id to symbol and decimals), `backend`.

## How amounts are decided

| Kind | Meaning |
|---|---|
| `in` | None of the inputs belong to the treasury. The amount is what it gained. |
| `out` | All inputs belong to the treasury, and outputs plus fee equal inputs exactly. Each outside output is a payment. |
| `internal` | Only treasury addresses are involved. The only cost is the fee. |
| `mixed` | Others also funded it, or a contract changed the amounts. Only the net effect is given; no payment is guessed. |

## Purposes

The chain does not say what a payment was for. Someone who knows can add it to the config, by transaction hash, or by `hash:address` when one transaction pays several recipients:

```json
"purposes": {
  "<transaction hash>": { "category": "Grants", "note": "Round 4, milestone 1" }
}
```

The reports then total payments by category. Payments without an entry stay marked as having no purpose supplied. An entry that matches no payment stops the run, so a typo cannot go unnoticed.

## Reconciliation

All arithmetic uses integers. After the replay, ALPH and every token must equal the balance the explorer reports. If not, the report says **NOT RECONCILED** and the command exits with status 1.

## Limits

- It trusts the explorer backend; it does not verify blocks.
- Matching balances do not prove that the address list is complete or that an address belongs to the treasury.
- A recipient is an address. The chain does not show who is behind it or what the payment was for.
- A groupless address must be listed with its group suffix, as the explorer shows it.
- There are no fiat values.

Written with AI assistance. MIT licence.
