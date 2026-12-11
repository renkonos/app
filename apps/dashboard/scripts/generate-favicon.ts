import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas, Image } from "@napi-rs/canvas";

type IconImage = {
  width: number;
  height: number;
  buffer: Buffer;
};

/**
 * Builds a multi-resolution binary ICO container containing embedded PNG images.
 */
function createIcoFromPngs(pngs: IconImage[]): Buffer {
  const count = pngs.length;
  const headerSize = 6;
  const directorySize = 16 * count;
  let currentOffset = headerSize + directorySize;

  const directoryBuffers: Buffer[] = [];
  const imageBuffers: Buffer[] = [];

  for (const item of pngs) {
    const dir = Buffer.alloc(16);
    dir.writeUInt8(item.width >= 256 ? 0 : item.width, 0);
    dir.writeUInt8(item.height >= 256 ? 0 : item.height, 1);
    dir.writeUInt8(0, 2); // Palette count
    dir.writeUInt8(0, 3); // Reserved
    dir.writeUInt16LE(1, 4); // Color planes
    dir.writeUInt16LE(32, 6); // Bits per pixel
    dir.writeUInt32LE(item.buffer.length, 8); // Size
    dir.writeUInt32LE(currentOffset, 12); // Offset

    directoryBuffers.push(dir);
    imageBuffers.push(item.buffer);

    currentOffset += item.buffer.length;
  }

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // Type 1 = ICO
  header.writeUInt16LE(count, 4);

  return Buffer.concat([header, ...directoryBuffers, ...imageBuffers]);
}

export function generateFaviconIco(): void {
  const publicDir = join(import.meta.dir, "../public");
  const svgPath = join(publicDir, "favicon.svg");
  const icoPath = join(publicDir, "favicon.ico");

  const svgBuffer = readFileSync(svgPath);
  const img = new Image();
  img.src = svgBuffer;

  const sizes = [16, 32, 48];
  const pngs: IconImage[] = sizes.map((size) => {
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, size, size);
    return {
      width: size,
      height: size,
      buffer: canvas.toBuffer("image/png"),
    };
  });

  const icoBuffer = createIcoFromPngs(pngs);
  writeFileSync(icoPath, icoBuffer);
}

if (import.meta.main) {
  generateFaviconIco();
}
