import { describe, expect, it, vi } from "vite-plus/test";
import { definePasswordHasher } from "./index.ts";

const encodeBase64Url = (value: Uint8Array): string =>
  btoa(String.fromCodePoint(...value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

async function deriveEncoded(salt: Uint8Array, bytes: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("correct horse"),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { hash: "SHA-256", iterations: 1, name: "PBKDF2", salt: salt as BufferSource },
    key,
    bytes * 8,
  );
  return `pbkdf2-sha256$1$${encodeBase64Url(salt)}$${encodeBase64Url(new Uint8Array(bits))}`;
}

const KNOWN_HASH =
  "pbkdf2-sha256$1000$AAECAwQFBgcICQoLDA0ODw$yRTMTwbMbo9G0VfjobWqerzuuxe7BETNTErBbKKumGQ";

describe("definePasswordHasher", () => {
  it("declares pbkdf2-sha256 defaults matching the stored format", () => {
    const hasher = definePasswordHasher();
    expect(hasher.algorithm).toBe("pbkdf2-sha256");
    expect(hasher.iterations).toBe(100_000);
    expect(hasher.saltBytes).toBe(16);
    expect(hasher.hashBytes).toBe(32);
    expect(Object.isFrozen(hasher)).toBe(true);
  });

  it("hashes with the declared parameters and a fresh salt each time", async () => {
    const hasher = definePasswordHasher({
      algorithm: "pbkdf2-sha256",
      hashBytes: 16,
      iterations: 1000,
      saltBytes: 8,
    });
    const encoded = await hasher.hash("correct horse");
    expect(encoded).toMatch(/^pbkdf2-sha256\$1000\$[A-Za-z0-9_-]{11}\$[A-Za-z0-9_-]{22}$/u);
    expect(await hasher.hash("correct horse")).not.toBe(encoded);
    expect(await hasher.verify("correct horse", encoded)).toBe(true);
    expect(await hasher.verify("wrong horse", encoded)).toBe(false);
  });

  it("verifies hashes stored with other parameters, including the legacy format", async () => {
    const hasher = definePasswordHasher();
    expect(await hasher.verify("correct horse", KNOWN_HASH)).toBe(true);
    expect(await hasher.verify("wrong horse", KNOWN_HASH)).toBe(false);
  });

  it("rejects malformed stored hashes without deriving", async () => {
    const hasher = definePasswordHasher({ iterations: 1000 });
    const malformed = [
      "not-a-hash",
      "argon2$1000$AAAA$BBBB",
      "pbkdf2-sha256$abc$AAAA$BBBB",
      "pbkdf2-sha256$1.5$AAAA$BBBB",
      "pbkdf2-sha256$0$AAAA$BBBB",
      "pbkdf2-sha256$10000001$AAAA$BBBB",
      "pbkdf2-sha256$1000$!!!$BBBB",
      "pbkdf2-sha256$1000$AAAA$!!!",
      "pbkdf2-sha256$1000$$BBBB",
      "pbkdf2-sha256$1000$AAAA$",
      `pbkdf2-sha256$1000$${"A".repeat(200)}$BBBB`,
      `pbkdf2-sha256$1000$AAAA$${"A".repeat(200)}`,
      "pbkdf2-sha256$1000$AAAA$BBBB$CCCC",
    ];
    const results = await Promise.all(
      malformed.map(async (encoded) => hasher.verify("x", encoded)),
    );
    expect(results).toEqual(malformed.map(() => false));
  });

  it("performs a dummy verification that always answers false", async () => {
    const hasher = definePasswordHasher({ iterations: 1000 });
    expect(await hasher.verifyDummy("correct horse")).toBe(false);
    expect(await hasher.verifyDummy("")).toBe(false);
  });

  it("rejects invalid declarations", () => {
    expect(() => definePasswordHasher(null as never)).toThrow("options must be an object");
    expect(() => definePasswordHasher({ bogus: true } as never)).toThrow("unknown option");
    expect(() => definePasswordHasher({ algorithm: 1 as never })).toThrow(
      'algorithm must be "pbkdf2-sha256"',
    );
    expect(() => definePasswordHasher({ algorithm: "argon2" as never })).toThrow(
      'algorithm must be "pbkdf2-sha256"',
    );
    expect(() => definePasswordHasher({ iterations: "1000" as never })).toThrow(
      "iterations must be an integer from 1 to 10000000",
    );
    expect(() => definePasswordHasher({ iterations: 0 })).toThrow(
      "iterations must be an integer from 1 to 10000000",
    );
    expect(() => definePasswordHasher({ iterations: 10_000_001 })).toThrow(
      "iterations must be an integer from 1 to 10000000",
    );
    expect(() => definePasswordHasher({ saltBytes: 7 })).toThrow(
      "saltBytes must be an integer from 8 to 128",
    );
    expect(() => definePasswordHasher({ saltBytes: 129 })).toThrow(
      "saltBytes must be an integer from 8 to 128",
    );
    expect(() => definePasswordHasher({ hashBytes: 15 })).toThrow(
      "hashBytes must be an integer from 16 to 128",
    );
    expect(() => definePasswordHasher({ hashBytes: 129 })).toThrow(
      "hashBytes must be an integer from 16 to 128",
    );
  });

  it("rejects non-string passwords and encoded hashes", async () => {
    const hasher = definePasswordHasher({ iterations: 1000 });
    await expect(hasher.hash(1 as never)).rejects.toThrow("password must be a string");
    await expect(hasher.verify(1 as never, KNOWN_HASH)).rejects.toThrow(
      "password must be a string",
    );
    await expect(hasher.verify("x", null as never)).rejects.toThrow(
      "encoded password hash must be a string",
    );
    await expect(hasher.verifyDummy(1 as never)).rejects.toThrow("password must be a string");
  });
});

describe("definePasswordHasher boundaries", () => {
  it("accepts the declared maxima", () => {
    const hasher = definePasswordHasher({ hashBytes: 128, iterations: 10_000_000, saltBytes: 128 });
    expect(hasher.iterations).toBe(10_000_000);
    expect(hasher.saltBytes).toBe(128);
    expect(hasher.hashBytes).toBe(128);
  });

  it("names the declaration site and rejects non-number options as type errors", () => {
    expect(() => definePasswordHasher({ bogus: true } as never)).toThrow(
      "definePasswordHasher has an unknown option",
    );
    expect(() => definePasswordHasher({ algorithm: 1 as never })).toThrow(TypeError);
    expect(() => definePasswordHasher({ iterations: "1000" as never })).toThrow(TypeError);
  });

  it("verifies a stored hash with one iteration", async () => {
    const hasher = definePasswordHasher({ iterations: 1 });
    const encoded = await hasher.hash("correct horse");
    expect(encoded.startsWith("pbkdf2-sha256$1$")).toBe(true);
    await expect(hasher.verify("correct horse", encoded)).resolves.toBe(true);
    await expect(hasher.verify("correct horse", `${encoded}$extra`)).resolves.toBe(false);
    await expect(
      hasher.verify("correct horse", encoded.replace("pbkdf2-sha256", "scrypt")),
    ).resolves.toBe(false);
    await expect(hasher.verify("correct horse", encoded.replace("$1$", "$1a$"))).resolves.toBe(
      false,
    );
    await expect(hasher.verify("correct horse", encoded.replace("$1$", "$a1$"))).resolves.toBe(
      false,
    );
  });

  it("rejects stored salt and hash lengths outside the bounds", async () => {
    const hasher = definePasswordHasher({ iterations: 1 });
    const cases: [Uint8Array, number, boolean][] = [
      [new Uint8Array(0), 32, false],
      [new Uint8Array(128).fill(7), 32, true],
      [new Uint8Array(129).fill(7), 32, false],
      [new Uint8Array(16).fill(7), 128, true],
      [new Uint8Array(16).fill(7), 129, false],
    ];
    await Promise.all(
      cases.map(async ([salt, bytes, expected]) => {
        const encoded = await deriveEncoded(salt, bytes);
        await expect(hasher.verify("correct horse", encoded)).resolves.toBe(expected);
      }),
    );
  });
});

describe("verifyDummy awaiting", () => {
  it("does not settle until the derivation settles", async () => {
    const gate = Promise.withResolvers<ArrayBuffer>();
    const spy = vi.spyOn(crypto.subtle, "deriveBits").mockReturnValue(gate.promise);
    try {
      const hasher = definePasswordHasher({ iterations: 1 });
      let settled = false;
      const pending = hasher.verifyDummy("correct horse").then((value) => {
        settled = true;
        return value;
      });
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      expect(settled).toBe(false);
      gate.resolve(new ArrayBuffer(32));
      await expect(pending).resolves.toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});
