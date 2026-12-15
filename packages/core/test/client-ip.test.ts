import { describe, expect, it, vi } from "vite-plus/test";
import {
  clientIpFromHeaderValue,
  normalizeClientIp,
  requestClientIp,
  setClientIp,
} from "../src/client-ip.ts";

describe("normalizeClientIp", () => {
  it("normalizes ipv4, ipv6, bracketed, zoned, and ipv4-mapped addresses", () => {
    expect(normalizeClientIp(" 192.168.001.010 ")).toBe("192.168.1.10");
    expect(normalizeClientIp("2001:DB8::1")).toBe("2001:db8::1");
    expect(normalizeClientIp("[2001:db8::2]")).toBe("2001:db8::2");
    expect(normalizeClientIp("fe80::1%eth0")).toBe("fe80::1");
    expect(normalizeClientIp("::ffff:127.0.0.1")).toBe("127.0.0.1");
  });

  it("rejects values outside the ip shape", () => {
    expect(normalizeClientIp("example.com")).toBeUndefined();
    expect(normalizeClientIp("localhost")).toBeUndefined();
    expect(normalizeClientIp("1.2.3")).toBeUndefined();
    expect(normalizeClientIp("1..3.4")).toBeUndefined();
    expect(normalizeClientIp("1.2.3.256")).toBeUndefined();
    expect(normalizeClientIp("::ffff:1.2.3.256")).toBeUndefined();
    expect(normalizeClientIp("")).toBeUndefined();
  });
});

describe("clientIpFromHeaderValue", () => {
  it("reads the first address of a forwarding list", () => {
    expect(clientIpFromHeaderValue("203.0.113.7, 10.0.0.1")).toBe("203.0.113.7");
    expect(clientIpFromHeaderValue(null)).toBeUndefined();
    expect(clientIpFromHeaderValue("not-an-ip, 10.0.0.1")).toBeUndefined();
  });
});

describe("setClientIp", () => {
  it("attaches the normalized address to the request", () => {
    const request = new Request("http://localhost/"),
      other = new Request("http://localhost/");
    expect(requestClientIp(request)).toBeUndefined();
    setClientIp(request, "::ffff:203.0.113.9");
    expect(requestClientIp(request)).toBe("203.0.113.9");
    expect(requestClientIp(other)).toBeUndefined();
    expect(() => {
      setClientIp(request, "spoofed");
    }).toThrow("client ip must be an IPv4 or IPv6 address");
  });

  it("shares one registry through a global symbol so bundled module copies agree", async () => {
    const host = globalThis as Record<symbol, WeakMap<Request, string> | undefined>,
      key = Symbol.for("kamski.clientIp"),
      previous = host[key];
    Reflect.deleteProperty(host, key);
    vi.resetModules();
    try {
      const fresh = await import("../src/client-ip.ts"),
        request = new Request("http://localhost/");
      expect(host[key]).toBeInstanceOf(WeakMap);
      fresh.setClientIp(request, "203.0.113.10");
      vi.resetModules();
      const secondCopy = await import("../src/client-ip.ts");
      expect(secondCopy.requestClientIp(request)).toBe("203.0.113.10");
    } finally {
      host[key] = previous;
      vi.resetModules();
    }
  });
});
