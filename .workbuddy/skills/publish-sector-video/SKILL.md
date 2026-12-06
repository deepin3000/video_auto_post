---
name: publish-sector-video
description: 当用户说「发布新视频」「发这期板块视频」「把新视频加入分发」时，把 videos 目录下最新的一条「板块资金流向」竖屏视频，一键做成四平台（视频号/快手/抖音/小红书）发布工程：抽首帧做封面、识别尾帧红色主力流入前三板块做话题、写文案、生成并校验 publish.json、加入灵犀分发计划。适用于本项目 video_auto_post 的每日盘面视频。触发词：发布新视频、发新视频、新视频加入分发、板块视频发布。
agent_created: true
---

# 板块资金流向 · 新视频一键发布

## 用途

把 `videos/` 下新导入的一条竖屏盘面视频，自动做成灵犀四平台发布工程。用户只需说一句「发布新视频」，不再逐条交代标题、封面、话题规则。

固定在四个平台：**视频号（channels）、快手（kuaishou）、抖音（douyin）、小红书（xhs）**。

## 关键路径与约定

- 项目根：`/Users/tianrujun/Documents/video_auto_post`（下称 `<root>`）
- 视频来源：`<root>/videos/` 下的 `*.mp4`
- 发布脚本：`<root>/src/make-publish.mjs`、`<root>/src/validate.mjs`、`<root>/src/hub.mjs`
- Node 必须用 v22（PATH 已配好；若报顶层 await 错，用 `export PATH="$HOME/.workbuddy/binaries/node/versions/$(cat $HOME/.workbuddy/binaries/node/versions/current)/bin:$PATH"`）
- 本机**没有 ffmpeg**：抽帧用 `scripts/extract_frames.swift`（AVFoundation），封面裁切用 `sips`
- 发布工程规范详见 `<root>/skills/lingxi-publish/SKILL.md`（本 skill 是它的自动化子集）

## 工作流（按顺序执行，不可跳步）

### ① 找到新视频 + 定日期

1. `ls -lt <root>/videos/*.mp4`，取**修改时间最新**的 mp4。
2. **跳过已被处理过的视频**：如果某个 mp4 的内容已经存在于某个工程目录（对比 `成片.mp4` 的 md5，或工程目录名已对应），视为已处理，换下一个最新的。避免重复建工程。
3. **日期来源**：标题里的日期以**视频首帧画面上显示的日期**为准（如画面写「11月23日」→ 标题用 `11-23`），不要信文件名（文件名可能是下载编号如 `11-03.mp4`，也可能与画面不符）。读不出就用文件修改日期兜底，并在最后提醒用户核对。
4. 标题固定格式：`MM-DD 板块资金流向`；工程目录名固定 `MM-DD板块资金流向`（无空格）。
5. **定期号（关键）**：资金流向是连续系列，新一期序号 = 同系列已有工程 `publish.json` 里 `episode` 的**最大值 + 1**：
   ```bash
   cd <root> && for f in videos/*板块资金流向/publish.json; do node -e "const p=require('./$f');console.log(p.episode, p.name)"; done
   ```
   例：已有 11-20 是第 1 期 → 新期用第 2 期。**不要照抄旧工程的 1**——期号重复会让大屏和流量页都显示「第 1 期」，多期无法区分。

### ② 抽帧

```bash
swift <本skill>/scripts/extract_frames.swift "<视频绝对路径>" /tmp/sector_frames_<MMDD>
```

产出 `first.jpg`（首帧）和一组 `last-*.jpg`（尾部 0.05/0.3/0.6/1/1.5/2/3/5 秒候选帧）。

### ③ 视觉识别（关键，必须看图）

1. 用看图工具读 `first.jpg`：转录画面上的日期、指数点位、涨跌幅、成交额、涨跌家数——写文案要用。** transcription 要准**，数字直接抄画面。
2. 用看图工具读 `last-0-0.jpg`（最后一帧）：画面是「截至 15:00 主力资金排行」，有**主力流入 Top5**（红色柱）和**主力流出 Top5**（绿色柱）。
3. **话题 tag = 主力流入（红色）Top3** 的板块名，按排名顺序。绿色是流出，不要选。把板块名和金额抄准（如 `通信设备 +67.50亿、元件 +54.00亿、汽车零部件 +21.77亿`）。
   - 若最后一帧不是榜单（还在播放中），依次看 `last-1-3.jpg`、`last-2-6.jpg` 等候选帧，取显示完整榜单的那张。
   - 话题名去掉金额，只留板块名（`#通信设备 #元件 #汽车零部件`）。

### ④ 生成封面

首帧是 864×1920 竖屏，中间自带「板块资金流向 / MM月DD日」大标题。裁成 3:4 保留标题：

```bash
PROJ="<root>/videos/MM-DD板块资金流向"
mkdir -p "$PROJ/封面"
cp -X "<视频绝对路径>" "$PROJ/成片.mp4"
sips -c 1152 864 --cropOffset 384 0 /tmp/sector_frames_<MMDD>/first.jpg --out "$PROJ/封面/cover-3x4.png" -s format png
cp /tmp/sector_frames_<MMDD>/first.jpg "$PROJ/封面/首帧原图.jpg"
```

**必须看图确认** `cover-3x4.png` 里「板块资金流向 / MM月DD日」标题完整、没被裁掉；裁歪了就调整 `--cropOffset` 的 Y 值重试。

### ⑤ 写 发布素材.md

按 `<root>/videos/11-23板块资金流向/发布素材.md` 的格式，写四平台文案（章节名和加粗字段名严格照抄，make-publish 靠它们解析）：

- 头部两行固定：`> 序号：<上一步算出的期号>` 和 `> 成品视频：成片.mp4`（`make-publish.mjs` 从「序号」读 episode）
- 章节：`## 四、小红书`、`## 五、抖音`、`## 六、快手`、`## 七、视频号`
- 字段：小红书/抖音/快手用 `**标题：**` + `**正文：**`；视频号用 `**短标题：**` + `**描述：**`
- 标题统一 `MM-DD 板块资金流向`（视频号短标题同样，≤16 字）
- 正文要点：三大指数点位与涨跌幅、成交额、涨跌家数（都抄首帧）、红色流入前三板块+金额、流出最多板块；结尾加「不构成投资建议」
- 话题：三个红色流入板块，写成 `#板块1 #板块2 #板块3`，每平台正文末尾都放
- 规则红线：国内四平台**不放链接、不引流、不写海外模型名**；快话话题最多 3 个、抖音最多 5 个、视频号短标题 6–16 字
- 文风参考已有工程，保持语气一致（小红书偏"跟朋友讲盘面"，抖音/快手简洁）

### ⑥ 生成 publish.json 并校验

```bash
cd <root>
node src/make-publish.mjs "videos/MM-DD板块资金流向/发布素材.md" "videos/MM-DD板块资金流向"
node src/validate.mjs "videos/MM-DD板块资金流向"
```

有 ❌ 就改 md 重跑，直到「✅ 校验通过」。确认输出里平台是 `xhs, douyin, kuaishou, channels`、话题正确。

### ⑦ 加入分发计划

```bash
cd <root> && node src/hub.mjs plan "videos/MM-DD板块资金流向"
```

确认数据库：`tasks` 里四个平台都是 `planned`，且 `episodes.episode` 与 publish.json 的 `episode` 一致（plan 会自动 upsert；若用的是旧接口或中途改过期号，用 `upsertEpisode` + `saveSnapshot` 同步，事务用 `db.exec('BEGIN IMMEDIATE')`）。

### ⑧ 汇报

向用户报告：工程路径、标题、封面、三个话题、四平台校验结果、分发计划状态。提醒：插件侧选 `videos` 根目录、重新扫描即可看到新工程；发布由用户手动点。

## 防坑清单（实战踩过）

- **不要信文件名里的日期**，以首帧画面日期为准（曾出现文件名 `11-03.mp4` 但画面是 11月23日）。
- **红色=流入、绿色=流出**：话题只取红色 Top3，别选反。
- **工程名一致性**：目录名、`publish.json` 的 `name/id`、发布素材标题、hub.db 的 episode 必须一致。若用户中途改名，四处都要改（hub.db 用 `BEGIN IMMEDIATE` 事务迁移旧 id）。
- **期号必须递增**：`发布素材.md` 的 `> 序号：` 决定 `episode`，进而决定大屏「第 N 期」标签和流量页分组。新期取同系列最大号 + 1，别照抄旧工程的 1。
- **看板显示口径**：大屏轮播收录「未发完 + 有播放数据 + 48 小时内发的」期（已全部发布但有过流量的期也会保留，能切出来对比）；流量页表格列出**所有已登记期**（没发/没数据显示 `–`），但累计与平均只按「采到数据的期」算，不被 0 拉低。用户问「为什么只显示一期」时先看 `episodes` 表与 `views` 是否 > 1。
- **faststart**：短视频导出通常已是 faststart；校验脚本会检查，不是就需重封装（本机无 ffmpeg，提醒用户）。
- **复制视频用 `cp -X`**（避开 macOS 扩展属性导致 fcopyfile 失败）。
- **看板在 8787**：`hub plan` 后可在看板看到新计划。
- 本 skill 只做「建工程 + 进计划」，**不自动点发布**（国内四平台发布必须由人点，安全红线）。
