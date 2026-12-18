# Decoder contract and verification

## What to load

Use a UTF-8 JSON object with a `logs` array, or wrap that object in a JSON-RPC `result`. The [synthetic fixture](../examples/interchange.json) has the exact shapes. Fields not needed by the reader are ignored.

A log needs a 20-byte `address`, an array of 32-byte `topics`, and byte-string `data`. Use `0x`-prefixed hex strings, including `0x` for empty bytes. Indexed addresses must have 12 zero padding bytes. Optional `logIndex` is a canonical hex quantity, not a decimal number. For absent or null indexes, `L` labels refer to one-based positions in the supplied array. Such rows cannot be checked for duplicate indexes.

The decoder accepts the following **layouts**, not a claim that an emitter implements an entire standard:

| Layout | Indexed fields after the signature | Data | Result |
| --- | --- | --- | --- |
| [ERC-20 Transfer](https://eips.ethereum.org/EIPS/eip-20#transfer-1) | from, to | one uint256 | raw quantity |
| [ERC-721 Transfer](https://eips.ethereum.org/EIPS/eip-721) | from, to, token ID | empty | one unit of that ID |
| [ERC-1155 TransferSingle](https://eips.ethereum.org/EIPS/eip-1155) | operator, from, to | ID, quantity | one row |
| [ERC-1155 TransferBatch](https://eips.ethereum.org/EIPS/eip-1155) | operator, from, to | IDs[], quantities[] | one row per aligned pair |

The first two share a signature. Topic count and data size distinguish them. Batch offsets must match consecutive, non-overlapping canonical [ABI encoding](https://docs.soliditylang.org/en/latest/abi-spec.html#strict-encoding-mode), with equal lengths and no trailing words. Signature topics follow the [event ABI](https://docs.soliditylang.org/en/latest/abi-spec.html#events). No dependency, RPC or ABI registry is queried at runtime.

The map preserves receipt order and duplicates within a valid batch. Distinct entries are not matched into presumed trades. Table aliases are deterministic within a receipt, not persistent identities across files. The screen may abbreviate long quantities and IDs; the inspector and report retain full digits. Each net value is the sum of incoming quantities minus outgoing quantities for that address, event layout, emitting contract and token ID. A self-transfer appears on both sides. Arithmetic uses BigInt, and output numbers carrying on-chain values are decimal strings.

### Reject the input

- Invalid or ambiguous JSON, duplicate object keys, more than 48 levels of nesting, an RPC error or null result.
- A supplied status other than `"0x1"` or `1`. If status is absent, **Receipt details** says so.
- Invalid or conflicting transaction or block hashes among the receipt and non-removed entries. No attempt is made to authenticate those hashes.
- Repeated or decreasing valid non-removed indexes; oversized input, more than 2,000 logs, or a total above 4,096 decoded items. Input limit: 2 MiB.

An import error leaves the previous map unchanged. Cancel or fix the input before treating the displayed result as current.

### Export a subset

If a station, contract/layout or token-ID filter is active, the export dialog defaults to all matching rows across pages. The filtered JSON report uses schema `logmetro/filtered-1`. It preserves the screen's aliases only for endpoints and emitters of included movements, and includes a count of distinct source log entries represented. A filtered ERC-1155 batch may contain only some of its rows: original item numbering and batch size are retained. Block/transaction hashes, receipt-level status and totals, unrelated lookup entries and skipped logs are omitted. Included movement fields are unchanged, including addresses and the operator. TXT omits addresses. Neither format guarantees anonymity: amounts, IDs, source positions and ordering can still identify the transaction.

The **Entire receipt** option keeps the existing `logmetro/1` JSON and unfiltered TXT formats.

### Skip an entry and give a reason

Removed or malformed entries, unsupported signatures, noncanonical event layouts, and empty or individually oversized batches are listed as skipped. They do not affect totals. Some receipts have no supported token events; that is not evidence that nothing changed.

## Reproduce the checks

Run from the repository root with Node.js 20 or newer:

```sh
node tools/build.cjs --check
node --test tests/receipt.test.cjs
```

For the independent encoder comparison, responsive layouts and automated accessibility checks, install **test-only** tools locally:

```sh
npm install --no-save --package-lock=false ethers@6.15.0 playwright@1.58.2 axe-core@4.11.1
npx playwright install chromium
node tests/reference.cjs
node tests/browser.cjs
```

To test another copy, pass its path to `node tests/browser.cjs`. Set `BROWSER_PATH` to an existing Chromium executable to use it instead of Playwright's browser. `SCREENSHOT_PATH` writes the default map screenshot. These are local developer options, not app requirements.

### Checks run for the initial version

- 26 unit tests, including exact uint256 arithmetic, wrong receipt identity, removal flags, malformed offsets, repeated IDs, zero/self transfers, pagination and limits.
- 512 deterministic logs encoded with ethers 6.15.0 across four layouts. All 1,380 decoded movement objects matched independently prepared values.
- 161 assertions on the actual offline HTML in headless Chromium 158.0.8127.0. These include 62 layout checks at widths between 320 and 1,920 pixels, 16 axe scans, paste/file/drop, playback, pagination, exports, address filters, ID tracing and simulated touch. No external requests were observed.

These are synthetic inputs and automated checks, not a security audit, real-chain validation, or a guarantee of assistive technology support. Physical phones, Safari and Firefox were not tested.
