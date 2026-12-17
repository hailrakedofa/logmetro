// A dependency-free, deterministic offline build. Never interpolate receipt input
// into this template; only the checked-in, synthetic example is embedded.
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => readFileSync(path.join(root, file), 'utf8').replace(/\r\n?/g, '\n');
const example = JSON.stringify(JSON.parse(read('examples/interchange.json'))).replaceAll('<', '\\u003c');
const hash = s => createHash('sha256').update(s).digest('base64');
const script = [read('src/receipt.js'), 'const EXAMPLE = ' + example + ';', read('src/app.js')].join('\n');
const style = read('src/style.css');
if (/<\/script/i.test(script) || /<\/style/i.test(style)) throw new Error('Unexpected closing tag.');
const output = read('src/index.html')
  .replace('@@STYLE_HASH@@', () => hash(style))
  .replace('@@SCRIPT_HASH@@', () => hash(script))
  .replace('@@STYLES@@', () => style)
  .replace('@@SCRIPT@@', () => script);
if (process.argv.includes('--check')) {
  if (read('Logmetro.html') !== output) throw new Error('Stale Logmetro.html. Rebuild with node tools/build.cjs.');
} else writeFileSync(path.join(root, 'Logmetro.html'), output);
console.log('Logmetro.html · ' + Buffer.byteLength(output) + ' bytes · SHA-256 ' + createHash('sha256').update(output).digest('hex'));
