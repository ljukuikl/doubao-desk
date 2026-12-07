'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => { let crc = value; for (let i = 0; i < 8; i++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1; return crc >>> 0; });
function crc32(buffer) { let crc = 0xffffffff; for (const byte of buffer) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const name = Buffer.from(type); const size = Buffer.alloc(4); size.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([name, data]))); return Buffer.concat([size, name, data, crc]); }
function inside(x, y, left, top, width, height, radius) { const dx = Math.max(left + radius - x, 0, x - left - width + radius); const dy = Math.max(top + radius - y, 0, y - top - height + radius); return x >= left && x <= left + width && y >= top && y <= top + height && dx * dx + dy * dy <= radius * radius; }
function png(size) {
  const pixels = Buffer.alloc((size * 4 + 1) * size);
  const samples = 4;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sum = [0, 0, 0, 0];
    for (let sy = 0; sy < samples; sy++) for (let sx = 0; sx < samples; sx++) {
      const px = (x + (sx + .5) / samples) / size * 256, py = (y + (sy + .5) / samples) / size * 256;
      let color = [0, 0, 0, 0];
      if (inside(px, py, 7, 7, 242, 242, 62)) color = [248, 247, 242, 255];
      if (inside(px, py, 46, 46, 113, 113, 34)) color = [179, 193, 239, 255];
      if (inside(px, py, 96, 96, 113, 113, 34)) color = [80, 106, 205, 255];
      for (let channel = 0; channel < 4; channel++) sum[channel] += color[channel];
    }
    const offset = y * (size * 4 + 1) + 1 + x * 4;
    for (let channel = 0; channel < 4; channel++) pixels[offset + channel] = Math.round(sum[channel] / samples ** 2);
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map(png);
const header = Buffer.alloc(6); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = 6 + sizes.length * 16;
const entries = sizes.map((size, index) => { const entry = Buffer.alloc(16); entry[0] = size === 256 ? 0 : size; entry[1] = entry[0]; entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6); entry.writeUInt32LE(images[index].length, 8); entry.writeUInt32LE(offset, 12); offset += images[index].length; return entry; });
fs.writeFileSync(path.join(__dirname, 'icon.ico'), Buffer.concat([header, ...entries, ...images]));
fs.writeFileSync(path.join(__dirname, 'icon.png'), images.at(-1));
console.log('Generated original Doubao Desk icon (16–256 px).');
