import { describe, expect, it } from "vite-plus/test";
import { definePasswordHasher } from "./index.ts";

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
