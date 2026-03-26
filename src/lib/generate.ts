function secureRandomInt(max: number) {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);

  do {
    globalThis.crypto.getRandomValues(buf);
  } while (buf[0] >= limit);

  return buf[0] % max;
}

export function random(min: number, max: number) {
  return min + secureRandomInt(max - min + 1);
}

export function getRandomChars(
  n: number,
  chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ',
) {
  let s = '';
  for (let i = 0; i < n; i++) {
    s += chars[secureRandomInt(chars.length)];
  }
  return s;
}
