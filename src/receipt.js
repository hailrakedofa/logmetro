// Decode only known ABI layouts. A matching event is not proof of a token or of state.
const Metro = (() => {
  'use strict';

  const LIMITS = Object.freeze({ bytes: 2 * 1024 * 1024, logs: 2000, movements: 4096 });
  const ZERO = '0x' + '0'.repeat(40);
  const TOPIC = Object.freeze({
    transfer: '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
    single: '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62',
    batch: '0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb'
  });
  const ADDRESS = /^0x[a-f\d]{40}$/i;
  const WORD = /^0x[a-f\d]{64}$/i;
  const INDEX = /^0x(?:0|[a-f1-9][a-f\d]{0,63})$/i;
  const DATA = /^0x(?:[a-f\d]{2})*$/i;
  const match = (value, re) => typeof value === 'string' && re.test(value);
  const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
  const fail = message => { throw new Error(message); };

  // JSON.parse accepts duplicate keys, even differently escaped spellings. Reject
  // them so that two readers cannot silently interpret the same receipt differently.
  function parse(text) {
    if (typeof text !== 'string') fail('Use a UTF-8 JSON file or paste receipt JSON.');
    if (text.length > LIMITS.bytes || new TextEncoder().encode(text).length > LIMITS.bytes) {
      fail('This file exceeds 2 MiB. Use a single smaller receipt.');
    }
    const source = text.replace(/^\uFEFF/, '').trim();
    if (!source) fail('Paste receipt JSON or choose a file first.');
    let value;
    try { value = JSON.parse(source); }
    catch { fail('Invalid JSON. Paste the whole receipt, including its outer braces.'); }
    const stack = [];
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (ch === '{' || ch === '[') {
        if (stack.length >= 48) fail('The JSON is too deeply nested for a receipt.');
        stack.push(ch === '{' ? new Set() : null);
      } else if (ch === '}' || ch === ']') stack.pop();
      else if (ch === '"') {
        const begin = i;
        while (source[++i] !== '"') if (source[i] === '\\') i++;
        let after = i + 1;
        while (/\s/.test(source[after])) after++;
        if (source[after] === ':') {
          const key = JSON.parse(source.slice(begin, i + 1));
          const keys = stack.at(-1);
          if (keys.has(key)) fail('A JSON object has duplicate keys. Use the original receipt.');
          keys.add(key);
        }
      }
    }
    return decode(value);
  }

  function address(topic) {
    if (!/^0x0{24}/i.test(topic)) fail('Indexed address has nonzero padding.');
    return '0x' + topic.slice(-40).toLowerCase();
  }

  function batch(data) {
    // Canonical tuple (uint256[],uint256[]): two offsets, then length + elements
    // for each array with no overlap, gaps or trailing words. Bound before Number().
    const words = (data.length - 2) / 64;
    const at = i => BigInt('0x' + data.slice(2 + i * 64, 66 + i * 64));
    if (!Number.isInteger(words) || words < 4 || at(0) !== 64n) fail('Invalid batch header.');
    const n = at(2);
    if (n > BigInt(LIMITS.movements)) fail('Batch exceeds the 4,096-item limit.');
    const count = Number(n);
    if (words !== 4 + 2 * count || at(1) !== (3n + n) * 32n || at(3 + count) !== n) {
      fail('Batch lengths, offsets or trailing bytes do not match.');
    }
    if (count === 0) fail('Empty batch has no items to map.');
    return Array.from({ length: count }, (_, i) => ({
      tokenId: String(at(3 + i)), quantity: String(at(4 + count + i)),
      item: i + 1, batchSize: count
    }));
  }

  function readLog(log) {
    if (!record(log)) fail('Entry is not a log object.');
    if (log.removed === true) fail('Marked removed by the provider.');
    if (log.removed !== undefined && log.removed !== false) fail('Invalid removed flag.');
    if (log.logIndex !== undefined && log.logIndex !== null && !match(log.logIndex, INDEX)) {
      fail('Invalid logIndex. Expected a hex quantity.');
    }
    if (!match(log.address, ADDRESS)) fail('Invalid emitting contract address.');
    const topics = log.topics;
    if (!Array.isArray(topics) || topics.length === 0) fail('No event signature.');
    if (topics.length > 4 || !topics.every(topic => match(topic, WORD))) fail('Invalid event topics.');
    const sig = topics[0].toLowerCase();
    if (!Object.values(TOPIC).includes(sig)) fail('Not a supported transfer signature.');
    const data = log.data;
    if (!match(data, DATA)) fail('Event data must contain complete hex bytes.');
    const contract = log.address.toLowerCase();
    let layout, event, operator = null, parts;
    if (sig === TOPIC.transfer) {
      event = 'Transfer';
      if (topics.length === 3 && data.length === 66) {
        layout = 'ERC-20';
        parts = [{ tokenId: null, quantity: String(BigInt(data)) }];
      } else if (topics.length === 4 && data.length === 2) {
        layout = 'ERC-721';
        parts = [{ tokenId: String(BigInt(topics[3])), quantity: '1' }];
      } else fail('Transfer does not match an ERC-20 or ERC-721 layout.');
    } else {
      if (topics.length !== 4) fail('Expected operator, sender and recipient topics.');
      operator = address(topics[1]);
      layout = 'ERC-1155';
      if (sig === TOPIC.single) {
        event = 'TransferSingle';
        if (data.length !== 130) fail('TransferSingle needs exactly two words.');
        parts = [{ tokenId: String(BigInt(data.slice(0, 66))), quantity: String(BigInt('0x' + data.slice(66))) }];
      } else {
        event = 'TransferBatch';
        parts = batch(data);
      }
    }
    const start = operator === null ? 1 : 2;
    const from = address(topics[start]), to = address(topics[start + 1]);
    return parts.map(part => ({ layout, event, contract, from, to, operator, ...part }));
  }

  function stationName(i) {
    let name = '';
    do {
      name = String.fromCharCode(65 + i % 26) + name;
      i = Math.floor(i / 26) - 1;
    } while (i >= 0);
    return name;
  }

  function decode(input) {
    if (!record(input) || input.error != null) fail('Use a successful JSON-RPC result or a receipt object.');
    if ('result' in input && 'logs' in input) fail('Ambiguous input: use a receipt or its RPC envelope, not both.');
    const receipt = 'result' in input ? input.result : input;
    if (receipt === null) fail('No receipt yet. The RPC result is null.');
    if (!record(receipt) || !Array.isArray(receipt.logs)) fail('Expected one receipt with a logs array.');
    const { logs, status } = receipt;
    if (logs.length > LIMITS.logs) fail('This receipt exceeds the 2,000-log limit.');
    if (status === 0 || status === '0x0') fail('Receipt status indicates failure. No transfer map was created.');
    if (status !== undefined && status !== 1 && status !== '0x1') fail('Unrecognized receipt status.');
    // Never mix logs attributed to different transactions or blocks.
    const identity = {};
    for (const key of ['transactionHash', 'blockHash']) {
      const hashes = new Set();
      for (const source of [receipt, ...logs.filter(l => record(l) && l.removed !== true)]) {
        if (source[key] == null) continue;
        if (!match(source[key], WORD)) fail('Invalid ' + key + '. Use an unmodified receipt.');
        hashes.add(source[key].toLowerCase());
      }
      if (hashes.size > 1) fail('Mixed ' + key + ' values. Open one receipt at a time.');
      identity[key] = hashes.values().next().value ?? null;
    }
    const seen = new Set(), movements = [], skipped = [];
    let decodedLogs = 0, last = -1n, unindexed = false;
    for (let i = 0; i < logs.length; i++) {
      const log = logs[i];
      const index = match(log?.logIndex, INDEX) ? BigInt(log.logIndex) : null;
      const ref = { entry: i + 1, logIndex: index === null ? null : String(index) };
      if (log?.removed !== true && index !== null) {
        if (seen.has(index)) fail('Duplicate logIndex. Use a single receipt without repeated logs.');
        seen.add(index);
        if (index < last) fail('Log indexes are out of order. Use the original receipt sequence.');
        last = index;
      }
      let pieces;
      try { pieces = readLog(log); }
      catch (error) {
        skipped.push({ ...ref, reason: error.message });
        continue;
      }
      if (index === null) unindexed = true;
      if (movements.length + pieces.length > LIMITS.movements) {
        fail('More than 4,096 movements. No partial map was created.');
      }
      decodedLogs++;
      pieces.forEach(piece => movements.push({ ...ref, ...piece }));
    }
    const endpoints = [...new Set(movements.flatMap(m => [m.from, m.to]))].sort();
    const stations = Object.fromEntries(endpoints.filter(a => a !== ZERO).map((a, i) => [a, stationName(i)]));
    if (endpoints.includes(ZERO)) stations[ZERO] = 'Ø';
    const contracts = Object.fromEntries([...new Set(movements.map(m => m.contract))]
      .sort().map((c, i) => [c, 'T' + (i + 1)]));
    return {
      ...identity, statusReported: status !== undefined, logCount: logs.length,
      decodedLogs, unindexed, stations, contracts, movements, skipped
    };
  }

  // Exact signed deltas per layout, emitting address and token ID. Incoming and
  // outgoing both count a self-transfer. Zero is a boundary, never a wallet here.
  function deltas(movements, endpoint) {
    const totals = new Map();
    for (const m of movements) {
      if (m.from !== endpoint && m.to !== endpoint) continue;
      const key = [m.layout, m.contract, m.tokenId].join(':');
      const row = totals.get(key) ?? { layout: m.layout, contract: m.contract, tokenId: m.tokenId, incoming: 0n, outgoing: 0n };
      if (m.from === endpoint) row.outgoing += BigInt(m.quantity);
      if (m.to === endpoint) row.incoming += BigInt(m.quantity);
      totals.set(key, row);
    }
    return [...totals.values()].map(t => ({
      ...t, incoming: String(t.incoming), outgoing: String(t.outgoing), net: String(t.incoming - t.outgoing)
    }));
  }

  // Bound the number of labels and visible rows, without splitting a movement
  // or silently dropping busy addresses. Preserve encounter order across pages.
  function paginate(movements) {
    const pages = [];
    let active, addresses;
    for (const m of movements) {
      const proposed = new Set([...(addresses ?? []), m.from, m.to]);
      if (!active || active.length === 8 || proposed.size > 6) {
        active = [];
        addresses = new Set();
        pages.push(active);
      }
      addresses.add(m.from);
      addresses.add(m.to);
      active.push(m);
    }
    return pages;
  }

  function ref(m) {
    return (m.logIndex === null ? 'L' + m.entry : '#' + m.logIndex) + (m.item ? '.' + m.item : '');
  }

  // Project only the movements passed by the map's current filters, across pages.
  // Keep the map's aliases and never copy receipt-level metadata or skipped logs.
  function filteredReport(report, movements) {
    const endpoints = new Set(movements.flatMap(m => [m.from, m.to]));
    const emitters = new Set(movements.map(m => m.contract));
    const select = (mapping, allowed) => Object.fromEntries(
      Object.entries(mapping).filter(([key]) => allowed.has(key))
    );
    return {
      decodedLogs: new Set(movements.map(m => m.entry)).size,
      stations: select(report.stations, endpoints),
      contracts: select(report.contracts, emitters),
      movements: movements.slice()
    };
  }

  function notes(report, demo = false, filtered = false) {
    const lines = [
      'Logmetro | ' + (demo ? 'synthetic example' : 'unverified receipt'),
      (filtered ? 'Filtered map (all matching pages).' : 'Full decoded map.')
        + ' Raw units, not balances. Addresses and hashes omitted.',
      'Quantities, token IDs and order may still identify the transaction.',
      filtered ? report.movements.length + (report.movements.length === 1 ? ' matching movement' : ' matching movements')
        + ' from ' + report.decodedLogs + (report.decodedLogs === 1 ? ' log entry.' : ' log entries.')
        + ' Other movements and skipped logs omitted.'
        : report.decodedLogs + '/' + report.logCount + ' logs mapped; ' + report.skipped.length + ' skipped.',
      'A, B, … = endpoints; Ø = zero address; T1, T2, … = emitters; L = entry without an index.',
      ''
    ];
    for (const m of report.movements) {
      const id = m.tokenId === null ? '' : ' ID ' + m.tokenId;
      lines.push(`${ref(m)} | ${m.layout} ${report.contracts[m.contract]}${id} | ${report.stations[m.from]} -> ${report.stations[m.to]} | ${m.quantity} raw`);
    }
    if (!filtered) for (const issue of report.skipped) lines.push(ref(issue) + ' | skipped: ' + issue.reason);
    return lines.join('\n') + '\n';
  }

  return Object.freeze({ LIMITS, ZERO, TOPIC, parse, decode, deltas, paginate, ref, filteredReport, notes });
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Metro;
