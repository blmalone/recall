// Original landscape. Reproducible, with no external assets or network requests.
import sharp from "sharp";
import { writeFile } from "node:fs/promises";
let seed = 715;
function rand() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
}
const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join("");
const svg = (w, h, body) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  );
const w = 1800,
  h = 800;
let body = `<defs>
<linearGradient id="sky" x2="0" y2="1"><stop stop-color="#ccdef6"/><stop offset=".5" stop-color="#fff4e3"/><stop offset="1" stop-color="#a3c7e8"/></linearGradient>
<linearGradient id="water" x2="0" y2="1"><stop stop-color="#ebf3fb"/><stop offset="1" stop-color="#94bbdf"/></linearGradient>
</defs><rect width="100%" height="100%" fill="url(#sky)"/><circle cx="1150" cy="236" r="82" fill="#f4aa70"/>`;
body += range(
  60,
  () =>
    `<ellipse cx="${rand() * w}" cy="${rand() * 265 + 105}" rx="${rand() * 280}" ry="${rand() * 6}" fill="#fff8ee" opacity=".12"/>`,
);
function tree(x, y, size) {
  let d = "M0 0";
  for (let j = 1; j <= 27; j++) {
    const b = j / 27;
    d +=
      " L" +
      b * (0.06 + rand() * 0.14) +
      " " +
      (b + rand() * 0.05) +
      " L" +
      b * 0.055 +
      " " +
      (b - 0.05);
  }
  d += " L0 1Z";
  return `<g transform="translate(${x},${y}) scale(${size}) translate(0 -1)"><path d="${d}"/><path d="${d}" transform="scale(-1,1)"/></g>`;
}
function ridge(points, color, bottom, rough, trees = 0, fade = 0.5) {
  const heights = Array(w + 1);
  function step(x, y, x2, y2, jag) {
    heights[x] = y;
    heights[x2] = y2;
    if (x2 - x <= 1) return;
    const mid = Math.floor((x + x2) / 2);
    const val = (y + y2) / 2 + (rand() - 0.5) * jag;
    step(x, y, mid, val, jag * 0.66);
    step(mid, val, x2, y2, jag * 0.66);
  }
  for (let i = 1; i < points.length; i++)
    step(...points[i - 1], ...points[i], rough);
  const id = "r" + color.slice(1);
  body += `<defs><linearGradient id="${id}" x2="0" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="#e4eefb" stop-opacity="${fade}"/></linearGradient></defs>`;
  body += `<g fill="${color}"><path d="M0 ${bottom} ${heights.map((y, i) => i + "," + Math.min(bottom, Math.round(y))).join(" ")} L1800 ${bottom}Z"/>`;
  if (trees)
    body += range(Math.floor((w * 5) / Math.sqrt(trees)), () => {
      const x = Math.floor(rand() * w);
      return heights[x] > bottom
        ? ""
        : tree(x, heights[x] + trees * 0.1, trees * (0.16 + rand() ** 4));
    });
  body += "</g>";
  body += `<path opacity="${fade}" fill="url(#${id})" d="M0 ${bottom} ${heights.map((y, i) => i + "," + Math.min(bottom, Math.round(y))).join(" ")} L1800 ${bottom}Z"/>`;
}
ridge(
  [
    [0, 380],
    [690, 303],
    [806, 342],
    [907, 290],
    [970, 309],
    [1072, 360],
    [1200, 327],
    [1270, 300],
    [1420, 214],
    [1520, 260],
    [1620, 195],
    [1800, 250],
  ],
  "#afc5e2",
  600,
  62,
  0,
  0.88,
);
ridge(
  [
    [0, 350],
    [405, 240],
    [670, 302],
    [892, 360],
    [1010, 406],
    [1172, 452],
    [1480, 335],
    [1800, 251],
  ],
  "#87a9d1",
  597,
  55,
  0,
  0.86,
);
ridge(
  [
    [0, 420],
    [670, 506],
    [920, 468],
    [1175, 411],
    [1270, 382],
    [1433, 339],
    [1580, 290],
    [1800, 203],
  ],
  "#678ebf",
  598,
  44,
  10,
  0.93,
);
ridge(
  [
    [0, 200],
    [380, 284],
    [695, 368],
    [836, 396],
    [992, 480],
    [1132, 519],
    [1370, 572],
    [1800, 539],
  ],
  "#517eb5",
  597,
  32,
  17,
  0.9,
);
ridge(
  [
    [0, 609],
    [670, 618],
    [967, 545],
    [1238, 508],
    [1445, 437],
    [1615, 370],
    [1800, 339],
  ],
  "#365f99",
  600,
  40,
  24,
  0.85,
);
body += '<rect y="590" width="1800" height="210" fill="url(#water)"/>';
body += range(
  550,
  () =>
    `<ellipse cx="${rand() * w}" cy="${590 + rand() * 211}" rx="${rand() * 85}" ry="${rand() * 1.9}" fill="${rand() > 0.45 ? "#fff" : "#608cc4"}" opacity=".26"/>`,
);
ridge(
  [
    [0, 290],
    [500, 408],
    [755, 499],
    [823, 525],
    [958, 602],
    [1090, 633],
    [1340, 697],
    [1800, 730],
  ],
  "#3d6ba2",
  634,
  30,
  35,
  0.6,
);
ridge(
  [
    [0, 675],
    [960, 677],
    [1250, 649],
    [1390, 603],
    [1500, 532],
    [1590, 520],
    [1724, 440],
    [1800, 423],
  ],
  "#24518a",
  657,
  30,
  53,
  0.55,
);
ridge(
  [
    [0, 445],
    [435, 508],
    [700, 566],
    [855, 655],
    [990, 719],
    [1250, 808],
    [1800, 960],
  ],
  "#254e82",
  840,
  38,
  67,
  0.42,
);
ridge(
  [
    [0, 975],
    [840, 924],
    [1040, 835],
    [1210, 755],
    [1392, 721],
    [1490, 680],
    [1690, 589],
    [1800, 531],
  ],
  "#193f71",
  900,
  40,
  105,
  0.2,
);
body +=
  '<g fill="#183c68">' +
  [1592, 1635, 1670, 1715, 1760, 1795]
    .map((x, i) => tree(x, 708 - i * 21, 130 + rand() * 157))
    .join("") +
  "</g>";
for (const [x, y, s] of [
  [845, 218, 1.1],
  [915, 171, 1.33],
  [962, 207, 0.75],
  [791, 188, 0.71],
  [888, 247, 0.55],
]) {
  body += `<path transform="translate(${x},${y}) scale(${s}) rotate(-12)" d="M-20 -6Q-9 -9 0 1Q8 -9 21 -6Q10 -6 0 6Q-10 -5 -20 -6Z" fill="#25476e"/>`;
}
const pixels = await sharp(svg(w, h, body))
  .removeAlpha()
  .raw()
  .toBuffer();
for (let i = 0; i < pixels.length; i += 3) {
  const n = (rand() + rand() - 1) * 26;
  for (let j = 0; j < 3; j++)
    pixels[i + j] = Math.min(255, Math.max(0, pixels[i + j] + n));
}
await sharp(pixels, { raw: { width: w, height: h, channels: 3 } })
  .webp({ quality: 89 })
  .toFile("public/lake.webp");
const logo = svg(
  512,
  512,
  `<rect width="512" height="512" rx="116" fill="#335fd9"/><g stroke="#fff" stroke-width="28" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M95 302L256 394L417 302M95 232L256 324L417 232M95 162L256 254L417 162L256 74Z" transform="translate(0 20)"/></g>`,
);
await writeFile("public/mark.svg", logo);
for (const size of [180, 192, 512])
  await sharp(logo)
    .resize(size)
    .png()
    .toFile("public/icon-" + size + ".png");
