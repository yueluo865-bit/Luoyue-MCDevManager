const SBOX = [
  0xd6, 0x90, 0xe9, 0xfe, 0xcc, 0xe1, 0x3d, 0xb7, 0x16, 0xb6, 0x14, 0xc2,
  0x28, 0xfb, 0x2c, 0x05, 0x2b, 0x67, 0x9a, 0x76, 0x2a, 0xbe, 0x04, 0xc3,
  0xaa, 0x44, 0x13, 0x26, 0x49, 0x86, 0x06, 0x99, 0x9c, 0x42, 0x50, 0xf4,
  0x91, 0xef, 0x98, 0x7a, 0x33, 0x54, 0x0b, 0x43, 0xed, 0xcf, 0xac, 0x62,
  0xe4, 0xb3, 0x1c, 0xa9, 0xc9, 0x08, 0xe8, 0x95, 0x80, 0xdf, 0x94, 0xfa,
  0x75, 0x8f, 0x3f, 0xa6, 0x47, 0x07, 0xa7, 0xfc, 0xf3, 0x73, 0x17, 0xba,
  0x83, 0x59, 0x3c, 0x19, 0xe6, 0x85, 0x4f, 0xa8, 0x68, 0x6b, 0x81, 0xb2,
  0x71, 0x64, 0xda, 0x8b, 0xf8, 0xeb, 0x0f, 0x4b, 0x70, 0x56, 0x9d, 0x35,
  0x1e, 0x24, 0x0e, 0x5e, 0x63, 0x58, 0xd1, 0xa2, 0x25, 0x22, 0x7c, 0x3b,
  0x01, 0x21, 0x78, 0x87, 0xd4, 0x00, 0x46, 0x57, 0x9f, 0xd3, 0x27, 0x52,
  0x4c, 0x36, 0x02, 0xe7, 0xa0, 0xc4, 0xc8, 0x9e, 0xea, 0xbf, 0x8a, 0xd2,
  0x40, 0xc7, 0x38, 0xb5, 0xa3, 0xf7, 0xf2, 0xce, 0xf9, 0x61, 0x15, 0xa1,
  0xe0, 0xae, 0x5d, 0xa4, 0x9b, 0x34, 0x1a, 0x55, 0xad, 0x93, 0x32, 0x30,
  0xf5, 0x8c, 0xb1, 0xe3, 0x1d, 0xf6, 0xe2, 0x2e, 0x82, 0x66, 0xca, 0x60,
  0xc0, 0x29, 0x23, 0xab, 0x0d, 0x53, 0x4e, 0x6f, 0xd5, 0xdb, 0x37, 0x45,
  0xde, 0xfd, 0x8e, 0x2f, 0x03, 0xff, 0x6a, 0x72, 0x6d, 0x6c, 0x5b, 0x51,
  0x8d, 0x1b, 0xaf, 0x92, 0xbb, 0xdd, 0xbc, 0x7f, 0x11, 0xd9, 0x5c, 0x41,
  0x1f, 0x10, 0x5a, 0xd8, 0x0a, 0xc1, 0x31, 0x88, 0xa5, 0xcd, 0x7b, 0xbd,
  0x2d, 0x74, 0xd0, 0x12, 0xb8, 0xe5, 0xb4, 0xb0, 0x89, 0x69, 0x97, 0x4a,
  0x0c, 0x96, 0x77, 0x7e, 0x65, 0xb9, 0xf1, 0x09, 0xc5, 0x6e, 0xc6, 0x84,
  0x18, 0xf0, 0x7d, 0xec, 0x3a, 0xdc, 0x4d, 0x20, 0x79, 0xee, 0x5f, 0x3e,
  0xd7, 0xcb, 0x39, 0x48,
];

const FK = [0xa3b1bac6, 0x56aa3350, 0x677d9197, 0xb27022dc];
const CK = [
  0x00070e15, 0x1c232a31, 0x383f464d, 0x545b6269, 0x70777e85, 0x8c939aa1,
  0xa8afb6bd, 0xc4cbd2d9, 0xe0e7eef5, 0xfc030a11, 0x181f262d, 0x343b4249,
  0x50575e65, 0x6c737a81, 0x888f969d, 0xa4abb2b9, 0xc0c7ced5, 0xdce3eaf1,
  0xf8ff060d, 0x141b2229, 0x30373e45, 0x4c535a61, 0x686f767d, 0x848b9299,
  0xa0a7aeb5, 0xbcc3cad1, 0xd8dfe6ed, 0xf4fb0209, 0x10171e25, 0x2c333a41,
  0x484f565d, 0x646b7279,
];

const HEX = "0123456789abcdef";

export function sm4Encrypt(plaintext: string, keyHex: string) {
  const keyBytes = hexToBytes(keyHex);
  const inputBytes = new TextEncoder().encode(plaintext);
  const padded = pkcs7Pad(inputBytes);
  const roundKeys = expandKey(keyBytes);
  const output = new Uint8Array(padded.length);

  for (let index = 0; index < padded.length; index += 16) {
    output.set(encryptBlock(padded.slice(index, index + 16), roundKeys), index);
  }

  return bytesToHex(output);
}

export function rsaPkcs1EncryptBase64(input: string, publicKeyBase64: string) {
  const publicKey = parseSpkiPublicKey(base64ToBytes(publicKeyBase64));
  const message = new TextEncoder().encode(input);
  const keyLength = Math.ceil(publicKey.modulus.toString(16).length / 2);
  if (message.length > keyLength - 11) {
    throw new Error("密码过长，无法使用 RSA PKCS#1 加密");
  }

  const paddingLength = keyLength - message.length - 3;
  const encoded = new Uint8Array(keyLength);
  encoded[0] = 0;
  encoded[1] = 2;
  encoded.set(randomNonZeroBytes(paddingLength), 2);
  encoded[2 + paddingLength] = 0;
  encoded.set(message, 3 + paddingLength);

  const encrypted = modPow(bytesToBigInt(encoded), publicKey.exponent, publicKey.modulus);
  return bytesToBase64(bigIntToBytes(encrypted, keyLength));
}

export function computeVdf(data: {
  sid: string;
  args: { mod: string; t: number; puzzle: string; x: string };
  maxTime: number;
  minTime: number;
}) {
  const puzzle = data.args.puzzle;
  const modulus = BigInt(`0x${data.args.mod}`);
  let x = BigInt(`0x${data.args.x}`);
  const startTime = Date.now();
  let count = 0;

  while (count < data.args.t || Date.now() - startTime < data.minTime) {
    x = (x * x) % modulus;
    count += 1;
    if (Date.now() - startTime > data.maxTime) break;
  }

  const spendTime = Date.now() - startTime;
  const encodedParams = [
    ["runTimes", String(uint32(count))],
    ["spendTime", String(uint32(spendTime))],
    ["t", String(uint32(count))],
    ["x", x.toString(16)],
  ]
    .map(([key, value]) => `${encodeUrl(key)}=${encodeUrl(value)}`)
    .join("&");
  const sign = murmurHash3(encodedParams, uint32(count));

  return {
    maxTime: data.maxTime,
    puzzle,
    spendTime,
    runTimes: count,
    sid: data.sid,
    args: `{"x":"${x.toString(16)}","t":${count},"sign":"${sign}"}`,
  };
}

export function randomTid() {
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const bytes = randomBytes(32);
  let tid = "";

  for (const byte of bytes) {
    tid += chars[byte % chars.length];
  }

  return tid;
}

function expandKey(key: Uint8Array) {
  const mk = [0, 1, 2, 3].map((index) => bytesToInt(key, index * 4));
  const k = new Array<number>(36).fill(0);
  for (let index = 0; index < 4; index += 1) {
    k[index] = uint32(mk[index] ^ FK[index]);
  }

  const roundKeys = new Array<number>(32).fill(0);
  for (let index = 0; index < 32; index += 1) {
    k[index + 4] = uint32(
      k[index] ^
        tPrime(uint32(k[index + 1] ^ k[index + 2] ^ k[index + 3] ^ CK[index])),
    );
    roundKeys[index] = k[index + 4];
  }

  return roundKeys;
}

function encryptBlock(block: Uint8Array, roundKeys: number[]) {
  const x = new Array<number>(36).fill(0);
  for (let index = 0; index < 4; index += 1) {
    x[index] = bytesToInt(block, index * 4);
  }

  for (let index = 0; index < 32; index += 1) {
    x[index + 4] = uint32(
      x[index] ^
        t(uint32(x[index + 1] ^ x[index + 2] ^ x[index + 3] ^ roundKeys[index])),
    );
  }

  const output = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) {
    const wordIndex = 35 - Math.floor(index / 4);
    const byteIndex = index % 4;
    output[index] = (x[wordIndex] >>> (24 - byteIndex * 8)) & 0xff;
  }

  return output;
}

function t(input: number) {
  const substituted = tau(input);
  return uint32(
    substituted ^
      rotateLeft(substituted, 2) ^
      rotateLeft(substituted, 10) ^
      rotateLeft(substituted, 18) ^
      rotateLeft(substituted, 24),
  );
}

function tPrime(input: number) {
  const substituted = tau(input);
  return uint32(substituted ^ rotateLeft(substituted, 13) ^ rotateLeft(substituted, 23));
}

function tau(input: number) {
  return uint32(
    (SBOX[(input >>> 24) & 0xff] << 24) |
      (SBOX[(input >>> 16) & 0xff] << 16) |
      (SBOX[(input >>> 8) & 0xff] << 8) |
      SBOX[input & 0xff],
  );
}

function rotateLeft(value: number, bits: number) {
  return uint32((value << bits) | (value >>> (32 - bits)));
}

function pkcs7Pad(data: Uint8Array) {
  const padLength = 16 - (data.length % 16);
  const output = new Uint8Array(data.length + padLength);
  output.set(data);
  output.fill(padLength, data.length);
  return output;
}

function bytesToInt(bytes: Uint8Array, offset: number) {
  return uint32(
    (bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3],
  );
}

function hexToBytes(hex: string) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array) {
  let output = "";
  for (const byte of bytes) {
    output += HEX[byte >>> 4] + HEX[byte & 0x0f];
  }
  return output;
}

function murmurHash3(key: string, seed: number) {
  const c1 = 0xcc9e2d51;
  const c2 = 0x1b873593;
  const r1 = 15;
  const r2 = 13;
  const m = 5;
  const n = 0xe6546b64;
  let hash = seed >>> 0;
  let index = 0;

  while (index + 4 <= key.length) {
    let k1 =
      (key.charCodeAt(index + 3) << 24) |
      (key.charCodeAt(index + 2) << 16) |
      (key.charCodeAt(index + 1) << 8) |
      key.charCodeAt(index);
    index += 4;

    k1 = Math.imul(k1, c1);
    k1 = rotateLeft(k1, r1);
    k1 = Math.imul(k1, c2);
    hash ^= k1;
    hash = rotateLeft(hash, r2);
    hash = uint32(Math.imul(hash, m) + n);
  }

  if (index < key.length) {
    let k2 = 0;
    for (let offset = 0; offset < key.length - index; offset += 1) {
      k2 |= key.charCodeAt(index + offset) << (offset * 8);
    }
    k2 = Math.imul(k2, c1);
    k2 = rotateLeft(k2, r1);
    k2 = Math.imul(k2, c2);
    hash ^= k2;
  }

  hash ^= key.length;
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;

  return String(hash >>> 0);
}

function parseSpkiPublicKey(bytes: Uint8Array) {
  const top = readAsn1(bytes, 0);
  const algorithm = readAsn1(bytes, top.start);
  const bitString = readAsn1(bytes, algorithm.next);
  const rsaBytes = bytes.slice(bitString.start + 1, bitString.end);
  const rsaSequence = readAsn1(rsaBytes, 0);
  const modulus = readAsn1(rsaBytes, rsaSequence.start);
  const exponent = readAsn1(rsaBytes, modulus.next);

  return {
    modulus: bytesToBigInt(trimInteger(rsaBytes.slice(modulus.start, modulus.end))),
    exponent: bytesToBigInt(trimInteger(rsaBytes.slice(exponent.start, exponent.end))),
  };
}

function readAsn1(bytes: Uint8Array, offset: number) {
  const tag = bytes[offset];
  const lengthInfo = readLength(bytes, offset + 1);
  const start = lengthInfo.next;
  const end = start + lengthInfo.length;

  return {
    tag,
    start,
    end,
    next: end,
  };
}

function readLength(bytes: Uint8Array, offset: number) {
  const first = bytes[offset];
  if ((first & 0x80) === 0) return { length: first, next: offset + 1 };

  const byteCount = first & 0x7f;
  let length = 0;
  for (let index = 0; index < byteCount; index += 1) {
    length = length * 256 + bytes[offset + 1 + index];
  }
  return { length, next: offset + 1 + byteCount };
}

function trimInteger(bytes: Uint8Array) {
  let offset = 0;
  while (offset < bytes.length - 1 && bytes[offset] === 0) offset += 1;
  return bytes.slice(offset);
}

function modPow(base: bigint, exponent: bigint, modulus: bigint) {
  let result = BigInt(1);
  let currentBase = base % modulus;
  let currentExponent = exponent;

  while (currentExponent > BigInt(0)) {
    if (currentExponent % BigInt(2) === BigInt(1)) {
      result = (result * currentBase) % modulus;
    }
    currentExponent /= BigInt(2);
    currentBase = (currentBase * currentBase) % modulus;
  }

  return result;
}

function bytesToBigInt(bytes: Uint8Array) {
  const hex = bytesToHex(bytes);
  return BigInt(hex ? `0x${hex}` : "0");
}

function bigIntToBytes(value: bigint, length: number) {
  let hex = value.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const bytes = hexToBytes(hex);
  if (bytes.length > length) return bytes.slice(bytes.length - length);
  const output = new Uint8Array(length);
  output.set(bytes, length - bytes.length);
  return output;
}

function randomNonZeroBytes(length: number) {
  const bytes = randomBytes(length);
  for (let index = 0; index < bytes.length; index += 1) {
    while (bytes[index] === 0) {
      bytes[index] = randomBytes(1)[0];
    }
  }
  return bytes;
}

function randomBytes(length: number) {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function encodeUrl(value: string) {
  let output = "";
  for (const char of value) {
    if (/^[0-9a-zA-Z_.~-]$/.test(char)) {
      output += char;
    } else {
      output += `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  return output;
}

function uint32(value: number) {
  return value >>> 0;
}
