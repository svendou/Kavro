import { syncable } from "./settings";

export const passwordBackupKey = "kavro-encrypted-ssh-passwords";
export type PasswordBackup = Record<string, unknown>;

export function splitPasswordBackup(snapshot: Record<string, unknown>) {
  const { [passwordBackupKey]: payload, ...config } = snapshot;
  const passwords = payload && typeof payload === "object" && !Array.isArray(payload) ? payload as PasswordBackup : undefined;
  return { config, passwords };
}

type Envelope = { version: 1; salt: string; iv: string; data: string };
const context = new TextEncoder().encode("Kavro configuration v1");
export const base64 = (bytes: Uint8Array) => {
  let text = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(text);
};
const from64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, hash: "SHA-256", iterations: 600000 },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function encryptSnapshot(snapshot: Record<string, unknown>, password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(password, salt);
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: context }, key,
    new TextEncoder().encode(JSON.stringify(snapshot)));
  const envelope: Envelope = { version: 1, salt: base64(salt), iv: base64(iv), data: base64(new Uint8Array(data)) };
  return base64(new TextEncoder().encode(JSON.stringify(envelope)));
}

export async function decryptSnapshot(content: string, password: string) {
  const envelope: Envelope = JSON.parse(new TextDecoder().decode(from64(content)));
  if (envelope.version !== 1) throw new Error("不支持的同步文件版本");
  const salt = from64(envelope.salt);
  const iv = from64(envelope.iv);
  if (salt.length !== 16 || iv.length !== 12) throw new Error("同步文件格式无效");
  const key = await derive(password, salt);
  const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: context }, key, from64(envelope.data)).catch(() => {
    throw new Error("加密口令错误，或同步文件已损坏");
  });
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Object.keys(parsed).every((key) => syncable(key) || key === passwordBackupKey)) {
    throw new Error("同步文件内容无效");
  }
  return parsed as Record<string, unknown>;
}
