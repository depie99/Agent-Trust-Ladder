import { chromium } from 'playwright';
import fs from "node:fs"; const url = fs.readFileSync('D:/AgentData/Temp/uia-url2.txt', 'utf8').trim();
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
await page.goto(url);
await page.waitForTimeout(3500);
const sidebar = await page.evaluate(() => {
  const texts = [...document.querySelectorAll('button, a, [role]')].map(el => (el.textContent || '').trim()).filter(t => t && t.length < 40);
  return texts.slice(0, 30);
});
console.log('UI texts:', JSON.stringify(sidebar));
// click the ATL entry
const clicked = await page.evaluate(() => {
  const el = [...document.querySelectorAll('button, a, [role]')].find(el => /ATL/i.test(el.textContent || '') && (el.textContent || '').length < 60);
  if (el) { el.click(); return el.textContent.trim().slice(0, 30); }
  return null;
});
console.log('clicked ATL entry:', clicked);
await page.waitForTimeout(3000);
const frames = await page.evaluate(() => [...document.querySelectorAll('iframe')].map(f => ({ title: f.title, src: (f.src || '').slice(0, 80), ctx: f.contentDocument ? (f.contentDocument.documentElement.dataset.atlContext || 'none') : 'x' })));
console.log('iframes:', JSON.stringify(frames, null, 1));
await browser.close();
