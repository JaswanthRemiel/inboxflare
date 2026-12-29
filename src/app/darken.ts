// Shows an email written for a white page on a dark one. Pale backgrounds turn dark, and only text that would
// become hard to read changes. Pictures, buttons and mail that is already dark keep their colours.

export type Rgb = [number, number, number];
export const SHEET: Rgb = [28, 28, 30]; // --sheet in dark mode

export function parse(css: string): { rgb: Rgb; alpha: number } | null {
  const m = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(css);
  return m && { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], alpha: m[4] === undefined ? 1 : Number(m[4]) };
}

const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(a: Rgb, b: Rgb) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function toHsl([r, g, b]: Rgb): [number, number, number] {
  [r, g, b] = [r / 255, g / 255, b / 255];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}
function toRgb(h: number, s: number, l: number): Rgb {
  const f = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}

export function background(c: Rgb): Rgb {
  const [h, s, l] = toHsl(c);
  if (l < 0.7) return c;
  if (l > 0.995) return SHEET;
  return toRgb(h, s * 0.4, 0.13 + (1 - l) * 0.5);
}

export function text(c: Rgb, on: Rgb): Rgb {
  if (contrast(c, on) >= 4.5) return c;
  const [h, s, l] = toHsl(c);
  const up = luminance(on) < 0.18; // where white and black read equally well
  for (let now = up ? Math.max(l, Math.min(0.93, 1 - l)) : Math.min(l, 1 - l); ; now += up ? 0.04 : -0.04) {
    const next = toRgb(h, s, Math.min(1, Math.max(0, now)));
    if (now >= 1 || now <= 0 || contrast(next, on) >= 4.5) return next;
  }
}

export function darken(doc: Document) {
  const view = doc.defaultView!;
  const css = (c: Rgb) => `rgb(${c.join(", ")})`;
  const changes: [HTMLElement, string, string][] = [];
  // Everything is read before anything is written, or changed parents would show up in their children.
  const visit = (el: HTMLElement, on: Rgb) => {
    const style = view.getComputedStyle(el);
    const own = parse(style.backgroundColor);
    if (style.backgroundImage !== "none") {
      // What the picture looks like is unknown, so this part stays as it was written.
      if (!own?.alpha) changes.push([el, "background-color", "#fff"]);
      return;
    }
    if (own && own.alpha > 0.5) {
      on = background(own.rgb);
      if (on !== own.rgb) changes.push([el, "background-color", css(on)]);
    }
    const colour = parse(style.color);
    const readable = colour && text(colour.rgb, on);
    if (colour && readable !== colour.rgb) changes.push([el, "color", css(readable!)]);
    for (const child of el.children) if ("style" in child && child.tagName !== "svg") visit(child as HTMLElement, on);
  };
  visit(doc.body, SHEET);
  for (const [el, name, value] of changes) el.style.setProperty(name, value, "important");
}
