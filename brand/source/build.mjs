// Makes every file in brand/ from the mark, the lettering and the palette below.
// Run from the repo root: npm i --no-save opentype.js sharp && node brand/source/build.mjs
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import opentype from "opentype.js";
import sharp from "sharp";

const root = new URL("../", import.meta.url).pathname;
const MARK = readFileSync(new URL("mark.txt", import.meta.url), "utf8").trim(); // 100 x 100 box, centred
const S = 85.05; // height of the mark inside that box
const C = { flare: "#D81E4A", "flare-deep": "#A81238", "flare-dark": "#FF6B8A", ink: "#1D1D1F", night: "#1C1C1E", grey: "#6E6E73", edge: "#D2D2D7", mist: "#F5F5F7", white: "#FFFFFF" };
const RW = { ink: "#17151F", smoke: "#5E5C66", edge: "#D6D6DB", white: "#FFFFFF" };
const REM = JSON.parse(readFileSync(new URL("remworks.json", import.meta.url), "utf8")); // the Remworks wordmark, unchanged

async function font(query) {
  const css = await (await fetch(`https://fonts.googleapis.com/css2?family=${query}`, { headers: { "User-Agent": "curl" } })).text();
  const url = /url\((.+?)\)/.exec(css)?.[1];
  if (!url) throw new Error(`No font for ${query}`);
  return opentype.parse(await (await fetch(url)).arrayBuffer());
}
const [display, inter, medium] = await Promise.all(["Bricolage+Grotesque:opsz,wght@72,700", "Inter:wght@400", "Inter:wght@500"].map(font));

// Text as shapes, so logos and pictures look the same everywhere. y is the baseline.
function letters(f, text, size, x, y, fill, track = 0) {
  const k = size / f.unitsPerEm, glyphs = f.stringToGlyphs(text); let d = "", at = x;
  glyphs.forEach((g, i) => { d += g.getPath(at, y, size).toPathData(2); at += (g.advanceWidth + (glyphs[i + 1] ? f.getKerningValue(g, glyphs[i + 1]) : 0)) * k + track * size; });
  const p = new opentype.Path(); at = x;
  glyphs.forEach((g, i) => { p.extend(g.getPath(at, y, size)); at += (g.advanceWidth + (glyphs[i + 1] ? f.getKerningValue(g, glyphs[i + 1]) : 0)) * k + track * size; });
  return { svg: `<path fill="${fill}" d="${d}"/>`, box: p.getBoundingBox() };
}
const n = (v) => +v.toFixed(2);
const mark = (x, y, h, fill, extra = "") => `<path fill="${fill}"${extra} transform="translate(${n(x - (50 - S / 2) * h / S)} ${n(y - (50 - S / 2) * h / S)}) scale(${(h / S).toFixed(5)})" d="${MARK}"/>`;
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(h)}" viewBox="0 0 ${n(w)} ${n(h)}" fill="none">${body}</svg>\n`;
const name = (size, fill) => { const a = letters(display, "inboxflare", size, 0, 0, fill, -0.02), { x1, y1, x2, y2 } = a.box; return { w: x2 - x1, h: y2 - y1, at: (x, y) => letters(display, "inboxflare", size, x - x1, y - y1, fill, -0.02).svg }; };

// The logos. h is the height of the mark; everything else follows from it.
const wide = (h, m, w) => { const t = name(h * 0.9, w), g = h * 0.26; return { w: h + g + t.w, h, at: (x, y) => mark(x, y, h, m) + t.at(x + h + g, y + (h - t.h) / 2) }; };
const tall = (h, m, w) => { const t = name(h * 0.5, w), g = h * 0.2; return { w: t.w, h: h + g + t.h, at: (x, y) => mark(x + (t.w - h) / 2, y, h, m) + t.at(x, y + h + g) }; };
const only = (h, m) => ({ w: h, h, at: (x, y) => mark(x, y, h, m) });
const word = (h, w) => { const t = name(h * 0.9, w); return { w: t.w, h: t.h, at: t.at }; };
const tones = { flare: [C.flare, C.ink], ink: [C.ink, C.ink], white: [C.white, C.white] };

const rem = (key, x, y, h, fill) => { const r = REM[key], [vx, vy, , vh] = r.box, k = h / vh; return `<path fill="${fill}" transform="translate(${n(x - vx * k)} ${n(y - vy * k)}) scale(${k.toFixed(6)})" d="${r.d}"/>`; };
const remW = (key, h) => h * REM[key].box[2] / REM[key].box[3];
// The outline is left open at one corner: open source.
const BW = 184, BH = 64;
function badge(dark, x = 0, y = 0, k = 1) {
  const [line, fg, soft] = dark ? [RW.edge, RW.white, RW.edge] : [RW.ink, RW.ink, RW.smoke], r = 13.25, R = BW - 0.75, B = BH - 0.75;
  return `<g transform="translate(${n(x)} ${n(y)}) scale(${k})"><path stroke="${line}" stroke-width="1.5" stroke-linecap="round" d="M${BW - 46} .75H14A${r} ${r} 0 0 0 .75 14V${B - r}A${r} ${r} 0 0 0 14 ${B}H${R - r}A${r} ${r} 0 0 0 ${R} ${B - r}V28"/>${letters(medium, "Open source software by", 13, 16, 23, soft).svg}${rem("remworks", 16, 31, 20, fg)}</g>`;
}
function badgeLine(dark, x = 0, y = 0) {
  const t = letters(medium, "Open source by", 14, 0, 15, dark ? RW.edge : RW.smoke), at = t.box.x2 + 8;
  return { w: at + remW("remworks", 15), svg: `<g transform="translate(${n(x)} ${n(y)})">${t.svg}${rem("remworks", at, 3, 15, dark ? RW.white : RW.ink)}</g>` };
}

const files = [], put = (path, body) => { mkdirSync(root + path.split("/").slice(0, -1).join("/"), { recursive: true }); writeFileSync(root + path, body); files.push(path); };
const png = async (path, body, w) => put(path, await sharp(Buffer.from(body), { density: 144 }).resize({ width: w }).png({ compressionLevel: 9 }).toBuffer());
for (const dir of ["svg", "png", "icons", "social", "figma"]) rmSync(root + dir, { recursive: true, force: true });

const jobs = [];
for (const [tone, [m, w]] of Object.entries(tones)) {
  const all = { symbol: only(160, m), logo: wide(134, m, w), "logo-stacked": tall(168, m, w), ...(tone === "flare" ? {} : { wordmark: word(134, w) }) };
  for (const [k, l] of Object.entries(all)) { const s = svg(l.w, l.h, l.at(0, 0)); put(`svg/${k}-${tone}.svg`, s); jobs.push(png(`png/${k}-${tone}.png`, s, Math.round(l.w * 3))); }
}
for (const dark of [false, true]) {
  const t = dark ? "dark" : "light", l = badgeLine(dark), a = svg(BW, BH, badge(dark)), b = svg(l.w, 20, l.svg);
  put(`svg/open-source-by-remworks-${t}.svg`, a); put(`svg/open-source-by-remworks-line-${t}.svg`, b);
  jobs.push(png(`png/open-source-by-remworks-${t}.png`, a, BW * 3));
}

// Icons
const icon = (z, share = 0.62, bg = C.flare, fg = C.white) => `<rect width="${z}" height="${z}" fill="${bg}"/>${mark(z * (1 - share) / 2, z * (1 - share) / 2, z * share, fg)}`;
put("icons/icon.svg", svg(512, 512, icon(512)));
put("icons/favicon.svg", svg(32, 32, `<style>@media (prefers-color-scheme: dark){path{fill:${C["flare-dark"]}}}</style>${mark(1, 1, 30, C.flare)}`));
for (const z of [180, 192, 512, 1024]) jobs.push(png(`icons/icon-${z}.png`, svg(1024, 1024, icon(1024)), z));
const ico = async () => { const sizes = [16, 32, 48], imgs = await Promise.all(sizes.map((z) => sharp(Buffer.from(svg(480, 480, mark(8, 8, 464, C.flare)))).resize(z).png().toBuffer())), head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4); let at = head.length; imgs.forEach((b, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = sizes[i]; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(b.length, o + 8); head.writeUInt32LE(at, o + 12); at += b.length; }); put("icons/favicon.ico", Buffer.concat([head, ...imgs])); };
jobs.push(ico());

// Pictures for sharing
const share = (W, H) => { const l = wide(H * 0.2, C.white, C.white), k = H / 640; return `<rect width="${W}" height="${H}" fill="${C.flare}"/>${mark(W - H * 0.62, -H * 0.1, H * 1.2, C["flare-deep"], ' opacity=".55"')}${l.at(80 * k, 176 * k)}${letters(medium, "Email for your own domain,", 40 * k, 80 * k, 400 * k, C.white, -0.01).svg}${letters(medium, "on your own Cloudflare account.", 40 * k, 80 * k, 452 * k, C.white, -0.01).svg}${letters(inter, "Free and open source, by Remworks", 24 * k, 80 * k, 556 * k, C.white).svg}`; };
const pictures = { "github-1280x640": [1280, 640, share(1280, 640)], "link-preview-1200x630": [1200, 630, share(1200, 630)], "profile-1024": [1024, 1024, icon(1024, 0.56)] };
for (const [k, [w, h, s]] of Object.entries(pictures)) jobs.push(png(`social/${k}.png`, svg(w, h, s), w));

// Boards to drag onto a Figma page. Their text stays text, so it can be edited there.
const t = (s, x, y, size = 16, fill = C.ink, weight = 400, extra = "") => `<text x="${x}" y="${y}" font-family="${weight === 700 ? "Bricolage Grotesque" : "Inter"}" font-size="${size}" font-weight="${weight}" fill="${fill}"${weight === 700 ? ` letter-spacing="${n(-0.02 * size)}"` : ""}${extra}>${s.replace(/&/g, "&amp;")}</text>`;
const box = (x, y, w, h, fill, rx = 16, stroke = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"${stroke ? ` stroke="${stroke}"` : ""}/>`;
const mid = (l, x, y, w, h) => l.at(x + (w - l.w) / 2, y + (h - l.h) / 2);
const board = (file, h, title, sub, body, bg = C.white) => put(`figma/${file}.svg`, svg(1440, h, `<rect width="1440" height="${h}" fill="${bg}"/>${title ? t(title, 80, 122, 52, C.ink, 700) + t(sub, 80, 162, 18, C.grey) : ""}${body}`));
const app = (x, y, z) => `<g transform="translate(${x} ${y})">${box(0, 0, z, z, C.flare, n(z * 0.225))}${mark(z * 0.19, z * 0.19, z * 0.62, C.white)}</g>`;

board("01 Cover", 900, "", "", `<rect width="1440" height="900" fill="${C.flare}"/>${mark(800, -110, 1120, C["flare-deep"], ' opacity=".55"')}${wide(132, C.white, C.white).at(80, 340)}${t("Brand kit", 80, 548, 24, C.white, 500)}${t("Email for your own domain. Free and open source, by Remworks.", 80, 820, 18, C.white)}`);

const rows = [["Flare", "On white and light grey", C.mist, "flare"], ["White", "On dark backgrounds", C.night, "white"], ["White on Flare", "On the brand colour", C.flare, "white"], ["Ink", "One-colour print", C.mist, "ink"]];
board("02 Logos", 1220, "Logos", "Use the first row unless the background is dark or red.", rows.map(([a, b, bg, tone], i) => { const y = 220 + i * 240, [m, w] = tones[tone]; return [[80, 200, only(88, m)], [296, 480, wide(68, m, w)], [792, 260, tall(80, m, w)], [1068, 292, word(48, w)]].map(([x, wd, l]) => box(x, y, wd, 180, bg) + mid(l, x, y, wd, 180)).join("") + t(a, 80, y + 208, 14, C.ink, 600) + t(b, 80 + (a.length * 8 + 14), y + 208, 14, C.grey); }).join(""));

const cards = [["Flare", "flare", "The logo, icons and main buttons"], ["Flare deep", "flare-deep", "Pressed buttons and links"], ["Flare on dark", "flare-dark", "Links and accents on dark"], ["Ink", "ink", "Lettering and text"], ["Night", "night", "Dark backgrounds"], ["Grey", "grey", "Secondary text"], ["Edge", "edge", "Lines and borders"], ["Mist", "mist", "Page background"], ["White", "white", "Cards, and the logo on dark"]];
board("03 Colours", 1000, "Colours", "One red, and neutrals around it. People can still pick their own accent inside the app.", cards.map(([a, k, use], i) => { const x = 80 + (i % 3) * 432, y = 220 + Math.floor(i / 3) * 240, on = ["edge", "mist", "white", "flare-dark"].includes(k) ? C.ink : C.white; return box(x, y, 416, 224, C[k], 16, ["white", "mist"].includes(k) ? C.edge : "") + t(a, x + 24, y + 48, 24, on, 700) + t(C[k], x + 24, y + 168, 16, on, 500) + t(use, x + 24, y + 194, 14, on); }).join(""));

board("04 Type", 860, "Type", "Two free Google fonts, both already in Figma.", [["Display 68", "Your domain, your inbox", 68, 700], ["Heading 44", "Set up in your own account", 44, 700], ["Title 22", "Choose your addresses", 22, 700], ["Lead 18", "Read, send and organise mail for every address on your domain.", 18, 400], ["Body 16", "Mail arrives through Cloudflare Email Routing and stays in your own storage.", 16, 400], ["Small 14", "Updated today", 14, 400]].map(([l, s, z, w], i) => { const y = [290, 400, 490, 570, 640, 710][i]; return t(l, 80, y, 14, C.grey, 500) + t(w === 700 ? "Bricolage Grotesque Bold" : "Inter Regular", 80, y + 22, 13, C.grey) + t(s, 360, y, z, C.ink, w); }).join(""));

const tab = (x, bg, bar, fg, m) => box(x, 700, 620, 120, bar, 16) + box(x + 24, 724, 260, 48, bg, 10) + mark(x + 42, 739, 18, m) + t("Inboxflare (3)", x + 72, 753, 14, fg, 500) + box(x + 24, 772, 572, 24, bg, 6);
board("05 Icons", 900, "Icons", "The corners are rounded here only to show the result. The files are square: phones and stores round them.", app(80, 230, 360) + [[500, 180], [740, 120], [920, 80], [1060, 48], [1168, 32], [1260, 16]].map(([x, z]) => app(x, 410 - z / 2, z) + t(`${z}`, x, 410 + z / 2 + 26, 13, C.grey)).join("") + t("Browser tab", 80, 676, 14, C.ink, 600) + tab(80, C.white, C.edge, C.ink, C.flare) + tab(740, "#3A3A3C", C.night, C.white, C["flare-dark"]));

const L = wide(120, C.flare, C.ink), pad = 40;
board("06 Rules", 900, "Rules", "What keeps the logo looking right.", box(80, 220, 760, 300, C.mist) + `<rect x="${n(460 - L.w / 2 - pad)}" y="${370 - 60 - pad}" width="${n(L.w + 2 * pad)}" height="${120 + 2 * pad}" stroke="${C.flare}" stroke-dasharray="6 6"/>` + mid(L, 80, 220, 760, 300) + t("Clear space: a third of the symbol's height, on every side.", 80, 552, 14, C.grey) + t("Smallest sizes", 900, 244, 16, C.ink, 600) + mark(900, 276, 16, C.flare) + t("Symbol: 16 px", 1000, 290, 14, C.grey) + wide(20, C.flare, C.ink).at(900, 330) + t("Logo: 100 px wide", 1040, 345, 14, C.grey) + [["Keep the opening open", "The gap by the tail is what makes it flare."], ["Don't tilt or stretch it", "The tail always points down and right."], ["Two colours at most", "A red symbol with ink lettering, or all one colour."], ["White on dark", "On dark or red, the whole logo is white."], ["Write Inboxflare", "All lowercase is for the logo only."], ["Not affiliated", "Never place it so it looks like a Cloudflare product."]].map(([a, b], i) => { const x = 80 + (i % 3) * 432, y = 640 + Math.floor(i / 3) * 110; return t(a, x, y, 22, C.ink, 700) + t(b, x, y + 30, 15, C.grey); }).join(""));

const header = wide(30, C.flare, C.ink), foot = wide(26, C.white, C.white), line = badgeLine(true);
board("07 In use", 1000, "In use", "Website, GitHub and phone.", box(80, 220, 1280, 88, C.white) + header.at(112, 249) + ["Setup guide", "Demo", "Compare", "Help"].map((s, i) => t(s, [812, 922, 992, 1086][i], 270, 15, C.ink, 500)).join("") + box(1216, 242, 112, 44, C.flare, 10) + t("Install", 1272, 270, 15, C.white, 600, ' text-anchor="middle"') + box(80, 332, 628, 360, C.white) + mid(wide(64, C.flare, C.ink), 80, 352, 628, 120) + t("Email for your own domain, on your own Cloudflare account.", 394, 512, 16, C.grey, 400, ' text-anchor="middle"') + badge(false, 394 - BW / 2, 564) + box(732, 332, 628, 360, C.night) + app(984, 412, 124) + t("Inboxflare", 1046, 572, 16, C.white, 500, ' text-anchor="middle"') + box(80, 716, 1280, 204, C.night) + foot.at(112, 752) + badge(true, 1328 - BW, 752) + t("Not affiliated with Cloudflare.", 112, 884, 14, C.edge), C.mist);

board("08 Open source badge", 760, "Open source by Remworks", "For every open source project. The outline is left open on purpose.", box(80, 220, 632, 280, C.mist) + badge(false, 80 + (632 - BW * 1.6) / 2, 220 + (280 - BH * 1.6) / 2, 1.6) + box(728, 220, 632, 280, RW.ink) + badge(true, 728 + (632 - BW * 1.6) / 2, 220 + (280 - BH * 1.6) / 2, 1.6) + box(80, 516, 632, 100, C.mist) + badgeLine(false, 80 + (632 - line.w) / 2, 556).svg + box(728, 516, 632, 100, RW.ink) + badgeLine(true, 728 + (632 - line.w) / 2, 556).svg + t("The badge goes in the README and on about pages, at least 150 px wide. The line goes in footers.", 80, 662, 15, C.grey));
for (const [k, [w, h, s]] of Object.entries({ "App icon": [1024, 1024, icon(1024)], "Profile picture": pictures["profile-1024"], "GitHub preview": pictures["github-1280x640"], "Link preview": pictures["link-preview-1200x630"] })) put(`figma/Export - ${k}.svg`, svg(w, h, s));

put("tokens.css", `:root {\n${Object.entries(C).map(([k, v]) => `  --${k}: ${v.toLowerCase()};`).join("\n")}\n  --font-display: "Bricolage Grotesque", system-ui, sans-serif;\n  --font-body: Inter, system-ui, sans-serif;\n}\n`);
await Promise.all(jobs);
const bad = files.filter((f) => f.endsWith(".svg") && /NaN|undefined/.test(readFileSync(root + f, "utf8")));
if (bad.length) throw new Error(`Broken: ${bad}`);
console.log(`${files.length} files`);
