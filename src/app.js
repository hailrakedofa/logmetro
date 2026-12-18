(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const svgNS = 'http://www.w3.org/2000/svg';
  const display = new Intl.NumberFormat('en-US');
  const number = value => display.format(BigInt(value));
  const short = (s, max = 10) => String(s).length > max
    ? String(s).slice(0, max - 4) + '…' + String(s).slice(-3) : String(s);
  const digits = n => String(n).padStart(2, '0');
  const label = m => m.layout + ':' + m.contract;
  const colorClass = m => 'l' + m.layout.slice(4);
  const plural = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's');
  const state = { report:null, demo:false, endpoint:null, token:'', focusId:null, list:[], pages:[], page:0, cursor:0 };
  let timer, messageTimer, fileEpoch = 0;

  function node(tag, cls, text) {
    const element = document.createElement(tag);
    if (cls) element.className = cls;
    if (text != null) element.textContent = text;
    return element;
  }

  function vector(tag, attributes = {}) {
    const element = document.createElementNS(svgNS, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  }

  function icon(name) {
    const svg = vector('svg', { class:'icon', 'aria-hidden':'true' });
    svg.append(vector('use', { href:'#i-' + name }));
    return svg;
  }

  function button(text, action, cls = '') {
    const control = node('button', cls, text);
    control.addEventListener('click', action);
    return control;
  }

  function roundel(address) {
    const name = state.report.stations[address];
    return node('span', 'roundel' + (name.length > 2 ? ' long' : ''), name);
  }

  function tag(m, text = m.layout) {
    const chip = node('span', 'layoutTag ' + colorClass(m));
    chip.append(node('span', 'mark'), text);
    return chip;
  }

  function announce(text) {
    clearTimeout(messageTimer);
    $('notice').textContent = text;
    messageTimer = setTimeout(() => { $('notice').textContent = ''; }, 2500);
  }

  function copyField(title, text, endpoint, connected = false) {
    const entry = node('div', 'entry' + (connected ? ' connected' : ''));
    if (endpoint) {
      const station = button(state.report.stations[endpoint], () => trace(endpoint, true), 'roundel');
      if (station.textContent.length > 2) station.classList.add('long');
      station.title = 'Trace station ' + station.textContent;
      station.setAttribute('aria-label', station.title);
      entry.append(station);
    }
    const field = node('div', 'addressText');
    const value = node('code', /^0x[a-f0-9]{40}$/.test(text) ? 'hex' : '', text);
    field.append(node('span', 'label', title), value);
    const copy = button('', async () => {
      try {
        await navigator.clipboard.writeText(text);
        announce('Copied ' + title.toLowerCase() + '.');
      } catch {
        const range = document.createRange();
        range.selectNodeContents(value);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        announce('Text selected. Use your device’s Copy command.');
      }
    }, 'copy');
    copy.setAttribute('aria-label', 'Copy ' + title.toLowerCase());
    copy.title = copy.getAttribute('aria-label');
    copy.append(icon('copy'));
    entry.append(field, copy);
    return entry;
  }

  function show(dialog) {
    pause();
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }

  function information(title, ...content) {
    $('heading').textContent = title;
    $('infoBody').replaceChildren(...content);
    show($('info'));
  }

  function openIssues() {
    const { skipped, logCount, decodedLogs } = state.report;
    const body = node('div');
    body.append(node('p', '', `${decodedLogs} of ${logCount} logs mapped. These entries do not affect the displayed changes.`));
    for (const issue of skipped) {
      const row = node('div', 'problem');
      row.append(node('code', '', Metro.ref(issue)), node('span', '', issue.reason));
      body.append(row);
    }
    information('Skipped logs', body);
  }

  function metadata() {
    const r = state.report;
    const body = node('div');
    body.append(node('p', '', state.demo ? 'Synthetic example. All addresses and values are fictional.' :
      'Local input only. No chain, contract or receipt checks were requested from a provider.'));
    for (const [title, hash] of [['Transaction hash', r.transactionHash], ['Block hash', r.blockHash]]) {
      body.append(hash ? copyField(title, hash) : node('p', 'muted', title + ' not supplied.'));
    }
    body.append(
      node('p', '', r.statusReported ? 'Status field reports success.' : 'No status field was supplied.'),
      node('p', '', r.unindexed ? 'Some log indexes are missing. L numbers refer to positions in the source file.' :
        'Rows follow the input sequence. Batch items share a log index.'),
      node('p', '', `${r.decodedLogs} of ${r.logCount} logs mapped to ${plural(r.movements.length, 'movement')}.`)
    );
    information('Receipt details', body);
  }

  function load(report, demo = false) {
    pause();
    Object.assign(state, { report, demo, endpoint:null, token:'', focusId:null });
    $('sourceLabel').textContent = demo ? 'Synthetic example' : 'Local receipt';
    $('sourceLabel').classList.toggle('real', !demo);
    $('reset').hidden = demo;
    $('count').textContent = plural(report.movements.length, 'movement') + ' from ' + plural(report.decodedLogs, 'log');
    $('issues').hidden = !report.skipped.length;
    $('issues').textContent = report.skipped.length + ' skipped';
    $('find').disabled = !report.movements.length;
    $('key').replaceChildren();
    const layouts = new Map();
    for (const m of report.movements) layouts.set(m.layout, m);
    for (const m of layouts.values()) $('key').append(tag(m));
    $('key').hidden = !layouts.size;
    $('infoBody').replaceChildren();
    $('matches').replaceChildren();
    $('query').value = '';
    filter();
  }

  function filter() {
    pause();
    clearTimeout(messageTimer);
    $('notice').textContent = '';
    const { report, endpoint } = state;
    const available = report.movements.filter(m => !endpoint || m.from === endpoint || m.to === endpoint);
    const assets = new Map(available.map(m => [label(m), m]));
    if (!assets.has(state.token)) {
      state.token = '';
      state.focusId = null;
    }
    $('idFilter').hidden = state.focusId === null;
    if (state.focusId !== null) {
      $('idFilter').replaceChildren('ID ' + short(state.focusId), icon('close'));
      $('idFilter').setAttribute('aria-label', 'Remove token ID filter ' + state.focusId);
    }
    $('asset').replaceChildren(new Option('All tokens', ''));
    for (const [value, m] of assets) {
      const option = new Option(report.contracts[m.contract] + ' · ' + m.layout, value);
      option.title = m.contract;
      $('asset').append(option);
    }
    $('asset').value = state.token;
    $('asset').disabled = !assets.size;
    state.list = available.filter(m =>
      (!state.token || label(m) === state.token) && (state.focusId === null || m.tokenId === state.focusId));
    state.pages = Metro.paginate(state.list);
    state.page = state.cursor = 0;
    $('tip').hidden = !state.demo || !!endpoint || !!state.token;
    $('findLabel').textContent = endpoint ? 'Station ' + report.stations[endpoint] : 'Trace address';
    $('find').classList.toggle('active', !!endpoint);
    $('clear').hidden = !endpoint && !state.token;
    $('visible').textContent = $('clear').hidden ? '' : state.list.length + ' of ' + report.movements.length;
    $('jump').hidden = !state.list.length;
    renderNet();
    renderPage();
  }

  function trace(endpoint, preserve = false) {
    state.endpoint = endpoint;
    if (!preserve) {
      state.token = '';
      state.focusId = null;
    }
    filter();
    if (endpoint) {
      const station = state.report.stations[endpoint];
      if (window.matchMedia('(max-width: 960px)').matches) {
        $('inspect').focus({ preventScroll:true });
        $('inspect').scrollIntoView({ block:'start' });
      } else {
        $('find').focus({ preventScroll:true });
        announce('Station ' + station + ' · ' + plural(state.list.length, 'movement'));
      }
    } else $('find').focus({ preventScroll:true });
  }

  function renderNet() {
    const { endpoint, report, list } = state;
    const net = $('net');
    net.replaceChildren();
    net.hidden = !endpoint;
    if (!endpoint) return;
    const title = node('div', 'stationHeader');
    const close = button('', () => trace(null), 'copy');
    close.append(icon('close'));
    close.setAttribute('aria-label', 'Clear address trace');
    title.append(roundel(endpoint), node('h2', '', endpoint === Metro.ZERO ? 'Zero endpoint' : 'Net change'), close);
    const totals = Metro.deltas(list, endpoint);
    const rows = node('div', 'stats');
    for (const total of totals) {
      const box = node('div', 'netRow ' + colorClass(total));
      box.append(tag(total, report.contracts[total.contract] + ' · ' + total.layout));
      if (total.tokenId !== null) box.append(node('code', 'exact', 'ID ' + total.tokenId));
      const netValue = (BigInt(total.net) > 0n ? '+' : '') + number(total.net);
      box.append(
        node('strong', netValue.length > 12 ? 'long' : '', netValue),
        node('p', '', number(total.incoming) + ' in − ' + number(total.outgoing) + ' out')
      );
      rows.append(box);
    }
    net.append(title, copyField('Traced address', endpoint), rows,
      node('p', 'footnote', endpoint === Metro.ZERO ? 'Zero is a boundary, not a wallet.' :
        'Raw units across all filtered rows, not a balance.'));
    if (rows.scrollHeight > rows.clientHeight) {
      rows.tabIndex = 0;
      rows.setAttribute('role', 'region');
      rows.setAttribute('aria-label', 'Scroll for more token changes');
    }
  }

  function search() {
    const query = $('query').value.trim().toLowerCase();
    const matches = Object.entries(state.report.stations).filter(([address, name]) =>
      !query || name.toLowerCase() === query || address.includes(query));
    // Short aliases may also be a common address fragment. Always put exact matches first.
    matches.sort((a, b) => Number(b[1].toLowerCase() === query) - Number(a[1].toLowerCase() === query));
    const results = $('matches');
    results.replaceChildren();
    if (!matches.length) results.append(node('p', 'muted', 'No sender or recipient matches. Try another address.'));
    if (matches.length > 60) results.append(node('p', 'muted', 'Showing the first 60 matches. Enter more characters to narrow the list.'));
    for (const [address, name] of matches.slice(0, 60)) {
      const result = button('', () => {
        $('findDialog').close();
        trace(address);
      }, 'searchResult');
      result.append(roundel(address), node('code', '', address));
      result.setAttribute('aria-label', 'Trace station ' + name + ' ' + address);
      results.append(result);
    }
    results.scrollTop = 0;
  }

  function renderPage() {
    const { pages, page, report, list, endpoint } = state;
    const rows = pages[page] ?? [];
    const container = $('chart');
    container.replaceChildren();
    $('footmap').hidden = !rows.length;
    $('ticket').hidden = !rows.length;
    $('inspect').hidden = !rows.length;
    $('detail').replaceChildren();
    if (!rows.length) {
      const empty = node('div', 'empty');
      empty.append(
        node('h2', '', report.logCount ? 'No supported transfers' : 'No events in this receipt'),
        node('p', '', report.logCount ? 'Check skipped logs for details. This does not mean no value changed hands.' :
          'This map only shows decoded token events. Native ETH movements are not shown.'),
        button('Open another receipt', openImport, 'primary')
      );
      container.append(empty);
      return;
    }
    const addresses = Object.keys(report.stations).filter(address =>
      rows.some(m => m.from === address || m.to === address));
    const head = node('div', 'chartHead');
    const stations = node('div', 'stations');
    for (const address of addresses) {
      const control = button('', () => trace(endpoint === address ? null : address, true));
      control.title = address;
      control.setAttribute('aria-label', 'Trace station ' + report.stations[address] + ' ' + address);
      control.setAttribute('aria-pressed', String(endpoint === address));
      control.append(roundel(address), node('span', '', address === Metro.ZERO ? 'Zero' : '…' + address.slice(-4)));
      stations.append(control);
    }
    head.append(node('span', 'label', 'Log'), stations, node('span', 'label', 'Raw units'));
    container.append(head);
    for (const movement of rows) {
      const index = list.indexOf(movement);
      const row = button('', () => {
        pause();
        choose(index);
        if (window.matchMedia('(max-width: 960px)').matches) {
          $('inspect').focus({ preventScroll:true });
          $('ticket').scrollIntoView({ block:'start' });
        }
      }, 'route ' + colorClass(movement));
      row.dataset.index = index;
      const rail = node('span', 'rail');
      rail.dataset.from = addresses.indexOf(movement.from);
      rail.dataset.to = addresses.indexOf(movement.to);
      rail.dataset.count = addresses.length;
      const compact = node('span', 'compact');
      compact.append(roundel(movement.from), node('span', 'connector'), roundel(movement.to));
      const amount = node('span', 'amount');
      const token = report.contracts[movement.contract];
      const id = movement.tokenId === null ? '' : ' · #' + short(movement.tokenId, Math.min(7, 10 - token.length));
      amount.append(node('b', '', short(number(movement.quantity), 9)), node('small', '', token + id));
      const logRef = Metro.ref(movement);
      const route = report.stations[movement.from] + ' to ' + report.stations[movement.to];
      const idText = movement.tokenId === null ? '' : ', token ID ' + movement.tokenId;
      const caption = `Log ${logRef}, ${route}, ${movement.quantity} raw units, ${token}, ${movement.layout}${idText}`;
      row.setAttribute('aria-label', caption);
      row.title = caption;
      row.append(node('span', 'mapnum', short(logRef, 6)), rail, compact, amount);
      container.append(row);
    }
    $('guideLine').textContent = report.unindexed ? 'L = input position, not log index.' :
      'Hollow to filled · choose a row to inspect it.';
    $('pager').hidden = pages.length <= 1;
    $('pageCount').textContent = (page + 1) + ' / ' + pages.length;
    $('pageBack').disabled = page === 0;
    $('pageForward').disabled = page + 1 === pages.length;
    drawRails();
    renderSelection();
  }

  // Pixel geometry rather than a stretched SVG viewport keeps the stations round.
  function drawRails() {
    const rails = $('chart').querySelectorAll('.rail');
    if (!rails.length || !rails[0].clientWidth) return;
    const { width, height } = rails[0].getBoundingClientRect();
    for (const rail of rails) {
      const { from, to, count } = rail.dataset;
      const gap = width / Number(count);
      const a = (Number(from) + .5) * gap, b = (Number(to) + .5) * gap;
      const direction = b > a ? 1 : -1;
      const y = height / 2, span = Math.abs(a - b);
      const drawing = vector('svg', { 'aria-hidden':'true' });
      for (let i = 0; i < Number(count); i++) {
        const x = (i + .5) * gap;
        drawing.append(vector('path', { d:`M${x} 0V${height}`, stroke:'#c4cbc5', 'stroke-dasharray':'3 4' }));
      }
      const slim = gap < 58;
      const offset = slim ? 6 : 10;
      const start = y - offset, end = y + offset;
      let path, arrow, rotation;
      if (a === b) {
        const side = a < width / 2 ? 1 : -1;
        const dx = Math.min(42, width / 2 - 7) * side;
        path = `M${a} ${start} h${dx} a${offset} ${offset} 0 0 ${side > 0 ? 1 : 0} 0 ${offset * 2} H${b}`;
        arrow = [b + dx * .5, end];
        rotation = side > 0 ? 180 : 0;
      } else {
        const bend = Math.min(36, span * .44);
        const x1 = a + direction * (span - bend) * .26;
        const x2 = x1 + direction * bend;
        const r = Math.min(bend * .25, 7);
        path = `M${a} ${start} H${x1} Q${x1 + direction * r} ${start} ${x1 + direction * 1.4 * r} ${start + 3} L${x2 - direction * 1.4 * r} ${end - 3} Q${x2 - direction * r} ${end} ${x2} ${end} H${b}`;
        arrow = [(b + x2) / 2, end];
        rotation = direction > 0 ? 0 : 180;
      }
      drawing.append(
        vector('path', { d:path, fill:'none', stroke:'var(--route)', 'stroke-linecap':'round', 'stroke-width':slim ? 6 : 9 }),
        vector('circle', { cx:a, cy:start, r:slim ? 5 : 7, fill:'#fff', stroke:'var(--route)', 'stroke-width':3.5 }),
        vector('circle', { cx:b, cy:end, r:slim ? 5.8 : 8, fill:'var(--route)' }),
        vector('path', { d:'M-3 -3 L1 0 L-3 3', fill:'none', stroke:'#fff', 'stroke-width':2.3,
          transform:`translate(${arrow.join(' ')}) rotate(${rotation}) scale(${slim ? .68 : 1})` })
      );
      rail.replaceChildren(drawing);
    }
  }

  function renderSelection() {
    const { list, cursor, report } = state;
    if (!list.length) return;
    const m = list[cursor];
    for (const row of $('chart').querySelectorAll('.route')) {
      row.setAttribute('aria-pressed', String(Number(row.dataset.index) === cursor));
    }
    $('pos').textContent = 'Move ' + digits(cursor + 1) + ' / ' + digits(list.length);
    $('prev').disabled = cursor === 0;
    $('next').disabled = cursor === list.length - 1;
    $('play').disabled = list.length < 2;

    const detail = $('detail');
    detail.className = colorClass(m);
    const top = node('div', 'ticketTop');
    const quantity = number(m.quantity);
    const ref = Metro.ref(m);
    top.append(
      tag(m, m.layout + ' · ' + m.event),
      node('div', 'big' + (quantity.length > 9 ? ' large' : ''), quantity),
      node('div', 'muted', (m.quantity === '1' ? 'Raw unit' : 'Raw units') + ' · Log ' + ref)
    );
    if (m.item) top.append(node('p', 'footnote', 'Batch item ' + m.item + ' of ' + m.batchSize));
    if (m.from === m.to) top.append(node('p', 'footnote', 'Self-transfer · no net change'));
    if (m.from === Metro.ZERO || m.to === Metro.ZERO) {
      top.append(node('p', 'footnote', 'Ø marks the zero address. This is not proof of minting or burning.'));
    }
    const body = node('div', 'ticketBody');
    body.append(copyField('From', m.from, m.from, true), copyField('To', m.to, m.to));
    const meta = node('div', 'ticketMeta');
    meta.append(copyField('Contract ' + report.contracts[m.contract], m.contract));
    if (m.tokenId !== null) meta.append(copyField('Token ID', m.tokenId));
    if (m.operator) meta.append(copyField('Operator', m.operator));
    meta.append(copyField('Raw quantity', m.quantity));
    if (m.tokenId !== null && state.focusId === null) {
      const follow = button('Follow ID ' + short(m.tokenId), () => {
        state.endpoint = null;
        state.token = label(m);
        state.focusId = m.tokenId;
        filter();
        $('idFilter').focus({ preventScroll:true });
        $('atlas').scrollIntoView({ block:'nearest' });
      }, 'follow');
      follow.setAttribute('aria-label', 'Follow token ID ' + m.tokenId);
      follow.append(icon('arrow'));
      meta.append(follow);
    }
    detail.replaceChildren(top, body, meta);
  }

  function choose(index) {
    if (index < 0 || index >= state.list.length) return;
    state.cursor = index;
    const page = state.pages.findIndex(rows => rows.includes(state.list[index]));
    if (page !== state.page) {
      state.page = page;
      renderPage();
    } else renderSelection();
  }

  function pause() {
    if (!timer) return;
    clearInterval(timer);
    timer = undefined;
    $('play').title = 'Play transfers';
    $('play').setAttribute('aria-label', 'Play transfers');
    $('play').replaceChildren(icon('play'));
  }

  function play() {
    if (timer) { pause(); return; }
    if (state.list.length < 2) return;
    if (state.cursor === state.list.length - 1) choose(0);
    $('play').title = 'Pause transfers';
    $('play').setAttribute('aria-label', 'Pause transfers');
    $('play').replaceChildren(icon('pause'));
    timer = setInterval(() => {
      choose(state.cursor + 1);
      if (state.cursor >= state.list.length - 1) pause();
    }, 1550);
  }

  function openImport() {
    $('input').value = '';
    $('error').textContent = '';
    show($('importDialog'));
  }

  function importText(text) {
    try {
      const decoded = Metro.parse(text);
      $('importDialog').close();
      load(decoded);
      announce('Receipt opened · ' + plural(decoded.movements.length, 'movement'));
    } catch (error) {
      $('error').textContent = error.message;
    }
  }

  async function importFiles(files) {
    const stamp = ++fileEpoch;
    $('error').textContent = '';
    $('input').value = '';
    if (files.length !== 1) { $('error').textContent = 'Choose one receipt at a time.'; return; }
    const file = files[0];
    if (file.size > Metro.LIMITS.bytes) { $('error').textContent = 'This file exceeds 2 MiB.'; return; }
    try {
      const bytes = await file.arrayBuffer();
      const text = new TextDecoder('utf-8', { fatal:true }).decode(bytes);
      if (stamp === fileEpoch && $('importDialog').open) {
        $('input').value = text;
        importText(text);
      }
    } catch {
      if (stamp === fileEpoch) $('error').textContent = 'Could not read this file as UTF-8 text.';
    }
  }

  function save(name, type, content) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = node('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    $('exportDialog').close();
  }

  function updateExportScope() {
    const filtered = $('exportFiltered').checked;
    const count = filtered ? state.list.length : state.report.movements.length;
    $('scope').textContent = (state.demo ? 'Synthetic example · ' : '') + plural(count, 'movement') + (filtered
      ? ' across all matching pages. Other rows and skipped logs are omitted.'
      : '. Includes all pages and skipped logs regardless of filters.');
    $('jsonScope').textContent = filtered
      ? 'Includes exact quantities and addresses in matching rows. Omits transaction and block hashes. Keep this file private.'
      : 'Includes full addresses, hashes if present, operator, exact quantities and skipped logs. Keep this file private.';
  }

  $('prev').onclick = () => { pause(); choose(state.cursor - 1); };
  $('next').onclick = () => { pause(); choose(state.cursor + 1); };
  $('play').onclick = play;
  $('pageBack').onclick = () => { pause(); choose(state.list.indexOf(state.pages[state.page - 1][0])); };
  $('pageForward').onclick = () => { pause(); choose(state.list.indexOf(state.pages[state.page + 1][0])); };
  $('asset').onchange = () => { state.focusId = null; state.token = $('asset').value; filter(); };
  $('idFilter').onclick = () => { state.focusId = null; filter(); $('asset').focus(); };
  $('find').onclick = () => { $('query').value = ''; search(); show($('findDialog')); };
  $('query').oninput = search;
  $('clear').onclick = () => trace(null);
  $('tryTrace').onclick = () => trace(Object.keys(state.report.stations).find(a => state.report.stations[a] === 'C'));
  $('issues').onclick = openIssues;
  $('meta').onclick = metadata;
  $('help').onclick = () => information('Reading the map', $('guide').content.cloneNode(true));
  $('open').onclick = openImport;
  $('fileBtn').onclick = () => $('file').click();
  $('file').onchange = () => { if ($('file').files.length) importFiles($('file').files); };
  $('mapBtn').onclick = () => { fileEpoch++; importText($('input').value); };
  $('input').oninput = () => { fileEpoch++; $('error').textContent = ''; };
  $('input').onkeydown = event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      $('mapBtn').click();
    }
  };
  $('importDialog').onclose = () => {
    fileEpoch++;
    $('file').value = '';
    $('input').value = '';
    $('error').textContent = '';
    $('drop').classList.remove('over');
  };

  const example = () => load(Metro.decode(EXAMPLE), true);
  $('reset').onclick = example;
  $('demo').onclick = () => { $('importDialog').close(); example(); };
  $('export').onclick = () => {
    const filtered = !!(state.endpoint || state.token || state.focusId !== null);
    $('exportScope').hidden = !filtered;
    $('exportFiltered').checked = filtered;
    $('exportFull').checked = !filtered;
    $('filteredCount').textContent = plural(state.list.length, 'movement');
    $('fullCount').textContent = plural(state.report.movements.length, 'movement');
    updateExportScope();
    show($('exportDialog'));
  };
  $('exportScope').onchange = updateExportScope;
  $('downloadNotes').onclick = () => {
    const filtered = $('exportFiltered').checked;
    const report = filtered ? Metro.filteredReport(state.report, state.list) : state.report;
    save(filtered ? 'logmetro-filtered-notes.txt' : 'logmetro-notes.txt', 'text/plain;charset=utf-8',
      Metro.notes(report, state.demo, filtered));
  };
  $('downloadExample').onclick = () => save('interchange.json', 'application/json', JSON.stringify(EXAMPLE, null, 2) + '\n');
  $('downloadJson').onclick = () => {
    const filtered = $('exportFiltered').checked;
    const output = filtered ? {
      schema:'logmetro/filtered-1', syntheticExample:state.demo,
      scope:'Matching movements across all pages; partial, unverified, raw units, not balances.',
      ...Metro.filteredReport(state.report, state.list)
    } : {
      schema:'logmetro/1', syntheticExample:state.demo, scope:'All decoded event layouts; unverified, raw units, not balances.',
      ...state.report
    };
    save(filtered ? 'logmetro-filtered-report.json' : 'logmetro-report.json', 'application/json',
      JSON.stringify(output, null, 2) + '\n');
  };
  for (const button of document.querySelectorAll('[data-close]')) {
    button.onclick = () => button.closest('dialog').close();
  }
  window.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if ($('importDialog').open) $('drop').classList.add('over');
  });
  window.addEventListener('dragleave', () => $('drop').classList.remove('over'));
  window.addEventListener('drop', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    $('drop').classList.remove('over');
    if (document.querySelector('dialog[open]:not(#importDialog)')) return;
    if (!$('importDialog').open) openImport();
    importFiles(event.dataTransfer.files);
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  new ResizeObserver(drawRails).observe($('chart'));
  example();
})();
