import {Buffer} from 'buffer';

const MAX_PIXELS = 8_388_608;
const IMAGE_DATA = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;

function jpegSize(data: Buffer): [number, number] | undefined {
  if (data.readUInt16BE(0) !== 0xffd8) {
    return;
  }
  for (let offset = 2; offset + 4 <= data.length; ) {
    if (data[offset++] !== 0xff) {
      return;
    }
    while (data[offset] === 0xff) {
      offset++;
    }
    const marker = data[offset++];
    if (offset + 2 > data.length || marker === 0xda || marker === 0xd9) {
      return;
    }
    const length = data.readUInt16BE(offset);
    if (length < 2 || offset + length > data.length) {
      return;
    }
    if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
      return [data.readUInt16BE(offset + 5), data.readUInt16BE(offset + 3)];
    }
    offset += length;
  }
}

export function isSupportedInlineImage(url: string): boolean {
  const match = IMAGE_DATA.exec(url);
  if (!match || match[2].length % 4 === 1) {
    return false;
  }
  const data = Buffer.from(
    match[1] === 'png' ? match[2].slice(0, 32) : match[2],
    'base64',
  );
  if (data.length < 24) {
    return false;
  }

  const size =
    match[1] === 'png'
      ? data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
        data.toString('ascii', 12, 16) === 'IHDR'
        ? [data.readUInt32BE(16), data.readUInt32BE(20)]
        : undefined
      : jpegSize(data);
  return Boolean(
    size && size[0] > 0 && size[1] > 0 && size[0] * size[1] <= MAX_PIXELS,
  );
}
