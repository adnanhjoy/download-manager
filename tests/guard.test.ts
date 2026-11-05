import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { getEgressProxyArgs, isPublicAddress, startEgressProxy } from "../src/app/modules/download/download.guard";
import { assertPublicUrl } from "../src/app/modules/download/download.utils";

const denied = [
  "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "192.168.1.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
  "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:0:4136::", "fc00::1", "fd00::1", "fe80::1", "fec0::1", "ff02::1", "not-an-ip",
];
const allowed = ["1.1.1.1", "8.8.8.8", "93.184.216.34", "2606:4700:4700::1111", "2a00:1450:4001::1"];

test("only public addresses pass", () => {
  denied.forEach((address) => assert.equal(isPublicAddress(address), false, address));
  allowed.forEach((address) => assert.equal(isPublicAddress(address), true, address));
});

test("URL forms that normalise to internal hosts are rejected", async () => {
  const urls = [
    "http://127.0.0.1/", "http://2130706433/", "http://0x7f.0.0.1/", "http://017700000001/", "http://127.1/", "http://[::ffff:7f00:1]/", "http://[::1]/",
    "http://[64:ff9b::7f00:1]/", "http://localhost/", "http://169.254.169.254/latest/meta-data/", "http://198.18.0.1/", "file:///etc/passwd", "ftp://example.com/",
  ];
  for (const url of urls) await assert.rejects(assertPublicUrl(url), undefined, url);
});

let canaryHits = 0;
let canary: http.Server;

before(async () => {
  await startEgressProxy();
  canary = http.createServer((_req, res) => {
    canaryHits++;
    res.end("secret");
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => canary.once("listening", resolve));
});

after(() => {
  canary.close();
});

test("egress proxy refuses internal targets for plain and CONNECT requests", async () => {
  const port = (canary.address() as AddressInfo).port;
  const proxy = new URL(getEgressProxyArgs()[1]);

  const plain = await new Promise<number>((resolve, reject) => {
    http.get({ host: proxy.hostname, port: proxy.port, path: `http://127.0.0.1:${port}/`, headers: { host: `127.0.0.1:${port}` } }, (res) => {
      res.resume();
      resolve(res.statusCode || 0);
    }).on("error", reject);
  });
  assert.equal(plain, 403);

  for (const target of [`127.0.0.1:${port}`, `[::ffff:7f00:1]:${port}`, `localhost:${port}`]) {
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request({ host: proxy.hostname, port: proxy.port, method: "CONNECT", path: target });
      req.on("connect", (res, socket) => {
        socket.destroy();
        resolve(res.statusCode || 0);
      });
      req.on("error", reject);
      req.end();
    });
    assert.notEqual(status, 200, target);
  }
  assert.equal(canaryHits, 0);
});
