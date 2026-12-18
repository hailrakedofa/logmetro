const { test } = require('node:test');
const assert = require('node:assert/strict');
const Metro = require('../src/receipt');
const sample = require('../examples/interchange.json');
const example = () => structuredClone(sample.result);
const entry = (index = 0) => example().logs[index];
const report = (...logs) => Metro.decode({ logs });
const data = n => BigInt(n).toString(16).padStart(64, '0');
const word = n => '0x' + data(n);
const addr = n => '0x' + data(n).slice(-40);
const MAX = 2n ** 256n - 1n;
const indexed = (index, from = 1, to = 2) => ({
  logIndex: '0x' + index.toString(16), address: addr(999),
  topics: [Metro.TOPIC.transfer, word(from), word(to)], data: word(index)
});
const skip = (log, expected) => {
  const r = report(log);
  assert.equal(r.movements.length, 0);
  assert.equal(r.skipped.length, 1);
  assert.match(r.skipped[0].reason, expected);
};
const replaceWord = (log, at, value) => {
  const offset = 2 + 64 * at;
  log.data = log.data.slice(0, offset) + data(value) + log.data.slice(offset + 64);
  return log;
};

test('example produces eight movements from seven matching logs, one unrelated log', () => {
  const r = Metro.decode(sample);
  assert.deepEqual([r.logCount, r.decodedLogs, r.movements.length], [8,7,8]);
  assert.equal(r.skipped[0].logIndex, '32');
  assert.deepEqual(r.movements.map(Metro.ref), ['#29','#30','#31','#33','#34','#35.1','#35.2','#36']);
  assert.deepEqual(Object.values(r.stations), ['A','B','C','D','E']);
  assert.deepEqual(Object.values(r.contracts), ['T1','T2','T3']);
});

test('UTF-8 BOM, Unicode whitespace around JSON and RPC envelopes match a bare receipt', () => {
  assert.deepEqual(Metro.parse('\uFEFF  ' + JSON.stringify(sample) + '\n'), Metro.decode(example()));
});

test('invalid JSON does not echo the original input', () => {
  assert.throws(() => Metro.parse(''), /Paste receipt/);
  assert.throws(() => Metro.parse('{not-for-export'), e => /Invalid JSON/.test(e.message) && !e.message.includes('not-for-export'));
  assert.throws(() => Metro.parse(42), /UTF-8/);
});

test('refuses ambiguity, null results, error envelopes and lists of unrelated logs', () => {
  for (const input of [null, [], 0, '0x123', { logs:{} }, { error:{}, result:example() }, { result:example(), logs:[] }]) {
    assert.throws(() => Metro.decode(input));
  }
  assert.throws(() => Metro.decode({ result:null }), /null/);
  assert.equal(Metro.decode({ logs:[] }).movements.length, 0);
});

test('duplicate or escaped object keys cannot silently overwrite earlier data', () => {
  assert.throws(() => Metro.parse('{"logs":[],"\\u006cogs":[]}'), /duplicate/);
  assert.throws(() => Metro.parse('{"logs":[{"a":0,"a":1}]}'), /duplicate/);
  assert.throws(() => Metro.parse('{"__proto__":null,"__proto__":{},"logs":[]}'), /duplicate/);
  const misc = { text:'"}\\"[:{}{}', keys:[{ a:1 }, { a:2 }], logs:[] };
  assert.equal(Metro.parse(JSON.stringify(misc)).logCount, 0);
});

test('bounds byte length, JSON nesting and log count before rendering', () => {
  assert.throws(() => Metro.parse(' '.repeat(Metro.LIMITS.bytes + 1)), /2 MiB/);
  assert.throws(() => Metro.parse('€'.repeat(700000)), /2 MiB/);
  assert.throws(() => Metro.parse('['.repeat(49) + ']'.repeat(49)), /deeply nested/);
  assert.throws(() => Metro.decode({ logs:Array(2001).fill(null) }), /2,000/);
  assert.equal(Metro.decode({ logs:Array(2000).fill(null) }).skipped.length, 2000);
});

test('failed or ambiguous status does not create a misleading map', () => {
  for (const status of [0,'0x0',null,'success',true,2]) assert.throws(() => Metro.decode({ ...example(), status }), /status/);
  assert.equal(Metro.decode({ logs:[], status:1 }).statusReported, true);
  assert.equal(report(entry()).statusReported, false);
});

test('transaction and block hashes cannot be mixed, including across logs', () => {
  for (const key of ['transactionHash','blockHash']) {
    assert.throws(() => Metro.decode({ logs:[{ ...entry(), [key]:word(1) }], [key]:word(2) }), /Mixed/);
    assert.throws(() => report({ ...entry(), [key]:word(1) }, { ...entry(1), [key]:word(2) }), /Mixed/);
    assert.throws(() => Metro.decode({ logs:[], [key]:'0x1' }), /Invalid/);
    const r = report({ ...entry(), [key]:word(14).toUpperCase() }, { ...entry(1), [key]:word(14) });
    assert.equal(r[key], word(14));
  }
});

test('duplicate and out-of-order log indexes are rejected without sorting away the problem', () => {
  assert.throws(() => report(indexed(2), indexed(2)), /Duplicate/);
  assert.throws(() => report(indexed(2), indexed(0)), /order/);
  skip({ ...entry(), logIndex:'0x00' }, /logIndex/);
  skip({ ...entry(), logIndex:1 }, /logIndex/);
});

test('missing indexes use source positions, never fabricated chain indexes', () => {
  const r = report(null, { ...entry(), logIndex:undefined }, { ...entry(1), logIndex:null });
  assert.equal(r.unindexed, true);
  assert.deepEqual(r.movements.map(Metro.ref), ['L2','L3']);
  assert.equal(Metro.ref(r.skipped[0]), 'L1');
});

test('removed events are reported but do not count, even alongside replacement logs', () => {
  const r = report({ ...entry(), removed:true, blockHash:word(3) }, { ...entry(), blockHash:word(2) });
  assert.equal(r.movements.length, 1);
  assert.match(r.skipped[0].reason, /removed/);
  assert.equal(r.blockHash, word(2));
  skip({ ...entry(), removed:'false' }, /flag/);
});

test('transfer signature is disambiguated by indexed topics and data shape', () => {
  const [fungible,nft] = report(entry(), entry(5)).movements;
  assert.deepEqual([fungible.layout,fungible.tokenId,fungible.quantity], ['ERC-20',null,'2400']);
  assert.deepEqual([nft.layout,nft.tokenId,nft.quantity], ['ERC-721','42','1']);
  skip({ ...entry(5), data:word(0) }, /layout/);
  skip({ ...entry(), data:'0x' }, /layout/);
});

test('uint256 maximums and zeroes remain lossless decimal strings', () => {
  const r = report({ ...indexed(0), data:word(MAX) }, indexed(1), { ...indexed(2), data:word(0) });
  assert.deepEqual(r.movements.map(m => m.quantity), [String(MAX),'1','0']);
  const totals = Metro.deltas(r.movements, addr(2));
  assert.equal(totals[0].net, String(MAX + 1n));
  assert.equal(Metro.deltas(r.movements, addr(1))[0].net, String(-(MAX + 1n)));
  assert.equal(JSON.parse(JSON.stringify(r)).movements[0].quantity, String(MAX));
});

test('zero endpoint is not assigned an ordinary address alias', () => {
  const r = report(indexed(1,0,1), indexed(2,1,0));
  assert.equal(r.stations[Metro.ZERO], 'Ø');
  assert.equal(r.stations[addr(1)], 'A');
});

test('self-transfers count in and out but net to zero', () => {
  const r = report(indexed(500,2,2));
  const [total] = Metro.deltas(r.movements, addr(2));
  assert.deepEqual([total.incoming,total.outgoing,total.net], ['500','500','0']);
  assert.deepEqual(Metro.deltas(r.movements, addr(3)), []);
});

test('mixed casing is normalized without losing address digits', () => {
  const log = indexed(1, 0xaef, 0xaff);
  log.address = log.address.toUpperCase();
  log.topics = log.topics.map(s => s.toUpperCase());
  const [m] = report(log).movements;
  assert.equal(m.contract, addr(999));
  assert.equal(m.from, addr(0xaef));
  assert.equal(m.to, addr(0xaff));
});

test('malformed addresses, topics and odd-length data are visible skips', () => {
  skip({ ...entry(), address:'0x1' }, /address/);
  skip({ ...entry(), topics:[] }, /signature/);
  skip({ ...entry(), topics:[word(0),word(1),'0x123'] }, /topics/);
  skip({ ...entry(), topics:Array(5).fill(word(1)) }, /topics/);
  skip({ ...entry(), topics:[Metro.TOPIC.transfer,word(1n << 160n),word(2)] }, /padding/);
  skip({ ...entry(), data:'0xf' }, /bytes/);
  skip({ ...entry(), data:'0xzz' }, /bytes/);
  skip({ ...entry(), data:42 }, /bytes/);
  skip(entry(3), /signature/);
  skip(null, /object/);
});

test('ERC-1155 single transfer retains the operator, token ID and raw amount', () => {
  const [m] = report(entry(7)).movements;
  assert.deepEqual([m.event,m.tokenId,m.quantity], ['TransferSingle','7','1']);
  assert.equal(m.operator, m.from);
  const log = entry(7);
  skip({ ...log, data:word(1) }, /two words/);
  skip({ ...log, topics:log.topics.slice(0,3) }, /operator/);
});

test('ERC-1155 batch expands in order and retains duplicate IDs and zero amounts', () => {
  const log = replaceWord(replaceWord(entry(6),4,7),7,0);
  const r = report(log);
  assert.deepEqual(r.movements.map(m => [m.tokenId,m.quantity,m.item,m.batchSize]),
    [['7','3',1,2],['7','0',2,2]]);
  assert.equal(Metro.deltas(r.movements, r.movements[0].to).length, 1);
});

test('rejects noncanonical batch offsets, lengths, overlap, padding and empty arrays', () => {
  for (const [at,value] of [[0,0],[0,96],[1,64],[1,161],[2,0],[2,MAX],[5,1],[5,MAX]]) {
    skip(replaceWord(entry(6),at,value), /batch/i);
  }
  skip({ ...entry(6), data:entry(6).data + data(0) }, /Batch/);
  skip({ ...entry(6), data:entry(6).data.slice(0,-2) }, /batch/);
  skip({ ...entry(6), data:'0x' + [64,96,0,0].map(data).join('') }, /Empty/);
});

test('caps expanded rows atomically and accepts exactly 4,096 items', () => {
  const n = 4096;
  const bulk = { ...entry(6), data:'0x' + data(64) + data((3+n)*32) + (data(n) + data(1).repeat(n)).repeat(2) };
  assert.equal(report(bulk).movements.length, 4096);
  assert.throws(() => report(bulk, entry(7)), /4,096/);
});

test('station C answers the example question without claiming a wallet balance', () => {
  const r = Metro.decode(example());
  const c = Object.keys(r.stations).find(k => r.stations[k] === 'C');
  const [row] = Metro.deltas(r.movements,c);
  assert.deepEqual([row.incoming,row.outgoing,row.net], ['2400','2350','50']);
});

test('totals separate layout, contract and token ID even for the same endpoint', () => {
  const token = entry(0).address;
  const r = report(entry(0), { ...entry(5), address:token }, { ...entry(6), address:token }, entry(7));
  const a = Object.keys(r.stations)[0];
  assert.deepEqual(Metro.deltas(r.movements,a).map(t => t.net), ['-2400','1','3','5','-1']);
});

test('pagination bounds columns and rows while preserving all 2,000 transfers', () => {
  const r = report(...Array.from({ length:2000 }, (_,i) => indexed(i,i*2+1,i*2+2)));
  const pages = Metro.paginate(r.movements);
  assert.equal(r.stations[addr(27)], 'AA');
  assert.equal(r.stations[addr(703)], 'AAA');
  assert.equal(new Set(Object.values(r.stations)).size, 4000);
  assert.ok(pages.every(page => page.length <= 8 && new Set(page.flatMap(m => [m.from,m.to])).size <= 6));
  assert.deepEqual(pages.flat(), r.movements);
  assert.deepEqual(Metro.paginate([]), []);
});

test('a repeated pair is split every eight rows', () => {
  const r = report(...Array.from({ length:17 }, (_,i) => indexed(i)));
  assert.deepEqual(Metro.paginate(r.movements).map(p => p.length), [8,8,1]);
});

test('notes omit hashes, addresses, provider errors and unrelated text', () => {
  const r = Metro.decode({ ...example(), transactionHash:word(123), unknown:'not-for-export' });
  const text = Metro.notes(r,true);
  assert.match(text, /#29 .* A -> C .*2400 raw/);
  assert.match(text, /#32 .*skipped/);
  assert.doesNotMatch(text, /0x|not-for-export/);
  assert.doesNotMatch(JSON.stringify(r), /not-for-export/);
  assert.match(text, /may still identify/);
});

test('filtered report retains displayed aliases and only included rows', () => {
  const r = Metro.decode({ ...example(), transactionHash:word(99), blockHash:word(100) });
  const chosen = r.movements.filter(m => m.layout === 'ERC-1155' && m.tokenId === '7');
  const filtered = Metro.filteredReport(r, chosen);
  assert.deepEqual(Object.keys(filtered), ['decodedLogs', 'stations', 'contracts', 'movements']);
  assert.deepEqual(filtered.movements.map(Metro.ref), ['#35.1', '#36']);
  assert.equal(filtered.movements[0].batchSize, 2);
  assert.equal(filtered.decodedLogs, 2);
  assert.deepEqual(filtered.contracts, {[chosen[0].contract]:r.contracts[chosen[0].contract]});
  const endpoints = [...new Set(chosen.flatMap(m => [m.from, m.to]))];
  assert.deepEqual(filtered.stations, Object.fromEntries(endpoints.map(a => [a, r.stations[a]])));
  assert.ok(endpoints.length < Object.keys(r.stations).length);
  assert.equal(filtered.movements[0].operator, chosen[0].operator);
  assert.equal(r.movements.length, 8);
  assert.equal(r.skipped.length, 1);
});

test('several included batch items count as one source entry', () => {
  const r = Metro.decode(sample);
  const rows = r.movements.filter(m => m.event === 'TransferBatch');
  const filtered = Metro.filteredReport(r, rows);
  assert.equal(filtered.decodedLogs, 1);
  assert.deepEqual(filtered.movements.map(Metro.ref), ['#35.1', '#35.2']);
  assert.deepEqual(Metro.filteredReport(r, []), { decodedLogs:0, stations:{}, contracts:{}, movements:[] });
});

test('filtered notes retain labels and omit skipped or nonmatching movements', () => {
  const r = Metro.decode({ ...example(), transactionHash:word(99) });
  const chosen = r.movements.filter(m => m.logIndex === '29' || m.logIndex === '30');
  const notes = Metro.notes(Metro.filteredReport(r, chosen), false, true);
  assert.match(notes, /Filtered map \(all matching pages\)/);
  assert.match(notes, /#29 .* A -> C .*2400 raw/);
  assert.match(notes, /#30 .* C -> B .*2350 raw/);
  assert.doesNotMatch(notes, /0x|#31|#32|#35/);
});
