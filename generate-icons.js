// Run once: node generate-icons.js
// Generates placeholder PNG icons for the extension (purple #a78bfa)
const { deflateSync } = require("zlib");
const { writeFileSync, mkdirSync, existsSync } = require("fs");
const { resolve } = require("path");

const crcTable = (() => {
  const t = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const t = Buffer.from(type);
  const crcVal = Buffer.alloc(4);
  crcVal.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crcVal]);
}

function makePNG(size, r, g, b) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB

  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    row[0] = 0; // filter: None
    for (let x = 0; x < size; x++) {
      // Draw a rounded-ish filled square with slightly lighter center
      const cx = Math.abs(x - size / 2) / (size / 2);
      const cy = Math.abs(y - size / 2) / (size / 2);
      const dist = Math.sqrt(cx * cx + cy * cy);
      const pr = dist < 0.5 ? Math.min(255, r + 40) : r;
      const pg = dist < 0.5 ? Math.min(255, g + 20) : g;
      const pb = dist < 0.5 ? Math.min(255, b + 40) : b;
      row[1 + x * 3] = pr;
      row[1 + x * 3 + 1] = pg;
      row[1 + x * 3 + 2] = pb;
    }
    rows.push(row);
  }

  const idat = chunk("IDAT", deflateSync(Buffer.concat(rows)));
  return Buffer.concat([sig, chunk("IHDR", ihdr), idat, chunk("IEND", Buffer.alloc(0))]);
}

const outDir = resolve(__dirname, "public/icons");
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

// Purple: #7c3aed → rgb(124, 58, 237)
for (const size of [16, 48, 128]) {
  writeFileSync(resolve(outDir, `icon${size}.png`), makePNG(size, 124, 58, 237));
  console.log(`Created icon${size}.png`);
}
console.log("Done — icons written to public/icons/");
