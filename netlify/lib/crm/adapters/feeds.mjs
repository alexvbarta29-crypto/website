// Barta CRM: the live driver for data feeds (reach/feeds.mjs): one signed
// POST to an address the owner typed in. The address is the only place in
// the CRM where someone chooses where the server connects, so it is held
// to: https on the usual port, a real public name (no bare numbers, no
// localhost), and every address that name leads to must be on the public
// internet, checked at the moment of connecting (the connection uses the
// address that was checked). No redirect is followed; nothing of the answer
// is kept but its status.

import { request } from "node:https";
import { lookup as dnsLookup } from "node:dns";
import { isIP, BlockList } from "node:net";

export const FEED_TIMEOUT_MS = 6000;
const blocked = new BlockList();
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]]) blocked.addSubnet(a, n, "ipv4");
// (IPv6: only the public range 2000::/3 is allowed, without the parts of it that wrap an IPv4 address or are for papers)
for (const [a, n] of [["2001:db8::", 32], ["2002::", 16], ["2001::", 23], ["3fff::", 20]]) blocked.addSubnet(a, n, "ipv6");
const open6 = new BlockList();
open6.addSubnet("2000::", 3, "ipv6");
export function isPublicAddress(ip) {
  const v = isIP(ip);
  if (v === 4) return !blocked.check(ip, "ipv4");
  return v === 6 && open6.check(ip, "ipv6") && !blocked.check(ip, "ipv6");
}
// The address, cleaned up, or null when it isn't one a feed may use.
export function feedUrl(raw) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443") || u.href.length > 500) return null;
  if (!host.includes(".") || isIP(host.replace(/^\[|\]$/g, "")) || !/^[a-z0-9.-]+$/.test(host) || /^\d+$/.test(host.split(".").pop())) return null;
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|example|invalid|onion|arpa)$/.test(host)) return null;
  u.hash = "";
  return u.href;
}
const checked = (resolve) => (host, opts, cb) => resolve(host, { all: true, verbatim: true }, (err, list) => {
  if (err) return cb(err);
  const bad = !list.length || list.some((a) => !isPublicAddress(a.address));
  if (bad) return cb(Object.assign(new Error("private address"), { code: "EPRIVATE" }));
  return opts && opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
});
export const feedsLive = Object.freeze({
  // → { status: "sent" | "failed", code }
  send({ url, body, headers = {}, resolve = dnsLookup, req = request }) {
    const to = feedUrl(url);
    if (!to) return Promise.resolve({ status: "failed", code: "bad_address" });
    return new Promise((done) => {
      let over = false;
      const end = (r) => { if (!over) { over = true; done(r); } };
      const r = req(to, { method: "POST", agent: false, lookup: checked(resolve), timeout: FEED_TIMEOUT_MS, headers: { "Content-Type": "application/json", "User-Agent": "BartaCRM-Feed/1", "Content-Length": String(Buffer.byteLength(body)), ...headers } }, (res) => {
        const s = res.statusCode || 0;
        res.destroy();
        end(s >= 200 && s < 300 ? { status: "sent", code: String(s) } : { status: "failed", code: String(s) });
      });
      const t = setTimeout(() => { r.destroy(); end({ status: "failed", code: "timeout" }); }, FEED_TIMEOUT_MS + 500);
      if (t.unref) t.unref();
      r.on("timeout", () => { r.destroy(); end({ status: "failed", code: "timeout" }); });
      r.on("error", (e) => end({ status: "failed", code: e && e.code === "EPRIVATE" ? "private_address" : "network" }));
      r.end(body);
    });
  },
});
