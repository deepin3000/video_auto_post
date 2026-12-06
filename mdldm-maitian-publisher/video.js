// 侧边栏「视频分发」页签
import { idbGet, idbSet } from './lib/vault.js';
import { scanProjects, check, ORDER } from './lib/publish.js';
import { PLATFORMS } from './lib/bundle.js';

const $ = (id) => document.getElementById(id);
const KEY = 'nasRoot', PATH_KEY = 'nasPath', PATH_MAP_KEY = 'nasPathMap';
const DEFAULT_PATH = '';   // 兜底路径
const WORKSPACE = '/Users/tianrujun/Documents/video_auto_post';  // 本机项目根目录（可按需改）

// 目录名 → 绝对路径 的映射：选目录时据此自动回填本机路径
function pathMap() { try { return JSON.parse(localStorage.getItem(PATH_MAP_KEY) || '{}'); } catch { return {}; } }
function rememberPath(dirName, absPath) {
  try {
    const m = pathMap(); m[dirName] = absPath;
    localStorage.setItem(PATH_MAP_KEY, JSON.stringify(m));
    localStorage.setItem(PATH_KEY, absPath);
  } catch { /* 无痕模式 */ }
}
function baseName(p) { return String(p || '').replace(/\/+$/, '').split('/').pop(); }
function rememberedPath(dirName) {
  const m = pathMap();
  if (m[dirName]) return m[dirName];
  // 兼容旧版：只存了单个路径，目录名对得上就迁移过来
  try {
    const old = localStorage.getItem(PATH_KEY) || '';
    if (old && baseName(old) === dirName) { rememberPath(dirName, old); return old; }
  } catch { /* 无痕模式 */ }
  return '';
}
function autoPathFor(dirName) {
  return rememberedPath(dirName) || `${WORKSPACE.replace(/\/+$/, '')}/${dirName}`;
}

let root = null;        // NAS 目录句柄
let projects = [];
let current = null;     // { project, result }
let running = false;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// ---------- NAS 目录 ----------
async function loadRoot(handle) {
  root = handle;
  $('nasName').textContent = handle.name;
  // 选了目录就自动回填本机路径（记住的优先，否则按项目根目录 + 目录名拼）
  const guessed = autoPathFor(handle.name);
  if (guessed && !$('nasPath').value.trim()) { $('nasPath').value = guessed; rememberPath(handle.name, guessed); }
  $('btnNasRegrant').classList.add('hidden');
  $('btnNasRescan').classList.remove('hidden');
  $('projects').innerHTML = '<li class="p">扫描中…</li>';
  projects = await scanProjects(handle);
  renderProjects();
}

function renderProjects() {
  $('projects').innerHTML = '';
  if (!projects.length) { $('projects').innerHTML = '<li class="p">这个目录下没有找到 publish.json，也没有放了成片的子文件夹</li>'; return; }
  for (const pr of projects) {
    const li = el('li');
    if (current && current.project.dir === pr.dir) li.classList.add('active');
    const n = el('div', 'n', pr.data ? pr.data.name : pr.dir);
    if (pr.draft) n.append(el('span', 'tag', '待写文案'));
    li.append(n, el('div', 'p', pr.error || (pr.draft ? `${pr.dir} · ${pr.video}` : pr.dir)));
    li.onclick = () => selectProject(pr);
    $('projects').appendChild(li);
  }
}

// ---------- 工程预览 + 校验 ----------
async function selectProject(pr) {
  if (running) return;
  if (pr.error) { alert(pr.error); return; }
  if (pr.draft) return selectDraft(pr);
  ['platList'].forEach(id => $(id).classList.remove('hidden'));
  $('projButtons').classList.remove('hidden');
  const result = await check(pr);
  current = { project: pr, result };
  renderProjects();
  const b = pr.data;
  $('projCard').classList.remove('hidden');
  $('projTitle').textContent = b.name;
  const when = b.schedule ? new Date(b.schedule).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : null;
  $('projMeta').textContent = `${pr.dir} · 视频 ${b.video} · 封面 ${Object.keys(b.covers || {}).join(' / ')} · ${when ? `定时 ${when}` : '立即发布'}`;

  $('projCheck').innerHTML = '';
  result.errors.forEach(m => $('projCheck').appendChild(el('li', '', `❌ ${m}`)));
  result.warnings.forEach(m => $('projCheck').appendChild(el('li', 'info', `⚠️ ${m}`)));
  if (!result.errors.length) $('projCheck').appendChild(el('li', 'ok', '✅ 校验通过'));

  $('platList').innerHTML = '';
  for (const id of ORDER) {
    const p = b.platforms[id];
    const noMat = !p;
    const li = el('li', noMat ? 'nomat' : (p.skip ? 'skip' : ''));
    const cb = el('input'); cb.type = 'checkbox'; cb.value = id;
    cb.checked = noMat ? false : !p.skip;
    cb.disabled = !noMat && !!p.skip;
    const title = p && (p.title || p.shortTitle || (p.text || '').split('\n')[0]);
    const desc = el('div');
    const info = noMat ? '没有对应素材（publish.json 里没有这个平台，勾选会被跳过）'
      : p.skip ? `跳过：${p.skip}`
      : `${title}｜封面 ${(p.covers || []).join('+') || '无'}`;
    desc.append(el('div', 'pn', PLATFORMS[id].name), el('div', 'pd', info));
    li.append(cb, desc);
    $('platList').appendChild(li);
  }
  $('btnPublish').disabled = running || !!result.errors.length;
  $('btnCheck').disabled = running;
  $('btnLinks').disabled = running;
}

// ---------- 草稿：只有成片，还没有 publish.json ----------
function selectDraft(pr) {
  current = { project: pr, result: { errors: ['还没有发布文案'], warnings: [] } };
  renderProjects();
  $('projCard').classList.remove('hidden');
  $('projTitle').textContent = pr.dir.split('/').pop();
  $('projMeta').textContent = `${pr.dir} · 视频 ${pr.video} · 还没有 publish.json`;
  $('projCheck').innerHTML = '';
  $('projCheck').appendChild(el('li', 'info', '这个文件夹里还没有 publish.json。用灵犀的 make-publish 工具，根据发布素材 md 生成各平台文案和 publish.json。封面按图片比例自动识别（3:4、4:3、16:9）。'));
  $('platList').classList.add('hidden');
  $('projButtons').classList.add('hidden');
}

// ---------- 状态卡 ----------
const cards = {};
function renderState(st) {
  let card = cards[st.id];
  if (!card) {
    card = cards[st.id] = el('section', 'card st');
    const row = el('div', 'row');
    const left = el('div'); left.append(el('span', 'name', st.name), document.createTextNode(' '));
    const pill = el('span', 'pill'); left.appendChild(pill);
    const go = el('button', 'ghost', '切到页面');
    go.onclick = () => st.tabId && chrome.tabs.update(st.tabId, { active: true });
    row.append(left, go);
    card.append(row, el('ol'));
    card._pill = pill; card._ol = card.querySelector('ol'); card._go = go;
    $('statusList').appendChild(card);
  }
  card._pill.textContent = st.status;
  card._pill.className = 'pill ' + ({ 待你发布: 'ok', 已填写: 'ok', 已登录: 'ok', 已发布: 'ok', 已上线: 'ok', 异常: 'err', 上传超时: 'err', 未登录: 'err', 未找到: 'err', 出错: 'err', 填写中: 'run', 上传中: 'run', 检查登录: 'run', 定时: 'run', 审核中: 'run', 转码中: 'run' }[st.status] || (/^上传中/.test(st.status) ? 'run' : ''));
  card._go.classList.toggle('hidden', !st.tabId);
  card._ol.innerHTML = '';
  st.logs.forEach(l => card._ol.appendChild(el('li', l.kind, l.msg)));
}

// 后台推来的任务状态 → 状态卡
function renderJob(job) {
  running = !!(job && job.running);
  $('btnPubStop').classList.toggle('hidden', !running);
  if (current) $('btnPublish').disabled = running || !!current.result.errors.length;
  $('statusList').innerHTML = ''; for (const k in cards) delete cards[k];
  if (!job) return;
  const head = el('div', 'label', running ? `正在填写：${job.name}` : `上一轮：${job.name}`);
  const hint = el('div', 'hint', running ? '可以关掉面板或切到别的页面，填完会弹通知' : (job.interrupted ? '浏览器中途重启过插件后台，这一轮没有跑完' : '检查各平台页面后自己点发布'));
  const box = el('div', 'job-head'); box.append(head, hint);
  $('statusList').appendChild(box);
  job.states.forEach(renderState);
}

// 勾选的平台里，若 publish.json 没有对应素材，提示并剔除（引擎本来也会跳过）
function checkedWithMaterial() {
  const checked = [...$('platList').querySelectorAll('input:checked')].map(i => i.value);
  const noMat = checked.filter(id => !current.project.data.platforms[id]);
  if (noMat.length) {
    const names = noMat.map(id => PLATFORMS[id].name).join('、');
    alert(`以下平台没有对应素材，已跳过：${names}\n\n需要在 publish.json 里有该平台的文案才能发布。`);
  }
  return checked.filter(id => current.project.data.platforms[id] && !current.project.data.platforms[id].skip);
}

// 只检查各平台登录状态，不填写；查完关掉页面
async function checkLogins() {
  if (!current || running) return;
  const platforms = checkedWithMaterial();
  if (!platforms.length) return;
  $('btnCheck').disabled = true; $('btnCheck').textContent = '检查中…';
  try {
    const win = await chrome.windows.getCurrent();
    const r = await chrome.runtime.sendMessage({ type: 'publish:check', platforms, windowId: win.id });
    if (!r || !r.ok) { alert(`检查失败：${r ? r.error : '插件后台没有响应'}`); return; }
    $('statusList').innerHTML = ''; for (const k in cards) delete cards[k];
    const bad = Object.entries(r.result).filter(([, v]) => !v.ok);
    const head = el('div', 'job-head'); head.append(el('div', 'label', bad.length ? `${bad.length} 个平台需要先登录` : '全部已登录，可以一键填写'));
    $('statusList').appendChild(head);
    for (const [id, v] of Object.entries(r.result)) {
      renderState({ id, name: PLATFORMS[id].name, status: v.ok ? '已登录' : '未登录', logs: v.ok ? [] : [{ kind: 'err', msg: v.reason }], tabId: null });
    }
  } finally {
    $('btnCheck').disabled = false; $('btnCheck').textContent = '检查登录';
  }
}

// 回填成功（拿到链接或已确认发布）的状态：这些平台下次回填直接沿用，不再重新打开页面查
const LINK_DONE = new Set(['已发布', '定时', '已上线', '审核中']);

// 发布后回传链接：查各平台作品管理页，结果写进 NAS 工程目录的 发布记录.json。
// 已有回填结果的平台默认跳过，只重查还没拿到链接的；按住 Shift 点击 = 强制全部重查。
async function backfillLinks(ev) {
  if (!current || running) return;
  const allIds = Object.keys(current.project.data.platforms).filter(id => !current.project.data.platforms[id].skip);
  const force = !!(ev && ev.shiftKey);

  // 写文件要读写权限：在这次点击里申请（浏览器只允许在用户点击时弹授权）
  const canWrite = !!(root && (await root.requestPermission({ mode: 'readwrite' })) === 'granted');
  let old = {}, fh = null;
  if (canWrite) {
    try {
      fh = await current.project.handle.getFileHandle('发布记录.json', { create: true });
      old = JSON.parse(await (await fh.getFile()).text() || '{}');
    } catch { /* 新文件 */ }
  }
  const oldP = old.platforms || {};

  // 已有的成功结果直接沿用，不再重查（视频号这类没有网页链接、但有发布状态的也算完成）
  const kept = {}, todo = [];
  for (const id of allIds) {
    const prev = oldP[id];
    if (!force && prev && LINK_DONE.has(prev.status)) kept[id] = prev;
    else todo.push(id);
  }

  $('btnLinks').disabled = true; $('btnLinks').textContent = todo.length ? '回填中…' : '已回填';
  let fresh = {};
  try {
    if (todo.length) {
      const win = await chrome.windows.getCurrent();
      const r = await chrome.runtime.sendMessage({ type: 'publish:links', platforms: todo, windowId: win.id,
        project: { dir: current.project.dir, data: current.project.data } });
      if (!r || !r.ok) { alert(`回填失败：${r ? r.error : '插件后台没有响应'}`); return; }
      fresh = r.result || {};
    }
    const result = { ...kept, ...fresh };   // 沿用旧结果 + 本次新查的

    $('statusList').innerHTML = ''; for (const k in cards) delete cards[k];
    const head = el('div', 'job-head');
    let saved = '';
    if (canWrite && fh) {
      const rec = { updatedAt: new Date().toISOString(), platforms: { ...oldP } };
      for (const [id, v] of Object.entries(fresh)) {
        const prev = rec.platforms[id];
        // 别让这次的「未找到」覆盖掉之前已确认的发布结果
        if (v.url || !(prev && (prev.url || LINK_DONE.has(prev.status)))) rec.platforms[id] = { name: (PLATFORMS[id] && PLATFORMS[id].name) || id, ...v };
      }
      const w = await fh.createWritable(); await w.write(JSON.stringify(rec, null, 2) + '\n'); await w.close();
      saved = '已写入 NAS：发布记录.json';
    } else saved = '没有写入权限，结果只显示在这里';
    const skipped = Object.keys(kept).length;
    const hint = skipped && !force
      ? `${saved} · 跳过 ${skipped} 个已有结果的平台（Shift+点「回填链接」可强制重查）`
      : saved;
    head.append(el('div', 'label', '发布链接'), el('div', 'hint', hint));
    $('statusList').appendChild(head);
    for (const [id, v] of Object.entries(result)) {
      const logs = [];
      if (v.url) logs.push({ kind: 'ok', msg: v.url });
      if (v.time) logs.push({ kind: 'info', msg: typeof v.time === 'number' ? new Date(v.time).toLocaleString('zh-CN') : String(v.time) });
      if (v.note) logs.push({ kind: 'info', msg: v.note });
      if (kept[id]) logs.push({ kind: 'info', msg: '沿用上次回填结果，本次未重查' });
      renderState({ id, name: (PLATFORMS[id] && PLATFORMS[id].name) || id, status: v.status, logs, tabId: null });
    }
  } finally {
    $('btnLinks').disabled = false; $('btnLinks').textContent = '回填链接';
  }
}

async function publish() {
  if (!current || running) return;
  const platforms = checkedWithMaterial();
  if (!platforms.length) return;
  const rootPath = $('nasPath').value.trim();
  if (!rootPath.startsWith('/')) { alert('请先填 NAS 目录在本机的绝对路径'); return; }
  if (root) rememberPath(root.name, rootPath);   // 用户改过的路径也记住，下次选同名目录直接用
  const win = await chrome.windows.getCurrent();
  // 文件夹句柄不能跨进程传，只传相对路径和 publish.json 内容；流程在插件后台跑
  const r = await chrome.runtime.sendMessage({
    type: 'publish:start', rootPath, platforms, windowId: win.id,
    project: { dir: current.project.dir, data: current.project.data },
  });
  if (!r || !r.ok) alert(`没能开始：${r ? r.error : '插件后台没有响应'}`);
}

// ---------- 初始化 ----------
export async function initVideo() {
  let path = DEFAULT_PATH;
  try { path = localStorage.getItem(PATH_KEY) || DEFAULT_PATH; } catch { /* 无痕模式 */ }
  $('nasPath').value = path;

  $('btnNasPick').onclick = async () => {
    try {
      const h = await window.showDirectoryPicker({ id: 'nas-root', mode: 'readwrite' });
      await idbSet(KEY, h);
      loadRoot(h);
    } catch (e) { if (e.name !== 'AbortError') alert(e.message); }
  };
  $('btnNasRegrant').onclick = async () => {
    const h = await idbGet(KEY);
    if (h && (await h.requestPermission({ mode: 'readwrite' })) === 'granted') loadRoot(h);
  };
  $('btnNasRescan').onclick = () => root && loadRoot(root);
  $('btnPublish').onclick = publish;
  $('btnCheck').onclick = checkLogins;
  $('btnLinks').onclick = backfillLinks;
  $('btnLinks').title = '只重查还没拿到链接的平台；按住 Shift 点击可强制全部重查';
  $('btnPubStop').onclick = () => chrome.runtime.sendMessage({ type: 'publish:stop' });
  chrome.runtime.onMessage.addListener((msg) => { if (msg.type === 'job') renderJob(msg.job); });
  renderJob(await chrome.runtime.sendMessage({ type: 'publish:get' }));

  const h = await idbGet(KEY);
  if (h) {
    $('nasName').textContent = h.name;
    if ((await h.queryPermission({ mode: 'read' })) === 'granted') await loadRoot(h);
    else { $('btnNasRegrant').classList.remove('hidden'); $('projects').innerHTML = '<li class="p">点「授权」继续读取这个目录</li>'; }
  } else {
    $('projects').innerHTML = '<li class="p">点「选择」，选中 NAS 上的「视频导出」文件夹</li>';
  }

  // 开发接口（仅供本机开发桥接调用）
  window.__dev = {
    projects: () => projects.map(p => ({ dir: p.dir, name: p.data && p.data.name, error: p.error })),
    check: async (dir) => { const pr = projects.find(p => p.dir === dir); await selectProject(pr); return current.result; },
    // 按工程目录发起一轮；platforms 不传就用勾选的
    start: async (dir, platforms) => {
      const pr = projects.find(p => p.dir === dir); await selectProject(pr);
      if (platforms) $('platList').querySelectorAll('input').forEach(i => { i.checked = platforms.includes(i.value); });
      await publish(); return true;
    },
    // 不经过文件夹授权，直接用传入的 publish.json 内容发起（开发验证用）
    startRaw: async (project, platforms, rootPath) => {
      const win = await chrome.windows.getCurrent();
      return chrome.runtime.sendMessage({ type: 'publish:start', project, platforms, rootPath, windowId: win.id });
    },
    job: () => chrome.runtime.sendMessage({ type: 'publish:get' }),
    links: async (project, platforms) => chrome.runtime.sendMessage({ type: 'publish:links', project, platforms, windowId: (await chrome.windows.getCurrent()).id }),
    checkLogin: async (platforms) => chrome.runtime.sendMessage({ type: 'publish:check', platforms, windowId: (await chrome.windows.getCurrent()).id }),
    state: () => ({ running, statuses: Object.fromEntries(Object.entries(cards).map(([k, c]) => [k, { status: c._pill.textContent, logs: [...c._ol.children].map(li => li.textContent) }])) }),
  };
}
