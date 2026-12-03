'use strict';

const $ = (s) => document.querySelector(s);
let current = [];

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function buildUrl() {
  const p = new URLSearchParams();
  const q = $('#q').value.trim();
  const district = $('#district').value;
  const cause = $('#cause').value;
  const onlyChild = $('#onlyChild').value;
  const yearFrom = $('#yearFrom').value;
  const yearTo = $('#yearTo').value;
  const sort = $('#sort').value;
  if (q) p.set('q', q);
  if (district) p.set('district', district);
  if (cause) p.set('cause', cause);
  if (onlyChild) p.set('onlyChild', onlyChild);
  if (yearFrom) p.set('yearFrom', yearFrom);
  if (yearTo) p.set('yearTo', yearTo);
  p.set('sort', sort);
  return '/api/cases?' + p.toString();
}

function renderStats(stats) {
  const items = [
    { n: stats.total, l: '收录案件总数' },
    { n: stats.onlyChild, l: '独生子女相关' },
    { n: Object.keys(stats.districts).length, l: '覆盖区县' },
    { n: Object.keys(stats.causes).length, l: '案由类型' }
  ];
  $('#stats').innerHTML = items.map((i) =>
    `<div class="stat"><div class="n">${i.n}</div><div class="l">${i.l}</div></div>`).join('');
}

function fillOptions(stats, firstLoad) {
  if (!firstLoad) return;
  const ds = Object.keys(stats.districts).sort((a, b) => stats.districts[b] - stats.districts[a]);
  const cs = Object.keys(stats.causes).sort((a, b) => stats.causes[b] - stats.causes[a]);
  $('#district').innerHTML = '<option value="">全部地区</option>' +
    ds.map((d) => `<option value="${esc(d)}">${esc(d)} (${stats.districts[d]})</option>`).join('');
  $('#cause').innerHTML = '<option value="">全部案由</option>' +
    cs.map((c) => `<option value="${esc(c)}">${esc(c)} (${stats.causes[c]})</option>`).join('');
}

function renderCases(cases) {
  current = cases;
  if (!cases.length) {
    $('#caseList').innerHTML = '<li class="empty">没有匹配的案件，试试调整筛选条件或点击「自动采集」</li>';
    return;
  }
  $('#caseList').innerHTML = cases.map((c) => `
    <li class="case-item">
      <div class="case-head">
        <a class="case-no" href="${esc(c.sourceUrl)}" target="_blank" rel="noopener" title="点击核对原始来源">${esc(c.caseNo)}</a>
        <div class="case-title">${esc(c.title)}</div>
      </div>
      <div class="tags">
        <span class="tag court">${esc(c.court)}</span>
        <span class="tag">${esc(c.district)}</span>
        <span class="tag">${esc(c.cause)}</span>
        <span class="tag">${esc(c.procedure)}</span>
        <span class="tag">${c.year}</span>
        ${c.onlyChild ? '<span class="tag child">独生子女相关</span>' : ''}
        ${c.landDispute ? '<span class="tag land">土地纠纷</span>' : ''}
      </div>
      <div class="case-summary">${esc(c.summary)}</div>
      <div class="case-foot">来源：<a href="${esc(c.sourceUrl)}" target="_blank" rel="noopener">${esc(c.source)}</a> · 案号可点击回溯核对</div>
    </li>`).join('');
}

let firstLoad = true;
async function load() {
  const r = await fetch(buildUrl());
  const data = await r.json();
  renderStats(data.stats);
  fillOptions(data.stats, firstLoad);
  firstLoad = false;
  renderCases(data.cases);
  $('#counter').textContent = `显示 ${data.filtered} / ${data.stats.total} 件`;
}

function exportCSV() {
  if (!current.length) { toast('当前没有可导出的案件'); return; }
  const head = ['案号', '案件名称', '法院', '地区', '案由', '审级', '年份', '独生子女相关', '土地纠纷', '摘要', '来源', '来源链接'];
  const rows = current.map((c) => [
    c.caseNo, c.title, c.court, c.district, c.cause, c.procedure, c.year,
    c.onlyChild ? '是' : '否', c.landDispute ? '是' : '否', c.summary, c.source, c.sourceUrl
  ]);
  const csv = '\ufeff' + [head, ...rows].map((r) =>
    r.map((v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = '温州土地纠纷独生子女案件.csv';
  a.click();
  URL.revokeObjectURL(a.href);
  toast('已导出 ' + current.length + ' 条案件');
}

async function loadLog() {
  const r = await fetch('/api/log');
  $('#logBox').textContent = await r.text();
}

async function checkStatus() {
  const r = await fetch('/api/status');
  const s = await r.json();
  const badge = $('#statusBadge');
  badge.textContent = s.collecting ? '采集中…' : '就绪';
  badge.classList.toggle('busy', !!s.collecting);
}

// ---------- 实时推送 ----------
function setLive(online) {
  const b = $('#liveBadge');
  b.textContent = online ? '● 实时连接中' : '○ 连接中断，重连中';
  b.classList.toggle('off', !online);
}

function showLiveBanner(text, isNew) {
  const el = $('#liveBanner');
  el.textContent = text;
  el.style.display = 'block';
  el.classList.toggle('new', !!isNew);
  clearTimeout(showLiveBanner._t);
  showLiveBanner._t = setTimeout(() => { el.style.display = 'none'; }, 15000);
}

function fireNotification(titles) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const body = titles.length === 1 ? titles[0] : `新增 ${titles.length} 件：${titles.slice(0, 3).join('；')}`;
  try {
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'notify', title: '温州案件 · 新数据', body });
    } else {
      new Notification('温州案件 · 新数据', { body, icon: '/icons/icon-192.png', tag: 'new-cases' });
    }
  } catch (e) { /* ignore */ }
}

function connectStream() {
  const es = new EventSource('/api/stream');
  es.addEventListener('hello', () => setLive(true));
  es.addEventListener('new-cases', async (e) => {
    try {
      const d = JSON.parse(e.data);
      await load();
      await loadLog();
      const nos = d.cases.map((c) => c.caseNo);
      showLiveBanner(`🆕 实时收到 ${d.cases.length} 件新案件：${nos.join('、')}`, true);
      toast(`新增 ${d.cases.length} 件案件`);
      fireNotification(d.cases.map((c) => `${c.caseNo} ${c.court}`));
    } catch (err) { /* ignore */ }
  });
  es.addEventListener('collect-status', (e) => {
    try {
      const d = JSON.parse(e.data);
      if (d.collecting) {
        showLiveBanner('采集器开始运行，发现的新案件会实时推送到这里…');
        checkStatus();
      } else {
        checkStatus(); loadLog();
      }
    } catch (err) { /* ignore */ }
  });
  es.addEventListener('changed', () => load());
  es.onerror = () => setLive(false);
}

async function enableNotify() {
  const httpLocal = location.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(location.hostname);
  if (httpLocal) {
    toast('局域网 HTTP 下 iOS 不支持系统通知；页面内实时横幅照常可用');
    return;
  }
  if (!('Notification' in window)) { toast('当前浏览器不支持系统通知'); return; }
  let perm = Notification.permission;
  if (perm === 'default') perm = await Notification.requestPermission();
  if (perm === 'granted') {
    toast('通知已开启，新案件会即时提醒');
    $('#notifyBtn').textContent = '通知已开启';
    $('#notifyBtn').disabled = true;
  } else {
    toast('未获得通知权限，页面内仍会实时提示');
  }
}

function detectInstallTip() {
  const ua = navigator.userAgent || '';
  const standalone = window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
  if (standalone) return;
  let text = '';
  if (/iPhone|iPad|iPod/i.test(ua)) text = 'iPhone 用 Safari 打开 → 点底部「分享」→「添加到主屏幕」，即可像 App 一样全屏使用。App 在前台时新案件会实时弹出提示。';
  else if (/Android/i.test(ua)) text = 'Android 用 Chrome 打开 → 右上角菜单 →「添加到主屏幕」，即可像 App 一样使用。';
  else text = '点击浏览器地址栏的「安装」图标，可把本系统安装为桌面应用。';
  if (text) {
    $('#installText').textContent = text;
    $('#installTip').style.display = 'block';
  }
}

function bind() {
  ['q', 'district', 'cause', 'onlyChild', 'yearFrom', 'yearTo', 'sort'].forEach((id) => {
    $(`#${id}`).addEventListener('change', load);
    if (id === 'q') {
      let t;
      $(`#${id}`).addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 300); });
    }
  });
  $('#resetBtn').onclick = () => {
    ['q', 'district', 'cause', 'onlyChild', 'yearFrom', 'yearTo'].forEach((id) => { $(`#${id}`).value = ''; });
    $('#sort').value = 'year';
    load();
  };
  $('#exportBtn').onclick = exportCSV;
  $('#logBtn').onclick = loadLog;
  $('#notifyBtn').onclick = enableNotify;
  $('#collectBtn').onclick = async () => {
    const r = await fetch('/api/collect', { method: 'POST' });
    const j = await r.json();
    if (j.ok) {
      toast('采集已启动，新案件会实时推送');
      checkStatus();
    } else toast(j.error || '启动失败');
  };
}

(async function init() {
  bind();
  await load();
  await loadLog();
  await checkStatus();
  setInterval(checkStatus, 8000);
  connectStream();
  detectInstallTip();

  if ('Notification' in window && Notification.permission === 'granted') {
    $('#notifyBtn').textContent = '通知已开启';
    $('#notifyBtn').disabled = true;
  }

  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    } catch (e) { /* 非 HTTPS 或不支持时静默降级 */ }
  }
})();
