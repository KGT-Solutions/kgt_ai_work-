// Renders a fixed-layout page set (build_*.py output) to PDF at exact A4, no margins.
// Usage: node render_fixed.js <prefix>   reads <prefix>.html, writes <prefix>.pdf
const path = require('path');
const puppeteer = require(path.join(__dirname, '..', '..', '..', 'apps', 'api', 'node_modules', 'puppeteer-core'));
const PREFIX = process.argv[2];
if (!PREFIX) { console.error('usage: node render_fixed.js <prefix>'); process.exit(1); }
(async () => {
  const b = await puppeteer.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: 'new', args: ['--allow-file-access-from-files', '--font-render-hinting=none', '--disable-lcd-text']
  });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto('file://' + path.join(__dirname, `${PREFIX}.html`), { waitUntil: 'networkidle0', timeout: 90000 });
  await p.evaluateHandle('document.fonts.ready');
  await new Promise(r => setTimeout(r, 1200));
  await p.pdf({ path: path.join(__dirname, `${PREFIX}.pdf`), format: 'A4', printBackground: true,
                margin: { top: '0mm', bottom: '0mm', left: '0mm', right: '0mm' } });
  await b.close(); console.log(`rendered ${PREFIX}.pdf`);
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
