// 生成两个园区的三维鸟瞰海报(首页与三维页的占位图)。
// 用法：node scripts/capture-posters.mjs http://127.0.0.1:4173/
// playwright 按常规解析；装在别处时用 PLAYWRIGHT_DIR=/path/to/node_modules/playwright 指定。
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const base = process.argv[2];
if (!base) {
  console.error('用法: node scripts/capture-posters.mjs <base-url>');
  process.exit(1);
}
const dir = process.env.PLAYWRIGHT_DIR;
const { chromium } = await import(dir ? pathToFileURL(resolve(dir, 'index.mjs')).href : 'playwright');

const WIDTH = 1600;
const HEIGHT = 900;
const LIMIT = 150_000;
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'posters');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  for (const [slug, code] of [['sz', 'SITE-EAST-01'], ['de', 'SITE-DE-01']]) {
    // 1.5 倍渲染再缩小，相当于超采样抗锯齿
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1.5 });
    page.on('pageerror', (e) => console.error('[page]', e.message));
    await page.goto(new URL(`cockpit.html?site=${code}&poster=1`, base).href);
    await page.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 90_000 });
    await page.waitForFunction(() => document.getElementById('boot').hidden, null, { timeout: 15_000 });
    await page.waitForTimeout(600);
    const png = await page.screenshot({ type: 'png', timeout: 60_000 });
    // 在浏览器里用 canvas 转 webp，逐档降质量直到不超过上限
    const result = await page.evaluate(async ({ data, width, height, limit }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);
      for (let quality = 0.86; quality > 0.2; quality -= 0.04) {
        const url = canvas.toDataURL('image/webp', quality);
        const body = url.slice(url.indexOf(',') + 1);
        if (url.startsWith('data:image/webp') && body.length * 0.75 <= limit) return { body, quality };
      }
      return null;
    }, { data: png.toString('base64'), width: WIDTH, height: HEIGHT, limit: LIMIT });
    if (!result) throw new Error(`${slug}: 无法压缩到 ${LIMIT} 字节以内`);
    const file = join(out, `${slug}.webp`);
    const bytes = Buffer.from(result.body, 'base64');
    writeFileSync(file, bytes);
    console.log(`${slug}: ${(bytes.length / 1000).toFixed(1)} KB (quality ${result.quality.toFixed(2)}) → ${file}`);
    await page.close();
  }
} finally {
  await browser.close();
}
