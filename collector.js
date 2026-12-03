'use strict';

/**
 * 温州「土地纠纷 × 独生子女」公开裁判文书采集器
 *
 * 数据源：公开搜索引擎可检索到的裁判文书转载页（裁判文书网 / 天眼查 / 法律快车 /
 * 找法网 / 维基文库 / 北大法宝等公开页面）。仅采集公开可见的摘要与案号，
 * 不登录、不绕过任何反爬、不访问需要授权的数据库。
 *
 * 用法：
 *   node collector.js                 单次采集
 *   node collector.js --loop          常驻，每 6 小时采集一次
 *   node collector.js --query "关键词" 自定义关键词
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const CASE_FILE = path.join(DATA_DIR, 'cases.json');
const LOG_FILE = path.join(DATA_DIR, 'collect.log');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// 案号：(2018)浙0382民初10787号 / (2015)温乐虹民初第76号 / （2024）浙03民终1734号
const CASE_NO_RE = /[（(](\d{4})[）)]\s*([^\s（()）]{1,18}?)\s*(民初|民终|民再|民申|民特|行初|行终|执初|执异)\s*(?:第)?\s*(\d+)\s*号/g;

// 温州地区关键词（覆盖市本级与主要区县）
const AREAS = [
  '温州', '乐清', '瑞安', '永嘉', '洞头', '苍南', '平阳', '泰顺', '文成',
  '鹿城', '龙湾', '瓯海'
];

// 主题组合：土地纠纷 + 独生子女
const TOPICS = [
  '独生子女 征地补偿 双份 判决书',
  '独生子女 承包地征收补偿费用分配纠纷 判决书',
  '独生子女 侵害集体经济组织成员权益纠纷 判决',
  '独生子女光荣证 土地补偿款 分配 案例',
  '温州 独生子女 土地纠纷 案号'
];

const TARGET_HINT = /(裁判文书|判决书|裁定书|案例|诉讼|法律快车|找法|天眼查|爱企查|维基文库|北大法宝|法院)/;
const EXCLUDE_HINT = /(招聘|广告|培训|律师咨询电话|免费法律咨询)/;

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch (e) { /* ignore */ }
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function normalizeNo(m) {
  // m: [full, year, court, type, num]
  const year = m[1];
  const court = m[2].replace(/\s/g, '');
  const type = m[3];
  const num = m[4];
  const hadDi = /第\d+\s*号$/.test(m[0]);
  return `(${year})${court}${type}${hadDi ? '第' : ''}${num}号`;
}

function extractCaseNos(text) {
  const out = [];
  CASE_NO_RE.lastIndex = 0;
  let m;
  while ((m = CASE_NO_RE.exec(text)) !== null) {
    out.push(normalizeNo(m));
  }
  return [...new Set(out)];
}

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeEntities(s) {
  return String(s)
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, '').trim();
}

function guessDistrict(text) {
  const order = ['乐清', '瑞安', '永嘉', '洞头', '苍南', '平阳', '泰顺', '文成', '鹿城', '龙湾', '瓯海'];
  for (const a of order) if (text.includes(a)) return a;
  if (/温州/.test(text)) {
    if (/洞头/.test(text)) return '洞头';
    return '温州市本级';
  }
  return '温州地区';
}

function guessCourt(no, text) {
  const code = no.match(/\)\s*([^\s）)]+)/);
  const c = code ? code[1] : '';
  if (/浙03/.test(c)) return '温州市中级人民法院';
  if (/浙0382|温乐/.test(c)) return '乐清市人民法院';
  if (/浙0381|温瑞/.test(c)) return '瑞安市人民法院';
  if (/温洞/.test(c)) return '温州市洞头区人民法院';
  if (/浙0302/.test(c)) return '温州市鹿城区人民法院';
  if (/浙民再/.test(c)) return '浙江省高级人民法院';
  if (text.includes('中级人民法院')) return '温州市中级人民法院';
  if (text.includes('人民法院')) {
    const m = text.match(/([\u4e00-\u9fa5]{2,12}(?:市|区|县)人民法院)/);
    if (m) return m[1];
  }
  return '未标注';
}

function buildQueries(extra) {
  const qs = [];
  for (const topic of TOPICS) {
    qs.push(`温州 ${topic}`);
  }
  for (const area of AREAS.slice(1, 7)) {
    qs.push(`${area} 独生子女 征地补偿 判决书 案号`);
  }
  if (extra) qs.unshift(extra);
  return [...new Set(qs)];
}

async function fetchText(url, timeout = 12000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
    signal: AbortSignal.timeout(timeout)
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.text();
}

// 三个公开引擎，任一可用即可；结果互相补充
const ENGINES = [
  {
    name: 'sogou',
    search: (q) => `https://www.sogou.com/web?query=${encodeURIComponent(q)}`,
    parse: (html) => {
      const items = [];
      const re = /<h3[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h3>/g;
      let m;
      while ((m = re.exec(html)) !== null && items.length < 12) {
        items.push({ url: m[1], title: decodeEntities(m[2]) });
      }
      return items;
    }
  },
  {
    name: 'baidu',
    search: (q) => `https://www.baidu.com/s?wd=${encodeURIComponent(q)}`,
    parse: (html) => {
      const items = [];
      const re = /<h3[^>]*class="[^"]*t[^"]*"[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
      let m;
      while ((m = re.exec(html)) !== null && items.length < 12) {
        items.push({ url: m[1], title: decodeEntities(m[2]) });
      }
      return items;
    }
  },
  {
    name: 'bing',
    search: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}&count=20`,
    parse: (html) => {
      const items = [];
      const re = /<li class="b_algo"[\s\S]*?<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
      let m;
      while ((m = re.exec(html)) !== null && items.length < 12) {
        items.push({ url: m[1], title: decodeEntities(m[2]) });
      }
      return items;
    }
  }
];

function loadCases() {
  try {
    return JSON.parse(fs.readFileSync(CASE_FILE, 'utf8'));
  } catch (e) {
    return [];
  }
}

function saveCases(cases) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CASE_FILE, JSON.stringify(cases, null, 2), 'utf8');
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) { return {}; }
}

function saveState(s) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2), 'utf8');
}

// 温州法院代字 / 明确温州地名才收；外省案号一律不收
function isWenzhou(no, text) {
  if (/\)\s*(浙03|浙0?3\d{2}|温[乐瑞洞鹿龙瓯苍平泰文永])\d*/i.test(no)) return true;
  if (/\)\s*(浙\d{4}|沪|京|黔|豫|湘|陕|粤|苏|鲁|川|渝|鄂|皖|闽|赣|冀|晋|辽|吉|黑|甘|青|宁|新|桂|琼|云|贵|津)/i.test(no)) return false;
  return /温州|乐清|瑞安|永嘉|洞头|苍南|平阳|泰顺|文成|鹿城|龙湾|瓯海/.test(text);
}

function makeCase(no, context, sourceUrl, sourceName) {
  const year = Number(no.match(/\((\d{4})\)/)[1]);
  const title = (context.title || '').slice(0, 160);
  const plain = stripHtml(context.snippet || context.title || '');
  const combined = plain + ' ' + title;
  const isOnlyChild = /独生子女|独生女|计划生育|光荣证/.test(combined);
  const isLand = /土地|征地|征收|补偿|承包|集体经济|宅基地/.test(combined);
  return {
    caseNo: no,
    year,
    title: title || no,
    court: guessCourt(no, combined),
    district: guessDistrict(combined + no),
    cause: /承包地征收补偿费用分配纠纷/.test(plain + title) ? '承包地征收补偿费用分配纠纷'
      : /侵害集体经济组织成员权益纠纷/.test(plain + title) ? '侵害集体经济组织成员权益纠纷'
        : /土地/.test(plain + title) ? '土地纠纷相关' : '民事纠纷相关',
    procedure: /民终|行终/.test(no) ? '二审' : /民再/.test(no) ? '再审' : '一审',
    onlyChild: isOnlyChild,
    landDispute: isLand,
    summary: plain.slice(0, 300),
    source: sourceName,
    sourceUrl,
    addedAt: Date.now()
  };
}

async function collectOnce(extraQuery) {
  const cases = loadCases();
  const byNo = new Map(cases.map((c) => [c.caseNo, c]));
  const queries = buildQueries(extraQuery);
  let added = 0;
  let scanned = 0;

  for (const q of queries) {
    log(`搜索：${q}`);
    let items = [];
    for (const eng of ENGINES) {
      try {
        const html = await fetchText(eng.search(q));
        items = eng.parse(html);
        if (items.length) { log(`  ${eng.name} 得到 ${items.length} 条结果`); break; }
      } catch (e) {
        log(`  ${eng.name} 不可用：${e.message.slice(0, 60)}`);
      }
      await sleep(300);
    }

    // 搜索结果页本身可能就含案号
    for (const it of items) {
      scanned++;
      const context = { title: it.title, snippet: '' };
      const nos = extractCaseNos(it.title);
      for (const no of nos) {
        if (!byNo.has(no) && isWenzhou(no, it.title)) {
          byNo.set(no, makeCase(no, context, it.url, '搜索结果'));
          added++;
          log(`  + 新案号 ${no}`);
        }
      }

      // 跟进详情页（仅公开页面，控制数量与频率）
      let href = it.url;
      if (/baidu\.com\/link\?url=/.test(href)) {
        try {
          const r = await fetch(href, {
            headers: { 'User-Agent': UA }, redirect: 'follow',
            signal: AbortSignal.timeout(10000)
          });
          href = r.url;
        } catch (e) { /* keep original */ }
      }
      if (!/^https?:\/\//.test(href)) continue;
      try {
        const html = await fetchText(href, 10000);
        const plain = stripHtml(html);
        if (!TARGET_HINT.test(plain.slice(0, 3000))) continue;
        if (EXCLUDE_HINT.test(plain.slice(0, 500))) continue;
        const nos2 = extractCaseNos(plain);
        for (const no of nos2) {
          if (!byNo.has(no) && isWenzhou(no, plain.slice(0, 2500))) {
            const snippetIdx = plain.indexOf(no);
            const snippet = plain.slice(Math.max(0, snippetIdx - 200), snippetIdx + 500);
            byNo.set(no, makeCase(no, { title: it.title, snippet }, href, new URL(href).hostname));
            added++;
            log(`  + 新案号 ${no}`);
          }
        }
      } catch (e) { /* 详情页失败不影响整体 */ }
      await sleep(250);
    }
    await sleep(600);
  }

  const merged = [...byNo.values()].sort((a, b) => b.year - a.year);
  saveCases(merged);
  saveState({ lastCollect: Date.now(), total: merged.length });
  log(`采集完成：扫描 ${scanned} 条结果，新增 ${added} 个案件，累计 ${merged.length} 个`);
  return { added, total: merged.length };
}

function seedIfEmpty() {
  if (fs.existsSync(CASE_FILE)) return;
  saveCases([]);
}

async function main() {
  seedIfEmpty();
  const args = process.argv.slice(2);
  const loop = args.includes('--loop');
  const qi = args.indexOf('--query');
  const extra = qi >= 0 ? args[qi + 1] : '';

  await collectOnce(extra);

  if (loop) {
    const interval = 6 * 60 * 60 * 1000;
    log(`常驻模式：每 6 小时采集一次`);
    setInterval(() => collectOnce(extra).catch((e) => log('采集异常：' + e.message)), interval);
  }
}

main().catch((e) => { log('致命错误：' + e.stack); process.exit(1); });

module.exports = { collectOnce, extractCaseNos, loadCases };
