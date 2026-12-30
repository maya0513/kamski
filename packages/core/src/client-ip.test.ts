import { describe, expect, it, vi } from "vite-plus/test";
import {
  clientIpFromHeaderValue,
  clientIpRateLimitKey,
  normalizeClientIp,
  requestClientIp,
  setClientIp,
} from "./client-ip.ts";

describe("normalizeClientIp", () => {
  it("normalizes ipv4, ipv6, bracketed, zoned, and ipv4-mapped addresses", () => {
    expect(normalizeClientIp(" 192.168.001.010 ")).toBe("192.168.1.10");
    expect(normalizeClientIp("2001:DB8::1")).toBe("2001:db8::1");
    expect(normalizeClientIp("[2001:db8::2]")).toBe("2001:db8::2");
    expect(normalizeClientIp("fe80::1%eth0")).toBe("fe80::1");
    expect(normalizeClientIp("::ffff:127.0.0.1")).toBe("127.0.0.1");
    expect(normalizeClientIp("::ffff:7f00:0001")).toBe("127.0.0.1");
    expect(normalizeClientIp("2001:0db8:0000:0000:0000:ff00:0042:8329")).toBe(
      "2001:db8::ff00:42:8329",
    );
    expect(normalizeClientIp("2001:db8:0:1:1:1:1:1")).toBe("2001:db8:0:1:1:1:1:1");
    expect(normalizeClientIp("2001:0:0:1:0:0:0:1")).toBe("2001:0:0:1::1");
    expect(normalizeClientIp("::")).toBe("::");
    expect(normalizeClientIp("::1")).toBe("::1");
    expect(normalizeClientIp("1::")).toBe("1::");
  });

  it("rejects values outside the ip shape", () => {
    expect(normalizeClientIp("example.com")).toBeUndefined();
    expect(normalizeClientIp("localhost")).toBeUndefined();
    expect(normalizeClientIp("1.2.3")).toBeUndefined();
    expect(normalizeClientIp("1..3.4")).toBeUndefined();
    expect(normalizeClientIp("1.2.3.256")).toBeUndefined();
    expect(normalizeClientIp("::ffff:1.2.3.256")).toBeUndefined();
    expect(normalizeClientIp("")).toBeUndefined();
    expect(normalizeClientIp(":::")).toBeUndefined();
    expect(normalizeClientIp("1:2:3:4:5:6:7:8:9")).toBeUndefined();
    expect(normalizeClientIp("1:2:3:4:5:6:7")).toBeUndefined();
    expect(normalizeClientIp("1::2::3")).toBeUndefined();
    expect(normalizeClientIp("1:2:3:4:5:6:7::8")).toBeUndefined();
    expect(normalizeClientIp("1:2:3:4:5:6:7:8::9")).toBeUndefined();
    expect(normalizeClientIp("12345::")).toBeUndefined();
    expect(normalizeClientIp("1.2.3.4::")).toBeUndefined();
    expect(normalizeClientIp("::ffff:1.2.3.4:5")).toBeUndefined();
    expect(normalizeClientIp("[127.0.0.1]")).toBeUndefined();
  });
});

describe("clientIpFromHeaderValue", () => {
  it("reads the first address of a forwarding list", () => {
    expect(clientIpFromHeaderValue("203.0.113.7, 10.0.0.1")).toBe("203.0.113.7");
    expect(clientIpFromHeaderValue(null)).toBeUndefined();
    expect(clientIpFromHeaderValue("not-an-ip, 10.0.0.1")).toBeUndefined();
  });
});

describe("clientIpRateLimitKey", () => {
  it("keys ipv4 by address and ipv6 by its /64 prefix", () => {
    expect(clientIpRateLimitKey("203.0.113.7")).toBe("203.0.113.7");
    expect(clientIpRateLimitKey("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(clientIpRateLimitKey("2001:db8:1:2::99")).toBe("2001:db8:1:2::/64");
    expect(clientIpRateLimitKey("::1")).toBe("0:0:0:0::/64");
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
      const fresh = await import("./client-ip.ts"),
        request = new Request("http://localhost/");
      expect(host[key]).toBeInstanceOf(WeakMap);
      fresh.setClientIp(request, "203.0.113.10");
      vi.resetModules();
      const secondCopy = await import("./client-ip.ts");
      expect(secondCopy.requestClientIp(request)).toBe("203.0.113.10");
    } finally {
      host[key] = previous;
      vi.resetModules();
    }
  });
});

describe("client ip edges", () => {
  it("rejects an empty zone and accepts an embedded ipv4 tail", () => {
    expect(normalizeClientIp("fe80::1%")).toBeUndefined();
    expect(normalizeClientIp("1:2:3:4:5:6:1.2.3.4")).toBe("1:2:3:4:5:6:102:304");
    expect(clientIpRateLimitKey("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
  });
});
