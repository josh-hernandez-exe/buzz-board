export type IcoImage = { size: number; png: Uint8Array };

/**
 * Packs square PNG images into an `.ico` container. Every browser that reads
 * `.ico` favicons accepts PNG-encoded entries, so the PNGs are stored as is.
 * Sizes must be 1 to 256 pixels.
 */
export function packIco(images: IcoImage[]): Buffer {
  const HEADER = 6;
  const ENTRY = 16;
  const header = Buffer.alloc(HEADER + ENTRY * images.length);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);

  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const at = HEADER + ENTRY * i;
    header.writeUInt8(size === 256 ? 0 : size, at); // width
    header.writeUInt8(size === 256 ? 0 : size, at + 1); // height
    header.writeUInt8(0, at + 2); // palette size
    header.writeUInt8(0, at + 3); // reserved
    header.writeUInt16LE(1, at + 4); // colour planes
    header.writeUInt16LE(32, at + 6); // bits per pixel
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}
