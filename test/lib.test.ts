import assert from "node:assert/strict";
import { test } from "node:test";
import { candidates, failsDmarc, fromBase64Url, hasRemoteImages, isEmail, isLocalPart, leastUsed, parseIds, replyHeaders, searchQuery, textFromEditor, textFromHtml, toBase64Url } from "../src/worker/lib.ts";
import { shortDate } from "../src/app/format.ts";
import { encrypt, isPushEndpoint } from "../src/worker/webpush.ts";

test("an address is matched exactly, then without its +tag, then by the catch-all", () => {
  assert.deepEqual(candidates("sales+june@a.com"), ["sales+june@a.com", "sales@a.com", "*@a.com"]);
  assert.deepEqual(candidates("sales@a.com"), ["sales@a.com", "*@a.com"]);
});

test("address checks", () => {
  for (const ok of ["a", "first.last", "no-reply", "*"]) assert.ok(isLocalPart(ok), ok);
  for (const bad of ["", ".a", "a.", "a b", "a@b", "**", "a".repeat(65)]) assert.ok(!isLocalPart(bad), bad);
  assert.ok(isEmail("maya+x@mail.example.co"));
  for (const bad of ["maya", "a@b", "a@b.com\nBcc: c@d.com", "a@b.com, c@d.com"]) assert.ok(!isEmail(bad), bad);
});

test("reply headers keep the newest ids within the header limit", () => {
  const refs = Array.from({ length: 80 }, (_, i) => `${i}-${"x".repeat(40)}@example.com`);
  const h = replyHeaders("parent@example.com", refs);
  assert.ok(h.References!.length <= 2000);
  assert.equal(parseIds(h.References)[0], refs[0]);
  assert.equal(parseIds(h.References).at(-1), "parent@example.com");
});

test("search input can't become query syntax", () => {
  assert.equal(searchQuery('invoice" OR subject:x*'), '"invoice"* "OR"* "subject"* "x"*');
  assert.equal(searchQuery('"(*'), "");
});

test("html becomes readable text", () => {
  assert.equal(textFromHtml("<style>a{}</style><p>Hi&nbsp;Maya</p><p>5 &lt; 6 &#8212; ok</p>"), "Hi Maya\n5 < 6 — ok");
  assert.equal(textFromHtml("<table><tr><td>Board</td><td>40</td></tr></table>"), "Board 40");
  assert.ok(hasRemoteImages('<img src="https://t.co/p.gif">') && !hasRemoteImages('<img src="cid:logo"><a href="https://x.com">x</a>'));
});

test("formatted mail keeps its lists, links and quote as plain text", () => {
  assert.equal(
    textFromEditor('<div>Hi <b>Dana</b></div><ul><li>Letters</li><li>Fitting</li></ul><div><a href="https://a.co/x">the plan</a></div><blockquote style="x">Hello<br>there</blockquote>'),
    "Hi Dana\n- Letters\n- Fitting\nthe plan (https://a.co/x)\n> Hello\n> there",
  );
});

test("new addresses take a tag colour nobody has yet", () => {
  assert.equal(leastUsed([], 3), 0);
  assert.equal(leastUsed([0, 2], 3), 1);
  assert.equal(leastUsed([0, 1, 2, 0], 3), 1);
});

test("list dates are short and say yesterday", () => {
  const now = new Date(2026, 11, 30, 9);
  const at = (...a: [number, number, number, number]) => shortDate(new Date(...a).getTime(), now);
  assert.match(at(2026, 11, 30, 0), /:/);
  assert.equal(at(2026, 11, 29, 0), "Yesterday");
  assert.doesNotMatch(at(2026, 11, 2, 9), /2026/);
  assert.match(at(2025, 10, 2, 9), /2025/);
});

test("only Cloudflare's own verdict counts", () => {
  const h = (value: string) => [{ key: "authentication-results", value }];
  assert.ok(failsDmarc(h("mx.cloudflare.net; dkim=none; dmarc=fail header.from=bank.com")));
  assert.ok(!failsDmarc(h("mx.cloudflare.net; dmarc=pass")));
  assert.ok(!failsDmarc(h("evil.example; dmarc=fail")));
});

test("push encryption matches the example in RFC 8291", async () => {
  const pub = fromBase64Url("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
  const xy = { x: toBase64Url(pub.slice(1, 33)), y: toBase64Url(pub.slice(33)) };
  const alg = { name: "ECDH", namedCurve: "P-256" };
  const keys = {
    publicKey: await crypto.subtle.importKey("raw", pub, alg, true, []),
    privateKey: await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", ...xy, d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" }, alg, false, ["deriveBits"]),
  };
  const out = await encrypt(
    "When I grow up, I want to be a watermelon",
    { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
    fromBase64Url("DGv6ra1nlYgDCS1FRnbzlw"),
    keys,
  );
  assert.equal(
    toBase64Url(out),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

test("push only goes to real push services", () => {
  assert.ok(isPushEndpoint("https://web.push.apple.com/abc"));
  for (const bad of ["http://web.push.apple.com/a", "https://web.push.apple.com.evil.io/a", "https://localhost/a", "x"]) assert.ok(!isPushEndpoint(bad), bad);
});
