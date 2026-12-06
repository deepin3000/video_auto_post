// 把工程的 发布记录.json 回写进 hub.db 的 tasks 表，让看板显示插件回填的真实状态。
// 插件（灵犀发布助手）回填只写磁盘上的 发布记录.json，不写数据库；看板读的是 hub.db，
// 因此两边会不一致（右侧插件「已发布」、左侧看板「计划中」）。本工具补上这条同步链路。
// 注：hub.mjs 的 sync() 现已内置「文件→数据库」同步，这个脚本保留作独立手动兜底工具。
// 用法：node src/sync-record.mjs <工程目录> [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { setTask, getTasks, NAMES, STATE_CN } from './db.mjs';

const [dir, ...opts] = process.argv.slice(2);
if (!dir) { console.error('用法：node src/sync-record.mjs <工程目录> [--dry]'); process.exit(2); }
const dry = opts.includes('--dry');

const recPath = path.join(dir, '发布记录.json');
const pjPath = path.join(dir, 'publish.json');
if (!fs.existsSync(recPath)) throw new Error('找不到 发布记录.json：' + recPath);
if (!fs.existsSync(pjPath)) throw new Error('找不到 publish.json：' + pjPath);

const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
const pj = JSON.parse(fs.readFileSync(pjPath, 'utf8'));
const eid = pj.id;

// 插件记录里的中文状态 → hub 数据库 state
const CN2STATE = {
  '已发布': 'published', '已上线': 'published', '已定时': 'scheduled', '转码中': 'scheduled',
  '已填好': 'filled', '待你点发布': 'awaiting_user', '异常': 'failed', '未登录': 'not_logged_in',
  '计划中': 'planned', '跳过': 'skipped',
};
const stateOf = (v) => {
  if (v.state && STATE_CN[v.state]) return v.state;              // 已经是英文 state
  return CN2STATE[v.status] || (v.url ? 'published' : null);    // 中文 status / 有 url 视为已发布
};

let n = 0;
for (const [pid, v] of Object.entries(rec.platforms || {})) {
  const state = stateOf(v);
  if (!state) { console.log(`跳过 ${pid}：无法识别状态（${v.status || v.state || '?'}）`); continue; }
  const before = getTasks(eid).find(t => t.platform === pid);
  if (before && before.state === state && (before.url || '') === (v.url || '')) {
    console.log(`= ${pid} ${state} 未变化`);
    continue;
  }
  const detail = [v.status, v.note, v.detail].filter(Boolean).join('，') || '插件回填';
  if (!dry) setTask(eid, pid, state, detail, { url: v.url || undefined });
  console.log(`${dry ? '[试运行] ' : ''}${pid}: ${before ? before.state : '(无)'} → ${state}${v.url ? '  ' + v.url : ''}`);
  n++;
}
console.log(`\n工程 ${eid}：${n} 个平台状态${dry ? '将' : '已'}同步${dry ? '（试运行，未写库）' : '到 hub.db'}。看板刷新即可看到。`);
