# Logmetro

**Decode Ethereum receipt logs offline.** Paste one JSON receipt and follow ERC-20, ERC-721 and ERC-1155 transfers as a transit map. No wallet, RPC connection, account or install.

[**Get Logmetro.html**](https://github.com/hailrakedofa/logmetro/blob/main/Logmetro.html) · [Example receipt](examples/interchange.json) · [Format and tests](docs/verification.md)

In the example, **2,400** raw units enter station C. Only **2,350** leave. Select **Trace C** to see the **+50** difference without adding up log entries by hand.

![Logmetro showing eight transfer items, five address stations and a selected 2,400-unit transfer in a synthetic Ethereum receipt](docs/map.png)

## Quick start

1. Open [Logmetro.html on GitHub](https://github.com/hailrakedofa/logmetro/blob/main/Logmetro.html), choose **Download raw file**, then open the saved `.html` in a current desktop browser. The GitHub code viewer does not run the app.
2. Select **Trace C**, then **Reset filters**. Select **#35.1 → Follow ID 7** to isolate two ERC-1155 movements on the same contract. Select **A** to see 3 in, 1 out, **+2**.
3. Choose **Open receipt** and paste a single `eth_getTransactionReceipt` response, or drop its UTF-8 JSON file onto the page. A bare result object with a `logs` array also works. A transaction hash alone does not.

The example is built in. You can disconnect before opening the file. Only the HTML is required.

## What the map tells you

- **Debug an integration.** Follow arrows from hollow to filled stations. Step through transfers or press play. Each station letter is one sender or recipient. Each T label is an emitting address within this receipt.
- **Check a batch.** The ERC-1155 batch decoder pairs IDs with quantities in order. `#35.2` means the second item of log 35. The [sample](examples/interchange.json) has eight logs: seven decode to eight movements, and one unrelated event is listed under **1 skipped**.
- **Investigate a support ticket.** Search for an address, then narrow by contract or follow a single token ID. Raw deltas stay separate by layout, contract and ID. Select a row for full addresses, exact integers and the ERC-1155 operator.
- **Export a trace or the entire report.** With a filter active, export defaults to **Filtered rows** across all matching pages. This leaves out non-matching movements and skipped logs; filtered JSON also omits receipt hashes. Choose **Entire receipt** for the full report and skip reasons. TXT uses local station and token labels instead of addresses. Filtered JSON still includes addresses and exact values for matching rows. Neither format is an input receipt.

## Limits and privacy

An event is a statement from a contract, **not proof of a balance change**. A matching signature and layout do not prove contract identity, receipt authenticity, completeness or finality. Logmetro does not inspect native ETH transfers, gas, internal calls, approvals, prices or decimal metadata. Quantities are raw integers. Ø marks the zero address.

The app does not send requests or save a history. Never paste credentials or keys. Exported files stay on your device. Even address-free notes can be identifiable from order, amounts and token IDs. Review any export before sharing it.

Input caps: 2 MiB, 2,000 logs and 4,096 decoded movements. Read the [decoder contract and verification steps](docs/verification.md) for malformed records, missing indexes and the exact accepted shapes.

## Build and test

Node.js 20+; no packages needed for the build or unit tests.

```sh
node tools/build.cjs
node tools/build.cjs --check
node --test tests/receipt.test.cjs
```

The checked-in HTML bundles the local sources, the synthetic example and a content security policy with script and style hashes. [Optional browser and reference tests](docs/verification.md#reproduce-the-checks) exercise the file itself and compare the event layouts with ethers.

## Share

> Logmetro turns a single Ethereum receipt into an offline transfer map. Follow an address or token ID, inspect an ERC-1155 batch and export route notes without connecting a wallet. https://github.com/hailrakedofa/logmetro
