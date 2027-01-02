// Crypto primitives shared by the self-hosted adapters.
// The TV plugin host exposes AES/RSA/random helpers; raw modular exponentiation (needed by
// NetEase weapi and QQ PKCS#1) uses BigInt, which both QuickJS and Node support.
import { mtvBytesHex, mtvHexBytes, mtvUtf8Bytes } from "./base.mjs";

function mtvHostCrypto() {
  const engine = globalThis.crypto;
  if (!engine || typeof engine.encrypt !== "function") {
    throw new Error("plugin host crypto.encrypt is unavailable");
  }
  return engine;
}

export function mtvAesCbcBase64(text, key, iv) {
  const engine = mtvHostCrypto();
  return engine.encrypt({
    cipher: "aes-cbc",
    key: String(key),
    iv: String(iv),
    data: String(text),
    encoding: { key: "utf8", iv: "utf8", data: "utf8", output: "base64" },
  });
}

export function mtvMd5(text) {
  const util = globalThis.util;
  if (!util || typeof util.hash !== "function") throw new Error("plugin host util.hash is unavailable");
  return util.hash("md5", String(text ?? ""));
}

export function mtvHmac(algorithm, key, text) {
  const util = globalThis.util;
  if (!util || typeof util.hmac !== "function") throw new Error("plugin host util.hmac is unavailable");
  return util.hmac(String(algorithm || "sha256"), String(key ?? ""), String(text ?? ""));
}

export function mtvRandomHex(length) {
  const engine = mtvHostCrypto();
  if (typeof engine.randomBytes === "function") return engine.randomBytes(length, "hex");
  throw new Error("plugin host crypto.randomBytes is unavailable");
}

export function mtvRandomInt(min, max) {
  const hex = mtvRandomHex(4);
  const value = Number.parseInt(hex.slice(0, 8), 16);
  return min + (value % Math.max(1, max - min + 1));
}

export function mtvRsaRawHexBytes(messageBytes, modulusHex, exponent = 65537) {
  const modulus = BigInt(`0x${modulusHex}`);
  let exp = BigInt(exponent);
  let base = BigInt(`0x${mtvBytesHex(messageBytes) || "0"}`);
  let result = 1n;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % modulus;
    base = (base * base) % modulus;
    exp >>= 1n;
  }
  return result.toString(16).padStart(256, "0");
}

export function mtvRsaPkcs1Hex(messageBytes, modulusHex, exponent = 65537) {
  const keySize = 128;
  if (messageBytes.length + 11 > keySize) return "";
  const padLength = keySize - messageBytes.length - 3;
  const padding = new Uint8Array(padLength);
  if (typeof globalThis.crypto?.randomBytes === "function") {
    const random = mtvHexBytes(mtvRandomHex(padLength));
    for (let index = 0; index < padLength; index += 1) padding[index] = random[index] || 1;
  } else {
    for (let index = 0; index < padLength; index += 1) padding[index] = 1 + Math.floor(Math.random() * 255);
  }
  for (let index = 0; index < padding.length; index += 1) {
    if (padding[index] === 0) padding[index] = 1;
  }
  const em = new Uint8Array(keySize);
  em[0] = 0;
  em[1] = 2;
  em.set(padding, 2);
  em[2 + padLength] = 0;
  em.set(messageBytes, 3 + padLength);
  return mtvRsaRawHexBytes(em, modulusHex, exponent);
}

// NetEase weapi: AES twice (fixed keys/iv) + raw RSA of the reversed second key.
export function mtvNeteaseWeapiBody(jsonText) {
  const iv = "0102030405060708";
  const keyOne = "0CoJUm6Qyw8W8jud";
  const keyTwo = "xYz9Kq2LmN8pR4sT";
  const modulusHex =
    "e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7";
  const first = mtvAesCbcBase64(jsonText, keyOne, iv);
  const params = mtvAesCbcBase64(first, keyTwo, iv);
  const reversedKey = keyTwo.split("").reverse().join("");
  const encSecKey = mtvRsaRawHexBytes(mtvUtf8Bytes(reversedKey), modulusHex);
  const encodedParams = params.replace(/\+/g, "%2B").replace(/\//g, "%2F").replace(/=/g, "%3D");
  return `params=${encodedParams}&encSecKey=${encSecKey}`;
}
