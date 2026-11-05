import { LookupAddress, lookup as dnsLookup } from "dns";
import http from "http";
import net, { BlockList } from "net";
import type { Duplex } from "stream";
import { logger } from "../../../utils/logger";

const blocked = new BlockList();
const V4: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.31.196.0", 24],
  ["192.52.193.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["192.175.48.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];
V4.forEach(([network, prefix]) => blocked.addSubnet(network, prefix, "ipv4"));

const V6: [string, number][] = [
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
];
V6.forEach(([network, prefix]) => blocked.addSubnet(network, prefix, "ipv6"));
const globalUnicast = new BlockList();
globalUnicast.addSubnet("2000::", 3, "ipv6");
const mapped = new BlockList();
mapped.addSubnet("::ffff:0:0", 96, "ipv6");

// Anything that isn't provably global unicast is refused, including unknown address formats.
export const isPublicAddress = (address: string) => {
  const family = net.isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family !== 6) return false;
  if (mapped.check(address, "ipv6")) return false;
  return globalUnicast.check(address, "ipv6") && !blocked.check(address, "ipv6");
};

export class BlockedAddressError extends Error {
  code = "EBLOCKEDADDRESS";
  constructor() {
    super("Blocked non-public address");
  }
}

// Runs at connect time, so a host that re-resolves after validation (DNS rebinding) is still refused.
export const guardedLookup: any = (hostname: string, options: any, callback: any) => {
  const opts = typeof options === "function" ? {} : options || {};
  const done = typeof options === "function" ? options : callback;
  dnsLookup(hostname, { ...opts, all: true }, (error, addresses: LookupAddress[]) => {
    if (error) return done(error);
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
      return done(new BlockedAddressError());
    }
    if (opts.all) return done(null, addresses);
    done(null, addresses[0].address, addresses[0].family);
  });
};

const hostAllowed = (host: string) => !net.isIP(host) || isPublicAddress(host);
const stripBrackets = (host: string) => host.replace(/^\[|\]$/g, "");

const HOP_HEADERS = ["proxy-connection", "proxy-authorization", "connection", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade"];

const forward = (req: http.IncomingMessage, res: http.ServerResponse) => {
  let target: URL;
  try {
    target = new URL(req.url || "");
    if (target.protocol !== "http:") throw new Error("scheme");
  } catch {
    res.writeHead(400).end();
    return;
  }
  const host = stripBrackets(target.hostname);
  if (!hostAllowed(host)) {
    res.writeHead(403).end();
    return;
  }

  const headers = { ...req.headers };
  HOP_HEADERS.forEach((name) => delete headers[name]);
  const upstream = http.request(
    { host, port: target.port || 80, path: target.pathname + target.search, method: req.method, headers, lookup: guardedLookup },
    (response) => {
      res.writeHead(response.statusCode || 502, response.headers);
      response.pipe(res);
    },
  );
  upstream.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
  req.pipe(upstream);
};

const tunnel = (req: http.IncomingMessage, client: Duplex, head: Buffer) => {
  let target: URL;
  try {
    target = new URL(`http://${req.url}`);
  } catch {
    client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    return;
  }
  const host = stripBrackets(target.hostname);
  if (!hostAllowed(host)) {
    client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    return;
  }

  const upstream = net.connect({ host, port: Number(target.port) || 443, lookup: guardedLookup });
  upstream.once("connect", () => {
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) upstream.write(head);
    upstream.pipe(client);
    client.pipe(upstream);
  });
  upstream.on("error", () => client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"));
  client.on("error", () => upstream.destroy());
};

let proxyUrl: string | null = null;

// All yt-dlp traffic goes through this, because its redirects and CDN hops can't be validated from outside.
export const startEgressProxy = () =>
  new Promise<void>((resolve, reject) => {
    if (proxyUrl) return resolve();
    const server = http.createServer(forward);
    server.on("connect", tunnel);
    server.on("error", (error) => logger.error(`egress proxy: ${error.message}`));
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as net.AddressInfo;
      proxyUrl = `http://127.0.0.1:${address.port}`;
      server.unref();
      resolve();
    });
  });

export const getEgressProxyArgs = () => {
  if (!proxyUrl) throw new Error("Egress proxy is not running");
  return ["--proxy", proxyUrl];
};
