const DEFAULT_CHARS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

function getCrypto() {
  return globalThis.crypto;
}

export function random(min: number, max: number) {
  const range = max - min + 1;
  const randomValue = getCrypto().getRandomValues(new Uint32Array(1))[0];

  return min + (randomValue % range);
}

export function getRandomChars(n: number, chars = DEFAULT_CHARS) {
  let s = '';

  for (let i = 0; i < n; i++) {
    const index = random(0, chars.length - 1);
    s += chars[index];
  }

  return s;
}
