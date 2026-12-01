// Redraws the profile README cards in assets/ from live GitHub data.
// Runs daily in .github/workflows/update.yml. Locally: `node scripts/build.mjs` (uses `gh auth token`).
//
// The token must be able to see private repos (classic token with `repo` and `read:user`),
// otherwise private pull requests and contributions are left out and the numbers drop.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const LOGIN = "zakiego";
const ROOT = new URL("../", import.meta.url).pathname;
const ICONS = JSON.parse(readFileSync(new URL("./icons.json", import.meta.url), "utf8"));
const TOKEN = process.env.GH_TOKEN || execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();

const SANS = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;
const MONO = `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace`;
const THEMES = {
  light: { paper: "#fffdf8", band: "#1d2a38", bandText: "#f6efe0", gold: "#c48a1c", ink: "#1d1f23", muted: "#7b7468", line: "#e6dfd2", outline: "none", bar: "#b0790f" },
  dark: { paper: "#1c2128", band: "#0c1117", bandText: "#e9e2d2", gold: "#e3b341", ink: "#e6edf3", muted: "#8d96a0", line: "#30363d", outline: "#30363d", bar: "#c29030" },
};

// ---------------------------------------------------------------- content that doesn't come from the API
const PASS = { role: "Software Engineer", dest: { code: "ANY", name: "Anywhere", klass: "REMOTE CLASS" } };
const PROJECTS = [
  { name: "palui", icon: "bot", desc: "AI assistant on WhatsApp and Telegram", lang: "Go", site: "palui.zakiego.com" },
  { name: "recall", icon: "brain", desc: "Long-term memory engine for AI agents", lang: "Go", site: "recall.zakiego.com" },
  { name: "lumbung", icon: "database", desc: "SQLite databases with branches and MCP", lang: "Go", site: "lumbung.zakiego.com" },
  { name: "kandang", icon: "box", desc: "Throwaway Linux sandbox for AI agents", lang: "Go", site: "kandang.zakiego.com" },
  { name: "tukang", icon: "hammer", desc: "GitHub Actions on your own Docker host", lang: "Go", site: null },
  { name: "jadwal-sholat", icon: "clock", desc: "Prayer times for every Indonesian city", lang: "TypeScript", site: "sholat.zakiego.com" },
];
const PROJECTS_LABEL = "NOV 2026";
const STACK = [
  ["go", "Go", "#00ADD8"], ["typescript", "TypeScript", "#3178C6"], ["react", "React", "#61DAFB"], ["nextdotjs", "Next.js", null], ["bun", "Bun", null],
  ["sqlite", "SQLite", "#003B57"], ["cloudflare", "Cloudflare", "#F38020"], ["docker", "Docker", "#2496ED"], ["tailwindcss", "Tailwind", "#06B6D4"], ["claude", "Claude", "#D97757"],
];
const LINKS = [
  { file: "website", label: "WEBSITE", value: "zakiego.com", icon: "globe" },
  { file: "x", label: "X", value: "@zakiego", icon: "x" },
  { file: "linkedin", label: "LINKEDIN", value: "mzakiyuddin", icon: "linkedin" },
];
const LANG = { Go: "#00add8", TypeScript: "#3178c6" };
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ---------------------------------------------------------------- GitHub data
async function api(path, init = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "profile-readme-build", ...init.headers },
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function prCount(range) {
  const q = encodeURIComponent(`author:${LOGIN} type:pr${range ? ` created:${range}` : ""}`);
  const { total_count } = await api(`/search/issues?q=${q}&per_page=1`);
  await wait(2500); // search allows 30 requests a minute
  return total_count;
}

async function loadData() {
  const now = new Date();
  const from = new Date(now.getTime() - 364 * 864e5);
  const { data } = await api("/graphql", {
    method: "POST",
    body: JSON.stringify({
      query: `query($login: String!, $from: DateTime!, $to: DateTime!) {
        user(login: $login) {
          avatarUrl(size: 200)
          repositories(privacy: PUBLIC, isFork: false) { totalCount }
          contributionsCollection(from: $from, to: $to) {
            contributionCalendar { totalContributions weeks { contributionDays { contributionCount } } }
          }
        }
      }`,
      variables: { login: LOGIN, from: from.toISOString(), to: now.toISOString() },
    }),
  });
  const user = data.user;
  const calendar = user.contributionsCollection.contributionCalendar;
  const weeks = calendar.weeks.map((w) => w.contributionDays.reduce((n, d) => n + d.contributionCount, 0));

  // The last 12 full months of pull requests.
  const months = [];
  for (let i = 12; i >= 1; i--) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
    const prs = await prCount(`${start.toISOString().slice(0, 10)}..${end.toISOString().slice(0, 10)}`);
    months.push({ month: start.getUTCMonth(), prs });
  }
  const allTime = await prCount();

  const avatar = await fetch(user.avatarUrl);
  const photo = `data:${avatar.headers.get("content-type") || "image/jpeg"};base64,${Buffer.from(await avatar.arrayBuffer()).toString("base64")}`;

  const result = { repos: user.repositories.totalCount, contributions: calendar.totalContributions, weeks, months, allTime, photo };
  // Never publish empty cards: a token without private access or a failed search lands here.
  if (!result.contributions || !result.allTime || result.months.every((m) => m.prs === 0)) throw new Error(`suspicious data: ${JSON.stringify({ ...result, photo: "…" })}`);
  return result;
}

// ---------------------------------------------------------------- drawing helpers
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (n) => n.toLocaleString("en-US");
const svg = (w, h, label, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">${body}</svg>\n`;
const lucide = (name, x, y, size, color, sw = 1.8) =>
  `<g transform="translate(${x} ${y}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${ICONS.lucide[name]}</g>`;
const brand = (name, x, y, size, color) => `<path transform="translate(${x} ${y}) scale(${size / 24})" d="${ICONS.simple[name]}" fill="${color}"/>`;
const SHADOW = `<filter id="sh" x="-5%" y="-10%" width="110%" height="130%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="0.18"/></filter>`;

// Ticket shape shared by the cards: paper, band-colored stub, notches at the perforation.
function ticket(t, x, top, w, h, stub, notch = 10) {
  const cut = x + stub;
  return {
    defs: `<mask id="m"><rect x="0" y="0" width="${x + w + 20}" height="${top + h + 20}" fill="#fff"/><circle cx="${cut}" cy="${top}" r="${notch}" fill="#000"/><circle cx="${cut}" cy="${top + h}" r="${notch}" fill="#000"/></mask>
<clipPath id="k"><rect x="${x}" y="${top}" width="${w}" height="${h}" rx="16"/></clipPath>`,
    shape: `<g mask="url(#m)" filter="url(#sh)">
  <rect x="${x}" y="${top}" width="${w}" height="${h}" rx="16" fill="${t.paper}"/>
  <g clip-path="url(#k)"><rect x="${x}" y="${top}" width="${stub}" height="${h}" fill="${t.band}"/></g>
  <rect x="${x + 0.5}" y="${top + 0.5}" width="${w - 1}" height="${h - 1}" rx="15.5" fill="none" stroke="${t.outline}"/>
</g>
<path d="M${cut} ${top + 16}V${top + h - 16}" stroke="${t.line}" stroke-width="1.5" stroke-dasharray="3 5"/>`,
  };
}

// ---------------------------------------------------------------- boarding pass
function boardingPass(t, d) {
  const W = 840, H = 318, CUT = 600, L = 40, sx = CUT + 28, { dest, role } = PASS;
  const label = (x, y, s) => `<text x="${x}" y="${y}" font-family="${MONO}" font-size="10" letter-spacing="1.6" fill="${t.muted}">${s}</text>`;
  const value = (x, y, s, size = 16) => `<text x="${x}" y="${y}" font-family="${SANS}" font-size="${size}" font-weight="600" fill="${t.ink}">${s}</text>`;

  // Barcode: one bar per week of the last year, thicker when the week was busier.
  const max = Math.max(...d.weeks, 1);
  let bx = sx, bars = "";
  for (const w of d.weeks) {
    const bw = 1 + Math.round((w / max) * 3);
    bars += `<rect x="${bx}" y="214" width="${bw}" height="52" fill="${t.ink}"/>`;
    bx += bw + 1.6;
  }
  const fields = [["FLIGHT", "ZKG 2021"], ["GATE", "Go"], ["BAGGAGE", `${d.repos} repos`], ["ZONE", "UTC+8"]];
  const lineA = 176, lineB = 392, planeX = (lineA + lineB) / 2;

  return svg(W, H, `Boarding pass with a photo of M. Zakiyuddin Munziri, ${role.toLowerCase()}, from Banjarmasin (BDJ) to ${dest.name.toLowerCase()} (${dest.code}), since 2021`, `
<defs>
  <mask id="notch"><rect width="${W}" height="${H}" fill="#fff"/><circle cx="${CUT}" cy="8" r="14" fill="#000"/><circle cx="${CUT}" cy="${H - 8}" r="14" fill="#000"/></mask>
  <filter id="sh" x="-5%" y="-5%" width="110%" height="120%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="0.18"/></filter>
  <clipPath id="tk"><rect x="8" y="8" width="${W - 16}" height="${H - 16}" rx="18"/></clipPath>
  <clipPath id="ph"><rect x="${sx}" y="76" width="78" height="96" rx="8"/></clipPath>
</defs>
<g mask="url(#notch)" filter="url(#sh)">
  <rect x="8" y="8" width="${W - 16}" height="${H - 16}" rx="18" fill="${t.paper}"/>
  <g clip-path="url(#tk)"><rect x="8" y="8" width="${W - 16}" height="54" fill="${t.band}"/></g>
  <rect x="8.5" y="8.5" width="${W - 17}" height="${H - 17}" rx="17.5" fill="none" stroke="${t.outline}"/>
</g>
<text x="${L}" y="41" font-family="${MONO}" font-size="12" letter-spacing="2.4" fill="${t.bandText}">BOARDING PASS</text>
${lucide("plane", L + 146, 27, 16, t.gold, 1.8)}
<text x="${CUT - 28}" y="41" text-anchor="end" font-family="${MONO}" font-size="12" letter-spacing="2.4" fill="${t.gold}">${dest.klass}</text>
<text x="${sx}" y="41" font-family="${MONO}" font-size="12" letter-spacing="2.4" fill="${t.bandText}">ZKG 2021</text>
${label(L, 96, "PASSENGER")}
${value(L, 120, "MUNZIRI / M. ZAKIYUDDIN", 17)}
${label(L + 268, 96, "ROLE")}${value(L + 268, 120, role, 17)}
<text x="${L}" y="192" font-family="${SANS}" font-size="58" font-weight="700" letter-spacing="-1" fill="${t.ink}">BDJ</text>
<text x="${L}" y="214" font-family="${SANS}" font-size="13" fill="${t.muted}">Banjarmasin</text>
<path d="M${lineA} 174.5H${lineB}" stroke="${t.line}" stroke-width="1.5" stroke-dasharray="2 6" stroke-linecap="round"/>
<circle cx="${lineA}" cy="174.5" r="3.5" fill="${t.gold}"/>
<rect x="${planeX - 16}" y="162" width="32" height="26" fill="${t.paper}"/>
${lucide("plane", planeX - 12, 163, 24, t.gold, 1.6)}
<path d="M${lineB} 168.5L${lineB + 8} 174.5L${lineB} 180.5" fill="none" stroke="${t.line}" stroke-width="1.5"/>
<text x="${CUT - 28}" y="192" text-anchor="end" font-family="${SANS}" font-size="58" font-weight="700" letter-spacing="-1" fill="${t.ink}">${dest.code}</text>
<text x="${CUT - 28}" y="214" text-anchor="end" font-family="${SANS}" font-size="13" fill="${t.muted}">${dest.name}</text>
<path d="M${L} 238.5H${CUT - 28}" stroke="${t.line}"/>
${fields.map(([l, v], i) => label(L + i * 134, 264, l) + value(L + i * 134, 287, v, 15)).join("")}
<path d="M${CUT} 26V${H - 26}" stroke="${t.line}" stroke-width="1.5" stroke-dasharray="3 5"/>
<image href="${d.photo}" x="${sx - 9}" y="76" width="96" height="96" clip-path="url(#ph)" preserveAspectRatio="xMidYMid slice"/>
<rect x="${sx + 0.5}" y="76.5" width="77" height="95" rx="8" fill="none" stroke="${t.line}"/>
${label(sx + 92, 94, "PASSENGER")}${value(sx + 92, 118, "ZAKI", 17)}
${label(sx + 92, 146, "FROM · TO")}${value(sx + 92, 168, `BDJ → ${dest.code}`, 15)}
${bars}
<text x="${sx}" y="288" font-family="${MONO}" font-size="9.5" letter-spacing="1" fill="${t.muted}">${fmt(d.contributions)} CONTRIBUTIONS · 12 MO</text>`);
}

// ---------------------------------------------------------------- pull requests by month
function pullRequests(t, d) {
  const W = 840, H = 236, top = 8, ch = 216, stub = 96, x = 8, cut = x + stub;
  const total = d.months.reduce((n, m) => n + m.prs, 0);
  const max = Math.max(...d.months.map((m) => m.prs), 1);
  const cx0 = 392, cx1 = 804, base = top + 164, plotH = 112;
  const step = (cx1 - cx0) / d.months.length, bw = 20;
  const bars = d.months.map((m) => {
    const bx = cx0 + d.months.indexOf(m) * step + (step - bw) / 2;
    const h = m.prs === 0 ? 0 : Math.max(3, (plotH * m.prs) / max);
    const r = Math.min(4, h / 2);
    const bar = h
      ? `<path d="M${bx} ${base}V${base - h + r}Q${bx} ${base - h} ${bx + r} ${base - h}H${bx + bw - r}Q${bx + bw} ${base - h} ${bx + bw} ${base - h + r}V${base}Z" fill="${t.bar}"><title>${MONTH[m.month]}: ${m.prs} pull requests</title></path>`
      : `<rect x="${bx}" y="${base - 1.5}" width="${bw}" height="1.5" rx="0.75" fill="${t.line}"/>`;
    const peak = m.prs === max ? `<text x="${bx + bw / 2}" y="${base - h - 8}" text-anchor="middle" font-family="${SANS}" font-size="12" font-weight="600" fill="${t.ink}">${fmt(m.prs)}</text>` : "";
    return `${bar}<text x="${bx + bw / 2}" y="${base + 20}" text-anchor="middle" font-family="${MONO}" font-size="9.5" fill="${t.muted}">${MONTH[m.month][0]}</text>${peak}`;
  }).join("");
  return svg(W, H, `Pull requests: ${fmt(total)} in the last 12 months, ${fmt(d.allTime)} all time`, `
<defs>
  ${SHADOW}
  <mask id="n"><rect width="${W}" height="${H}" fill="#fff"/><circle cx="${cut}" cy="${top}" r="12" fill="#000"/><circle cx="${cut}" cy="${top + ch}" r="12" fill="#000"/></mask>
  <clipPath id="c"><rect x="${x}" y="${top}" width="${W - 16}" height="${ch}" rx="18"/></clipPath>
</defs>
<g mask="url(#n)" filter="url(#sh)">
  <rect x="${x}" y="${top}" width="${W - 16}" height="${ch}" rx="18" fill="${t.paper}"/>
  <g clip-path="url(#c)"><rect x="${x}" y="${top}" width="${stub}" height="${ch}" fill="${t.band}"/></g>
  <rect x="${x + 0.5}" y="${top + 0.5}" width="${W - 17}" height="${ch - 1}" rx="17.5" fill="none" stroke="${t.outline}"/>
</g>
${lucide("git-pull-request", x + stub / 2 - 16, top + ch / 2 - 16, 32, t.gold, 1.8)}
<path d="M${cut} ${top + 20}V${top + ch - 20}" stroke="${t.line}" stroke-width="1.5" stroke-dasharray="3 5"/>
<text x="${cut + 28}" y="${top + 44}" font-family="${MONO}" font-size="10" letter-spacing="1.6" fill="${t.muted}">PULL REQUESTS</text>
<text x="${cut + 26}" y="${top + 100}" font-family="${SANS}" font-size="50" font-weight="700" letter-spacing="-1.2" fill="${t.ink}">${fmt(total)}</text>
<text x="${cut + 28}" y="${top + 124}" font-family="${MONO}" font-size="10" letter-spacing="1" fill="${t.muted}">LAST 12 MONTHS</text>
<path d="M${cut + 28} ${top + 148}.5H${cut + 228}" stroke="${t.line}"/>
<text x="${cut + 28}" y="${top + 174}" font-family="${SANS}" font-size="15" font-weight="600" fill="${t.ink}">${fmt(d.allTime)}</text>
<text x="${cut + 28 + 10 + fmt(d.allTime).length * 8.4}" y="${top + 174}" font-family="${MONO}" font-size="10" letter-spacing="1" fill="${t.muted}">ALL TIME</text>
<path d="M${cx0} ${base}.5H${cx1}" stroke="${t.line}"/>
${bars}`);
}

// ---------------------------------------------------------------- new projects
function projects(t) {
  const W = 840, top = 8, stub = 96, x = 8, w = 824, cut = x + stub;
  const head = 58, rowH = 82, rows = Math.ceil(PROJECTS.length / 2), h = head + rows * rowH + 14, H = h + 20;
  const { defs, shape } = ticket(t, x, top, w, h, stub, 12);
  const gx = cut + 28, colW = (x + w - 24 - gx) / 2;
  const cells = PROJECTS.map((p, i) => {
    const cx = gx + (i % 2) * colW + (i % 2 ? 20 : 0), cy = top + head + Math.floor(i / 2) * rowH;
    return `<rect x="${cx}" y="${cy + 6}" width="26" height="26" rx="7" fill="none" stroke="${t.line}"/>
${lucide(p.icon, cx + 5, cy + 11, 16, t.gold, 1.8)}
<text x="${cx + 36}" y="${cy + 22}" font-family="${SANS}" font-size="15" font-weight="600" fill="${t.ink}">${p.name}</text>
<text x="${cx + 36}" y="${cy + 42}" font-family="${SANS}" font-size="12.5" fill="${t.muted}">${esc(p.desc)}</text>
<circle cx="${cx + 36.5}" cy="${cy + 60}" r="4" fill="${LANG[p.lang]}"/><text x="${cx + 46}" y="${cy + 64}" font-family="${MONO}" font-size="10.5" fill="${t.muted}">${p.lang}${p.site ? ` · ${p.site}` : ""}</text>`;
  }).join("");
  const grid = [];
  for (let r = 1; r < rows; r++) grid.push(`M${gx} ${top + head + r * rowH - 6}.5H${x + w - 24}`);
  grid.push(`M${gx + colW + 4}.5 ${top + head + 4}V${top + head + rows * rowH - 14}`);
  return svg(W, H, `New projects: ${PROJECTS.map((p) => `${p.name}, ${p.desc}`).join("; ")}`, `
<defs>${SHADOW}${defs}</defs>
${shape}
${lucide("package", x + stub / 2 - 16, top + h / 2 - 22, 32, t.gold, 1.8)}
<text x="${x + stub / 2}" y="${top + h / 2 + 30}" text-anchor="middle" font-family="${MONO}" font-size="9.5" letter-spacing="1.6" fill="${t.gold}">NEW</text>
<text x="${gx}" y="${top + 36}" font-family="${MONO}" font-size="10" letter-spacing="1.6" fill="${t.muted}">NEW PROJECTS</text>
<text x="${x + w - 24}" y="${top + 36}" text-anchor="end" font-family="${MONO}" font-size="10" letter-spacing="1.6" fill="${t.muted}">${PROJECTS_LABEL}</text>
<path d="${grid.join("")}" stroke="${t.line}"/>
${cells}`);
}

// ---------------------------------------------------------------- tech stack, in brand colors kept readable
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (h) => {
  const [r, g, b] = rgb(h).map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [p, q] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (p + 0.05) / (q + 0.05);
};
const mix = (a, b, f) => `#${rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * f).toString(16).padStart(2, "0")).join("")}`;
function readable(color, surface, dark) {
  if (!color) return null;
  let c = color, f = 0;
  while (contrast(c, surface) < 3 && f < 1) c = mix(color, dark ? "#ffffff" : "#000000", (f += 0.05));
  return c;
}

function stack(t, mode) {
  const W = 840, H = 168, top = 8, h = 148, w = 824, stub = 96, x = 8, cut = x + stub;
  const { defs, shape } = ticket(t, x, top, w, h, stub, 12);
  const x0 = cut + 28, step = (x + w - 24 - x0) / STACK.length;
  const icons = STACK.map(([slug, label, color], i) => {
    const cx = x0 + step * i + step / 2;
    return `${brand(slug, cx - 14, top + 56, 28, readable(color, t.paper, mode === "dark") ?? t.ink)}<text x="${cx}" y="${top + 112}" text-anchor="middle" font-family="${MONO}" font-size="10" fill="${t.muted}">${label}</text>`;
  }).join("");
  return svg(W, H, `Tech stack: ${STACK.map((s) => s[1]).join(", ")}`, `
<defs>${SHADOW}${defs}</defs>
${shape}
${lucide("layers", x + stub / 2 - 16, top + h / 2 - 16, 32, t.gold, 1.8)}
<text x="${x0}" y="${top + 34}" font-family="${MONO}" font-size="10" letter-spacing="1.6" fill="${t.muted}">TECH STACK</text>
${icons}`);
}

// ---------------------------------------------------------------- link cards, three per row
// LinkedIn isn't in simple-icons, so the "in" mark is drawn here.
const linkedin = (x, y, s, fill, cutout) => `<g transform="translate(${x} ${y}) scale(${s / 24})">
<rect width="24" height="24" rx="4" fill="${fill}"/>
<circle cx="6.6" cy="6.6" r="1.9" fill="${cutout}"/><rect x="4.9" y="9.6" width="3.4" height="9.9" fill="${cutout}"/>
<path d="M10.4 9.6h3.2v1.5c.5-.9 1.6-1.8 3.3-1.8 3.2 0 3.8 2.1 3.8 4.8v5.4h-3.4v-4.8c0-1.2 0-2.6-1.6-2.6s-1.9 1.2-1.9 2.5v4.9h-3.4z" fill="${cutout}"/></g>`;

function link(t, l, index) {
  const W = 280, H = 112, top = 8, h = 92, stub = 64, w = (824 - 16) / 3;
  const x = 8 + index * (w + 8) - index * 280, cut = x + stub;
  const { defs, shape } = ticket(t, x, top, w, h, stub, 9);
  const icon = l.icon === "globe" ? lucide("globe", x + stub / 2 - 12, top + h / 2 - 12, 24, t.gold, 1.8)
    : l.icon === "x" ? brand("x", x + stub / 2 - 11, top + h / 2 - 11, 22, t.gold)
    : linkedin(x + stub / 2 - 12, top + h / 2 - 12, 24, t.gold, t.band);
  return svg(W, H, `${l.label}: ${l.value}`, `
<defs>${SHADOW}${defs}</defs>
${shape}
${icon}
<text x="${cut + 20}" y="${top + 38}" font-family="${MONO}" font-size="10" letter-spacing="1.6" fill="${t.muted}">${l.label}</text>
<text x="${cut + 20}" y="${top + 62}" font-family="${SANS}" font-size="16" font-weight="600" fill="${t.ink}">${l.value}</text>
<text x="${x + w - 18}" y="${top + 62}" text-anchor="end" font-family="${SANS}" font-size="16" fill="${t.muted}">↗</text>`);
}

// ---------------------------------------------------------------- write everything
const d = await loadData();
mkdirSync(`${ROOT}assets/links`, { recursive: true });
for (const [mode, t] of Object.entries(THEMES)) {
  writeFileSync(`${ROOT}assets/boarding-pass-${mode}.svg`, boardingPass(t, d));
  writeFileSync(`${ROOT}assets/pull-requests-${mode}.svg`, pullRequests(t, d));
  writeFileSync(`${ROOT}assets/projects-${mode}.svg`, projects(t));
  writeFileSync(`${ROOT}assets/tech-stack-${mode}.svg`, stack(t, mode));
  LINKS.forEach((l, i) => writeFileSync(`${ROOT}assets/links/${l.file}-${mode}.svg`, link(t, l, i)));
}
console.log(`repos ${d.repos} · contributions ${fmt(d.contributions)} · PRs 12 mo ${fmt(d.months.reduce((n, m) => n + m.prs, 0))} · PRs all time ${fmt(d.allTime)}`);
