const SECRET_BYTES = 16;
const ROOM_ID_BYTES = 12;
const encoder = new TextEncoder();

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export class LinkSecret {
  private constructor(
    readonly value: string,
    readonly roomId: string,
    private readonly master: CryptoKey,
    private readonly signalKey: CryptoKey,
  ) {}

  static generate(): Promise<LinkSecret> {
    return LinkSecret.fromBytes(randomBytes(SECRET_BYTES));
  }

  static async parse(value: string): Promise<LinkSecret | undefined> {
    try {
      const bytes = fromBase64Url(value);
      return bytes.length === SECRET_BYTES ? await LinkSecret.fromBytes(bytes) : undefined;
    } catch {
      return undefined;
    }
  }

  private static async fromBytes(bytes: Uint8Array<ArrayBuffer>): Promise<LinkSecret> {
    const master = await crypto.subtle.importKey("raw", bytes, "HKDF", false, [
      "deriveBits",
      "deriveKey",
    ]);
    const roomId = new Uint8Array(
      await crypto.subtle.deriveBits(hkdf("send/v1/room"), master, ROOM_ID_BYTES * 8),
    );
    const signalKey = await crypto.subtle.deriveKey(
      hkdf("send/v1/signal"),
      master,
      { name: "HMAC", hash: "SHA-256", length: 256 },
      false,
      ["sign", "verify"],
    );
    return new LinkSecret(toBase64Url(bytes), toBase64Url(roomId), master, signalKey);
  }

  async sign(text: string): Promise<string> {
    const mac = await crypto.subtle.sign("HMAC", this.signalKey, encoder.encode(text));
    return toBase64Url(new Uint8Array(mac));
  }

  async verify(text: string, mac: string): Promise<boolean> {
    try {
      return await crypto.subtle.verify(
        "HMAC",
        this.signalKey,
        fromBase64Url(mac),
        encoder.encode(text),
      );
    } catch {
      return false;
    }
  }

  channelKey(salt: string): Promise<CryptoKey> {
    return crypto.subtle.deriveKey(
      hkdf("send/v1/channel", fromBase64Url(salt)),
      this.master,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  }
}

function hkdf(info: string, salt: Uint8Array<ArrayBuffer> = new Uint8Array()): HkdfParams {
  return { name: "HKDF", hash: "SHA-256", salt, info: encoder.encode(info) };
}
