// Independent ABI encoder. No RPC provider or wallet is instantiated.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { Interface, version } = require(process.env.ETHERS_PATH || 'ethers');
const Metro = require('../src/receipt');

const fixtures = [
  ['ERC-20', 'Transfer(address indexed source, address indexed dest, uint256 quantity)'],
  ['ERC-721', 'Transfer(address indexed source, address indexed dest, uint256 indexed tokenId)'],
  ['ERC-1155', 'TransferSingle(address indexed operator, address indexed source, address indexed dest, uint256 tokenId, uint256 quantity)'],
  ['ERC-1155', 'TransferBatch(address indexed operator, address indexed source, address indexed dest, uint256[] ids, uint256[] amounts)']
];
let seed = 0, items = 0, cases = 0;
const bytes = () => createHash('sha256').update('logmetro/test/' + seed++).digest('hex');
const addr = () => '0x' + bytes().slice(-40);
const uint = i => i === 0 ? 0n : i === 1 ? 2n ** 256n - 1n : BigInt('0x' + bytes());

for (const [kind, [layout, signature]] of fixtures.entries()) {
  const iface = new Interface(['event ' + signature]);
  const event = iface.fragments[0];
  for (let i = 0; i < 128; i++) {
    const contract = addr(), operator = kind >= 2 ? addr() : null;
    const from = i % 12 === 1 ? Metro.ZERO : addr();
    const to = i % 12 === 2 ? Metro.ZERO : i % 12 === 3 ? from : addr();
    const n = kind === 3 ? 1 + (i % 15) : 1;
    const ids = Array.from({ length:n }, (_, j) => uint(i + j));
    const amounts = Array.from({ length:n }, (_, j) => uint(i + j));
    const args = [
      [from,to,amounts[0]], [from,to,ids[0]], [operator,from,to,ids[0],amounts[0]], [operator,from,to,ids,amounts]
    ][kind];
    const log = { address:contract, logIndex:'0x5', ...iface.encodeEventLog(event, args) };
    const report = Metro.parse(JSON.stringify({ result:{ logs:[log] } }));
    assert.deepEqual(report.skipped, []);
    assert.equal(report.movements.length, n);
    const actual = report.movements;
    const expected = Array.from({ length:n }, (_, j) => ({
      entry:1, logIndex:'5', layout, event:event.name, contract, from, to, operator,
      tokenId:kind === 0 ? null : String(ids[j]),
      quantity:kind === 1 ? '1' : String(amounts[j]),
      ...(kind === 3 ? { item:j + 1, batchSize:n } : {})
    }));
    assert.deepEqual(actual, expected);
    cases++;
    items += n;
  }
}
console.log(`ethers ${version} encoded ${cases} logs. All ${items} movements matched exactly.`);
