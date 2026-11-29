/**
 * 反馈区视觉一致性对照页（仅开发用，不进发布包）。
 *
 * 起因：用户抽查三个插件后说「样式还是不一样，连 hover 交互都不一样」。
 * 根因是视觉层从来没统一过——feedback-ui 只统一了行为，CSS 是六个插件各抄
 * 一份（按钮 26/30/32/34/36px，cli 甚至是内联 style 因而没有 hover）。
 *
 * 这个脚本把六个插件的反馈区放进同一页渲染，用同一份参考 CSS，
 * 截成一张图供人眼对照。断言能查「类名有没有 CSS」，查不出「看起来是不是一套」。
 *
 *   node scripts/feedback-gallery.mjs          # 生成 .tmp/feedback-gallery.html
 *   node scripts/feedback-gallery.mjs --shot   # 顺带用 headless Chrome 截图
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGINS = path.join(HERE, "..", "..");
const OUT_DIR = path.join(HERE, "..", ".tmp");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";

// 反馈区的规则是**运行时**由 feedbackCss() 生成的：产物里只有
// `${feedbackCss("gt", {...})}` 这段调用，规则文本并不在 main.js 里。
// 所以对照页必须拿真实的调用参数去求值，否则抽出来的是空的。
const require = createRequire(path.join(PLUGINS, "ccgui-plugin-github-trending", "x.mjs"));
const { feedbackCss } = await import(pathToFileURL(
  require.resolve("ccgui-plugin-shared/feedback-style"),
).href);
const { settingsCss } = await import(pathToFileURL(
  require.resolve("ccgui-plugin-shared/settings-style"),
).href);

/** 把 main.js 里所有 `feedbackCss("xx", {...})` 调用还原成真实的 CSS 文本。 */
function generatedCss(src) {
  const out = [];
  for (const m of src.matchAll(/feedbackCss\s*\(\s*(["'][A-Za-z0-9]+["'])\s*,\s*(\{[\s\S]*?\})\s*\)/g)) {
    // 参数来自插件自己的源码，是可信输入（本地仓库，非下载物）。
    // 用 Function 只为求这个对象字面量的值，不执行任何插件逻辑。
    const args = new Function("return [" + m[1] + "," + m[2] + "]")();
    out.push(feedbackCss(args[0], args[1]));
  }
  return out.join("\n");
}

/** 同上，还原 `settingsCss("xx", {...})`。 */
function generatedSettingsCss(src) {
  const out = [];
  for (const m of src.matchAll(/settingsCss\s*\(\s*(["'][A-Za-z0-9]+["'])\s*,\s*(\{[\s\S]*?\})\s*\)/g)) {
    const args = new Function("return [" + m[1] + "," + m[2] + "]")();
    out.push(settingsCss(args[0], args[1]));
  }
  return out.join("\n");
}

const CASES = [
  { dir: "ccgui-plugin-github-trending", label: "每日热点", prefix: "gt" },
  { dir: "ccgui-plugin-worklog", label: "工作志", prefix: "wl" },
  { dir: "ccgui-plugin-slash-palette", label: "斜杠命令", prefix: "sp" },
  { dir: "ccgui-plugin-workspace-config", label: "工作区配置", prefix: "wc" },
  { dir: "ccgui-plugin-leetcode", label: "力扣", prefix: "lc" },
  { dir: "ccgui-plugin-cli-install-audit", label: "CLI 安装检测", prefix: "cli" },
];

/** 从插件产物里抠出注入的 CSS（模板字符串 / 拼接后的常量）。 */
function extractCss(src) {
  const found = [];
  for (const m of src.matchAll(/const\s+(?:CSS|UI_CSS)\s*=\s*`([\s\S]*?)`;/g)) found.push(m[1]);
  return found.join("\n");
}

const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * 按 feedback-ui 的结构手写一份静态 DOM——对照页只关心外观。
 * 六个插件现在都是同一套外壳（标题 + 说明 + 外框卡片），所以这里只有一种写法。
 * 留 bare 参数只为将来有插件确实要自己出外壳时能对照。
 */
function markup(prefix, { bare = false } = {}) {
  const c = (n) => prefix + "-feedback-" + n;
  const controls = `
  <textarea class="${c("text")}" rows="3" placeholder="描述问题或建议…（最多 1000 字）"></textarea>
  <div class="${c("row")}">
    <span class="${c("count")}">0 / 1000</span>
    <span class="${c("quota")}">每个插件每两天可提交 1 条反馈<button type="button" class="${c("quota-retry")}">重试</button></span>
  </div>
  <div class="${c("actions")}">
    <a class="${c("issue")}" href="#">通过 GitHub 提 Issue</a>
    <button type="button" class="${c("send")}">发送反馈</button>
  </div>
  <p class="${c("status")} is-ok">反馈已发送，谢谢</p>`;
  if (bare) {
    return `
<div class="${c("wrap")}">
<div class="${c("section")}">
  <div class="${c("label")}"><h2>反馈</h2><p>遇到问题或想提建议，两种方式任选其一。</p></div>
  <div class="${c("panel")}">${controls}</div>
</div>
</div>`;
  }
  return `
<div class="${c("wrap")}">
<section class="${c("section")}">
  <div class="${c("label")}"><h2>反馈</h2><p>遇到问题或想提建议，两种方式任选其一。</p></div>
  <div class="${c("panel")}">${controls}</div>
</section>
</div>`;
}

const cssBlocks = [];
const cards = [];
for (const c of CASES) {
  const mainPath = path.join(PLUGINS, c.dir, "main.js");
  const src = fs.readFileSync(mainPath, "utf8");
  const css = extractCss(src);
  const fbCss = generatedCss(src);
  const setCss = generatedSettingsCss(src);
  if (!fbCss.includes("." + c.prefix + "-feedback-")) {
    cssBlocks.push(`/* ${c.dir}：没有找到 feedbackCss(${c.prefix}, ...) 调用 */`);
  }
  // 每个插件的 CSS 各自带 token 定义（--gt-* 等），按原样全量注入，互不干扰。
  cssBlocks.push(`/* ===== ${c.label} ===== */\n` + css + "\n" + setCss + "\n" + fbCss);
  cards.push(`
  <section class="card">
    <h2>${esc(c.label)}</h2>
    <p class="meta">${esc(c.dir)} · prefix=${esc(c.prefix)}</p>
    <div class="${c.prefix}-settings">
      ${markup(c.prefix, { bare: c.bare })}
    </div>
  </section>`);
}

const WIDE = process.argv.includes("--wide");
// --dark：给 <html> 加 .dark 再渲染/截图，验证深色主题下六张卡片同样一致。
// 截图和探针共用这个开关——浅色对不代表深色对，两档都得过。
const DARK = process.argv.includes("--dark");
const html = `<!doctype html><html lang="zh-CN"${DARK ? ' class="dark"' : ""}><head><meta charset="utf-8">
<title>反馈区视觉对照</title>
<style>
  :root { color-scheme: ${DARK ? "dark" : "light"}; }
  body { margin: 0; padding: 28px; background: ${DARK ? "#1a1b1e" : "#f7f8fa"}; color: ${DARK ? "#f2f3f5" : "#0a0a0a"};
         font: 14px/1.6 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  .lead { margin: 0 0 22px; color: ${DARK ? "#9ba1a6" : "#6b6b6b"}; font-size: 13px; }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; }
  /* --wide：单栏铺满 1080px，用来核对「双列」那一档。默认两栏时每格内宽约 586px，
   * 低于 720 的折叠阈值，六个插件全会折成单列，看不出宽屏是否一致。 */
  body.wide .grid { grid-template-columns: minmax(0, 1080px); justify-content: center; }
  .card { background: ${DARK ? "#232428" : "#fff"}; border: 1px solid ${DARK ? "#33353a" : "#e6e6e6"}; border-radius: 12px; padding: 18px; }
  .card h2 { margin: 0 0 2px; font-size: 15px; }
  .meta { margin: 0 0 12px; font-size: 12px; color: ${DARK ? "#9ba1a6" : "#6b6b6b"}; }
  /* 各插件的 token 都补齐，免得参照缺失 */
  ${cssBlocks.join("\n")}
  /* 插件的 scope 选择器（.gt-settings 等）在对照页里也要成立 */
  .card { }
  ${CASES.map((c) => `.card .${c.prefix}-demo { --noop: 0; }`).join("\n")}
</style></head>
<body${WIDE ? ' class="wide"' : ""}>
  <h1>反馈区视觉对照${DARK ? "（深色）" : ""}${WIDE ? "（宽屏 / 双列）" : "（窄屏 / 单列）"}</h1>
  <p class="lead">六个插件渲染同一份结构，全部使用共用视觉层 feedback-style 生成的规则。</p>
  <div class="grid">${cards.join("\n")}</div>
</body></html>`;

fs.mkdirSync(OUT_DIR, { recursive: true });
const suffix = (WIDE ? "-wide" : "") + (DARK ? "-dark" : "");
const out = path.join(OUT_DIR, "feedback-gallery" + suffix + ".html");
fs.writeFileSync(out, html, "utf8");
process.stdout.write("written " + out + "\n");

if (process.argv.includes("--shot")) {
  const png = path.join(OUT_DIR, "feedback-gallery" + suffix + ".png");
  execFileSync(
    CHROME,
    ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2",
     "--window-size=" + (WIDE ? "1180,1900" : "1320,1500"), "--screenshot=" + png, pathToFileURL(out).href],
    { stdio: "inherit" },
  );
  process.stdout.write("shot " + png + "\n");
}

/**
 * 断言「已发送」的颜色在每个插件里都真的解析出来了。
 *
 * 为什么必须跑真浏览器：`var(--gt-positive)` 取不到值**不会报错**，只会静默
 * 回退成继承色。每日热点的正/负色定义在 `.gt-root` 上，而设置页是独立的
 * `.gt-settings` 容器，取不到——于是「反馈已发送，谢谢」在另外五个插件里
 * 是绿的，只有它是黑的。类名检查、token 检查、冒烟全都通过了。
 *
 * 做法：把探针脚本内联进一份临时 HTML，headless 跑完 `--dump-dom`，
 * 从输出的 <pre> 里读回每个 status 元素的 computed color 与父元素色。
 * 两者相同 = 这个插件没给 status 上色，只是继承了正文色。
 */
if (process.argv.includes("--check-colors")) {
  // html 已经按 DARK 决定是否挂 .dark（见上面模板），这里直接用即可。
  // 把检查脚本内联进 HTML，跑完把结果读回来（headless 下不依赖 CDP）。
  const probeHtml = html.replace(
    "</body>",
    `<script>
      window.addEventListener("load", () => {
        const rows = [];
        for (const el of document.querySelectorAll('[class*="feedback-status"]')) {
          if (!/\\bis-ok\\b/.test(el.className)) continue;
          const own = getComputedStyle(el).color;
          const parent = el.parentElement ? getComputedStyle(el.parentElement).color : own;
          rows.push("status|" + el.className + "|" + own + "|" + parent);
        }
        // 卡片底色：六个插件必须同色，否则「背景色不一样」会再次出现。
        for (const el of document.querySelectorAll('[class*="feedback-panel"]')) {
          const bg = getComputedStyle(el).backgroundColor;
          rows.push("card|" + el.className + "|" + bg + "|");
        }
        const pre = document.createElement("pre");
        pre.id = "probe-out";
        pre.textContent = rows.join("\\n");
        document.body.appendChild(pre);
      });
    </script>
    </body>`,
  );
  const probePath = path.join(OUT_DIR, "feedback-gallery-probe.html");
  fs.writeFileSync(probePath, probeHtml, "utf8");
  const dom = execFileSync(
    CHROME,
    ["--headless=new", "--disable-gpu", "--virtual-time-budget=2000", "--dump-dom",
     pathToFileURL(probePath).href],
    { encoding: "utf8" },
  );
  const m = /<pre id="probe-out">([\s\S]*?)<\/pre>/.exec(dom);
  if (!m) {
    process.stdout.write("PROBE_FAILED 没有拿到探针输出\n");
    process.exit(1);
  }
  const lines = m[1].split("\n").filter(Boolean);
  let bad = 0;
  const cardColors = new Map(); // 底色 -> [类名]
  for (const line of lines) {
    const parts = line.split("|");
    if (parts[0] === "status") {
      const [, cls, own, parent] = parts;
      // 取不到 token 时 var() 静默回退成继承色，两者会相等。
      const isSame = own === parent;
      if (isSame) bad++;
      process.stdout.write((isSame ? "SAME " : "ok   ") + cls + "  " + own + " / " + parent + "\n");
    } else if (parts[0] === "card") {
      const [, cls, bg] = parts;
      if (!cardColors.has(bg)) cardColors.set(bg, []);
      cardColors.get(bg).push(cls);
      process.stdout.write("card " + cls + "  " + bg + "\n");
    }
  }
  // 一个都不能是继承色。「已发送」没被染绿就是没接上 token，
  // 属于真 bug，没有「个别插件可以例外」的余地——这正是用户报的那处不一致。
  if (bad > 0) {
    process.stdout.write("RESULT=COLOR_FAIL 继承色 " + bad + " 个（「已发送」没被染绿）\n");
    process.exit(1);
  }
  // 六张卡片必须同色。这是 2026-11-29 用户报的「背景颜色怎么不一样」的直接判据。
  if (cardColors.size > 1) {
    for (const [bg, list] of cardColors) {
      process.stdout.write("  底部不一致：" + bg + " → " + list.join(", ") + "\n");
    }
    process.stdout.write("RESULT=CARD_FAIL 卡片底色有 " + cardColors.size + " 种\n");
    process.exit(1);
  }
  process.stdout.write("RESULT=COLOR_OK 检查 " + lines.length + " 个，继承色 0，卡片底色 " + [...cardColors.keys()].join("") + "\n");
}
