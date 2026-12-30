import { describe, expect, it, vi } from "vite-plus/test";
import { definePasswordHasher, WORKERS_PBKDF2_MAX_ITERATIONS } from "./index.ts";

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
    expect(hasher.transport).toBeUndefined();
    expect(WORKERS_PBKDF2_MAX_ITERATIONS).toBe(100_000);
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
    const hasher = definePasswordHasher({
      hashBytes: 128,
      iterations: 10_000_000,
      saltBytes: 128,
      transport: "node",
    });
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

describe("password hasher transport declaration", () => {
  it("accepts the Workers cap and a named Node transport above it", () => {
    expect(definePasswordHasher({ iterations: 100_000, transport: "workers" }).transport).toBe(
      "workers",
    );
    expect(definePasswordHasher({ iterations: 600_000, transport: "node" }).transport).toBe("node");
    expect(definePasswordHasher({ iterations: 1000, transport: "workers" }).iterations).toBe(1000);
    expect(definePasswordHasher({ iterations: 100_000 }).transport).toBeUndefined();
  });

  it("rejects iterations above the Workers cap under a Workers declaration", () => {
    expect(() => definePasswordHasher({ iterations: 100_001, transport: "workers" })).toThrow(
      'declares transport "workers" with iterations 100001, but Cloudflare Workers caps PBKDF2 at 100000',
    );
    expect(() => definePasswordHasher({ iterations: 100_001, transport: "workers" })).toThrow(
      'declare transport "node" only when this app never runs on Workers',
    );
  });

  it("requires naming the transport above the Workers cap", () => {
    expect(() => definePasswordHasher({ iterations: 100_001 })).toThrow(
      "above the Cloudflare Workers PBKDF2 cap of 100000 without naming a transport",
    );
    expect(() => definePasswordHasher({ iterations: 100_001 })).toThrow(
      'declare transport "node" when this app never runs on Workers',
    );
  });

  it("rejects an unknown transport", () => {
    expect(() => definePasswordHasher({ transport: 1 as never })).toThrow(TypeError);
    expect(() => definePasswordHasher({ transport: 1 as never })).toThrow(
      'transport must be "node" or "workers"',
    );
    expect(() => definePasswordHasher({ transport: "deno" as never })).toThrow(
      'transport must be "node" or "workers"',
    );
  });

  it("names the Workers cap instead of deriving a stored hash above it", async () => {
    const hasher = definePasswordHasher({ iterations: 100_000, transport: "workers" });
    const stored = KNOWN_HASH.replace("$1000$", "$100001$");
    await expect(hasher.verify("correct horse", stored)).rejects.toThrow(
      "stored password hash uses PBKDF2 with 100001 iterations, above the Cloudflare Workers cap of 100000",
    );
    await expect(hasher.verify("correct horse", stored)).rejects.toThrow(
      "rehash the password at or below 100000 iterations on Node, or reset the password",
    );
  });

  it("still verifies a stored hash above the cap under a Node declaration", async () => {
    const nodeHasher = definePasswordHasher({ iterations: 100_001, transport: "node" });
    const encoded = await nodeHasher.hash("correct horse");
    expect(encoded.startsWith("pbkdf2-sha256$100001$")).toBe(true);
    await expect(nodeHasher.verify("correct horse", encoded)).resolves.toBe(true);
    await expect(
      definePasswordHasher({ iterations: 1000 }).verify("correct horse", encoded),
    ).resolves.toBe(true);
  });

  it("verifies a stored hash at exactly the Workers cap", async () => {
    const hasher = definePasswordHasher({ iterations: 100_000, transport: "workers" }),
      encoded = await hasher.hash("correct horse");
    await expect(hasher.verify("correct horse", encoded)).resolves.toBe(true);
    await expect(
      definePasswordHasher({ iterations: 1000, transport: "workers" }).verify(
        "correct horse",
        KNOWN_HASH,
      ),
    ).resolves.toBe(true);
  });

  it("names the cap when the runtime refuses the derivation", async () => {
    const refusal = new Error("iteration counts above 100000 are not supported");
    refusal.name = "NotSupportedError";
    const spy = vi.spyOn(crypto.subtle, "deriveBits").mockRejectedValue(refusal);
    try {
      const hasher = definePasswordHasher({ iterations: 600_000, transport: "node" });
      await expect(hasher.hash("correct horse")).rejects.toThrow(
        "password hasher hash uses PBKDF2 with 600000 iterations, which this runtime refused with NotSupportedError",
      );
      await expect(hasher.hash("correct horse")).rejects.toThrow(
        "Cloudflare Workers caps PBKDF2 at 100000 iterations",
      );
      await expect(hasher.verify("correct horse", KNOWN_HASH)).rejects.toThrow(
        "stored password hash uses PBKDF2 with 1000 iterations",
      );
      await expect(hasher.verifyDummy("correct horse")).rejects.toThrow(
        "password hasher dummy verification uses PBKDF2 with 600000 iterations",
      );
      const failure = await hasher.hash("correct horse").catch((error: unknown) => error);
      expect((failure as Error).cause).toBe(refusal);
    } finally {
      spy.mockRestore();
    }
  });

  it("passes through a derivation failure that is not the cap refusal", async () => {
    const failure = new Error("derivation exploded");
    const spy = vi.spyOn(crypto.subtle, "deriveBits").mockRejectedValue(failure);
    try {
      const hasher = definePasswordHasher({ iterations: 1000 });
      await expect(hasher.hash("correct horse")).rejects.toBe(failure);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("password hasher needsRehash", () => {
  it("answers false for a hash stored under the declared parameters", async () => {
    const hasher = definePasswordHasher({ iterations: 1000 });
    expect(hasher.needsRehash(KNOWN_HASH)).toBe(false);
    expect(hasher.needsRehash(await hasher.hash("correct horse"))).toBe(false);
  });

  it("answers true when the declared iterations rise above the stored count", () => {
    expect(definePasswordHasher().needsRehash(KNOWN_HASH)).toBe(true);
    expect(definePasswordHasher({ iterations: 1001 }).needsRehash(KNOWN_HASH)).toBe(true);
    expect(definePasswordHasher({ iterations: 999 }).needsRehash(KNOWN_HASH)).toBe(false);
  });

  it("answers true when the stored salt or hash is shorter than declared", () => {
    expect(definePasswordHasher({ iterations: 1000, saltBytes: 17 }).needsRehash(KNOWN_HASH)).toBe(
      true,
    );
    expect(definePasswordHasher({ hashBytes: 33, iterations: 1000 }).needsRehash(KNOWN_HASH)).toBe(
      true,
    );
    expect(
      definePasswordHasher({ hashBytes: 16, iterations: 1000, saltBytes: 8 }).needsRehash(
        KNOWN_HASH,
      ),
    ).toBe(false);
  });

  it("answers true for a stored value outside the current format", () => {
    const hasher = definePasswordHasher({ iterations: 1000 });
    for (const encoded of [
      "not-a-hash",
      "argon2$1000$AAAA$BBBB",
      "pbkdf2-sha256$0$AAAA$BBBB",
      "pbkdf2-sha256$10000001$AAAA$BBBB",
      "pbkdf2-sha256$1000$!!!$BBBB",
      "pbkdf2-sha256$1000$$BBBB",
    ]) {
      expect(hasher.needsRehash(encoded), encoded).toBe(true);
    }
  });

  it("answers true above the Workers cap only under a Workers declaration", () => {
    const stored = KNOWN_HASH.replace("$1000$", "$100001$");
    expect(
      definePasswordHasher({ iterations: 100_000, transport: "workers" }).needsRehash(stored),
    ).toBe(true);
    expect(definePasswordHasher({ iterations: 1000 }).needsRehash(stored)).toBe(false);
    expect(
      definePasswordHasher({ iterations: 600_000, transport: "node" }).needsRehash(stored),
    ).toBe(true);
  });

  it("reads the iteration bounds exactly", () => {
    const salt = encodeBase64Url(new Uint8Array(16).fill(7)),
      hash = encodeBase64Url(new Uint8Array(32).fill(9)),
      stored = (iterations: number): string => `pbkdf2-sha256$${iterations}$${salt}$${hash}`,
      workers = definePasswordHasher({ iterations: 100_000, transport: "workers" });
    expect(definePasswordHasher({ iterations: 1000 }).needsRehash(stored(10_000_000))).toBe(false);
    expect(definePasswordHasher({ iterations: 1000 }).needsRehash(stored(10_000_001))).toBe(true);
    expect(workers.needsRehash(stored(100_000))).toBe(false);
    expect(
      definePasswordHasher({ iterations: 1000, transport: "workers" }).needsRehash(stored(50_000)),
    ).toBe(false);
    expect(workers.needsRehash(stored(100_001))).toBe(true);
  });

  it("rejects a non-string stored hash", () => {
    const hasher = definePasswordHasher({ iterations: 1000 });
    expect(() => hasher.needsRehash(null as never)).toThrow(
      "encoded password hash must be a string",
    );
  });
});
