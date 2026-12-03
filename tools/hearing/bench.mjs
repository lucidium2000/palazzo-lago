/**
 * Runs tools/hearing/bench.html in headless Chromium (Playwright) against a
 * folder holding the models (synth-models.py's stand-ins) and onnxruntime-web.
 *
 *   python3 tools/hearing/synth-models.py /tmp/synth
 *   NODE_PATH=$(npm root -g) node tools/hearing/bench.mjs /tmp/synth [q8|fp32]
 */
import { createRequire } from 'node:module';
import { cpSync, mkdirSync, symlinkSync, existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import os from 'node:os';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const models = process.argv[2] ?? '/tmp/synth';
const qmode = process.argv[3] ?? 'q8';
const root = join(os.tmpdir(), 'nt-bench');
rmSync(root, { recursive: true, force: true });
mkdirSync(join(root, 'ort'), { recursive: true });
for (const f of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) cpSync(join('node_modules/onnxruntime-web/dist', f), join(root, 'ort', f));
cpSync('tools/hearing/bench.html', join(root, 'index.html'));
if (!existsSync(join(root, 'm'))) symlinkSync(models, join(root, 'm'));
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream' };
const server = createServer(async (req, res) => {
  try {
    let p = join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (p.endsWith('/')) p = join(p, 'index.html');
    const body = await readFile(p);
    res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
}).listen(4271);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
page.on('console', (m) => m.type() === 'error' && console.error(m.text()));
await page.goto(`http://localhost:4271/?q=${qmode}`);
const r = await page.waitForFunction(() => window.benchDone, null, { timeout: 600000 });
console.log(JSON.stringify(await r.jsonValue(), null, 1));
console.log(`cpu: ${os.cpus()[0].model} x${os.cpus().length}`);
await browser.close();
server.close();
