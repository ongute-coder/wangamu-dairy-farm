// Draws the app icons from www/icon.svg (run by the build workflows; no binary files need to be stored in git).
import sharp from 'sharp';
import fs from 'node:fs';
const svg = fs.readFileSync('../www/icon.svg');
fs.mkdirSync('assets', { recursive: true });
async function icon(file, size, pad = 0, bg) {
  const inner = Math.round(size * (1 - 2 * pad));
  const art = await sharp(svg, { density: 384 }).resize(inner, inner).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: bg || { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: art, gravity: 'centre' }]).png().toFile(file);
}
const green = { r: 0x21, g: 0x4d, b: 0x3a, alpha: 1 };
await icon('../www/icon-192.png', 192);
await icon('../www/icon-512.png', 512);
await icon('../www/icon-maskable-512.png', 512, 0.12, green);
await icon('assets/icon-only.png', 1024, 0.12, green);
await icon('assets/icon-foreground.png', 1024, 0.2);
console.log('icons written');
