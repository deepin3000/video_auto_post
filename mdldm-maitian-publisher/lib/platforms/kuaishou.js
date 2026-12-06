// 快手创作服务平台：视频发布页适配器。
// 只填写、不发布；最后的「发布」由人点。
// 页面没有独立的标题框：标题写进「描述」的第一行，正文跟在后面，
// 这样灵犀的采数/取链接也能按标题匹配（cp.kuaishou.com 的作品标题就是描述首行）。
import { evaluate, setFiles, sleep, waitFor, focusEnd, typeLines, pressKey, click, hover, fire, insertText, byText, firstByText } from '../cdp.js';
import { checkTitle } from './common.js';

// 视频上传框：快手用带 upload-btn-input 的 input（重试时藏在 div.progress-div 里），
// 也兼容直接暴露的 input[type=file]；排除封面用的图片 input。
const VIDEO_INPUT = `(()=>{
  const a=document.querySelector('div.progress-div input[class*="upload-btn-input"]'); if(a) return a;
  const b=document.querySelector('input[class*="upload-btn-input"]'); if(b) return b;
  return [...document.querySelectorAll('input[type=file]')].find(i=>!/image/i.test(i.accept||''))||null;
})()`;

// 描述编辑器：页面上「描述」标签的兄弟节点里找 contenteditable
const EDITOR = `(()=>{
  const labels=[...document.querySelectorAll('div,span,label,p')].filter(e=>e.textContent.trim()==='描述'&&!e.querySelector('*'));
  for(const l of labels){
    let s=l.nextElementSibling; if(!s) s=l.parentElement&&l.parentElement.nextElementSibling;
    if(!s) continue;
    if(s.matches&&s.matches('[contenteditable="true"]')) return s;
    const c=s.querySelector&&s.querySelector('[contenteditable="true"]'); if(c) return c;
  }
  return [...document.querySelectorAll('[contenteditable="true"]')].find(e=>e.getClientRects().length)||null;
})()`;

// 关掉首次进入的引导弹窗（「我知道了」）和 Joyride 遮罩
async function dismissOverlays(ctx) {
  const T = ctx.tabId;
  await click(T, firstByText('我知道了')); await sleep(400);
  await evaluate(T, `(()=>{
    const j=document.querySelector('div[id^="react-joyride-step"] div[role="alertdialog"]')
      ||document.querySelector('div[role="alertdialog"]');
    if(!j) return false;
    const b=j.querySelector('[aria-label="Skip"],[data-action="skip"],button[title="Skip"],button');
    if(b) b.click(); return true;
  })()`).catch(() => {});
}

// 网络卡 / 页面慢时别急着报异常：把一步多试几次，间隔递增。
// 只用于「有幂等性」的封面设置流程（重来一次只是重新选同一张封面）。
async function retry(label, fn, times = 2) {
  let err;
  for (let i = 1; i <= times; i++) {
    try { return await fn(); }
    catch (e) { err = e; if (i < times) await sleep(1500 * i); }
  }
  throw new Error(`${label}：${err?.message || '失败'}（已重试 ${times} 次）`);
}
const need = (ok, msg) => { if (!ok) throw new Error(msg); return ok; };

// 重试前清掉上一次可能残留的封面弹窗（Escape 对没开的弹窗无副作用）
async function closeCoverModal(T) {
  await pressKey(T, 'Escape').catch(() => {});
  await sleep(400);
}

// 定时发布：选「定时发布」单选，用原生 setter 写 Ant Design 时间框，再回车确认
async function schedule(ctx) {
  const T = ctx.tabId, s = ctx.schedule;
  const radio = `[...document.querySelectorAll('label.ant-radio-wrapper,label[class*="radio"]')].find(l=>l.textContent.includes('定时发布'))`;
  if (!await evaluate(T, `!!${radio}`)) { ctx.fail('找不到定时发布选项'); return; }
  if (!await click(T, radio)) await fire(T, radio);
  await sleep(1200);
  const IN = `document.querySelector('input[placeholder="选择日期时间"]')||document.querySelector('input[placeholder*="日期时间"]')`;
  if (!await waitFor(T, `!!${IN}`, 6000)) { ctx.fail('定时发布的时间框没出现'); return; }
  await evaluate(T, `(()=>{const i=${IN};i.focus();i.click();return 1})()`); await sleep(600);
  await setValueNative(T, IN, `${s.text}:00`);
  await sleep(800);
  await pressKey(T, 'Enter'); await sleep(1000);
  const got = await evaluate(T, `${IN}&&${IN}.value`);
  if ((got || '').startsWith(s.text)) ctx.log(`定时发布：${got}`);
  else ctx.fail(`定时没设对：页面上是「${got || '空'}」，应该是「${s.text}」`);
}

async function setValueNative(T, expr, value) {
  return evaluate(T, `(()=>{const el=${expr};if(!el)return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});
    el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
    return true})()`);
}

export default {
  id: 'kuaishou',
  name: '快手',
  url: 'https://cp.kuaishou.com/article/publish/video',
  ready: `!!(${VIDEO_INPUT})`,

  async fill(ctx) {
    const { tabId: T, p } = ctx;
    await dismissOverlays(ctx);

    if (!await evaluate(T, `!!${VIDEO_INPUT}`)) throw new Error('找不到视频上传框（可能没登录或页面改版）');
    await setFiles(T, VIDEO_INPUT, [ctx.video]);
    ctx.log('视频开始上传');
    if (!await waitFor(T, `!!${EDITOR}`, 40000)) throw new Error('上传后没有出现作品表单（描述编辑器）');
    await sleep(1200);
    await dismissOverlays(ctx);

    // 快手没有标题框：标题放第一行，正文放后面
    const body = p.body || p.desc || '';
    const text = body ? `${p.title}\n${body}` : p.title;
    await focusEnd(T, EDITOR);
    await typeLines(T, text);
    await sleep(400);
    const got = await evaluate(T, `${EDITOR}.innerText||''`);
    if ((got || '').includes(p.title)) ctx.log(`描述：${text.length} 字（标题在首行）`);
    else ctx.note(`描述回读没找到标题，请人工核对：${got.slice(0, 40)}`);

    // 话题：快手在描述里直接写 #话题，最多 3 个（多了平台也不认）
    const topics = (p.topics || []).slice(0, 3);
    if (topics.length) {
      await pressKey(T, 'Enter'); await pressKey(T, 'Enter');
      for (const t of topics) { await insertText(T, `#${t} `); await sleep(600); }
      ctx.log(`话题：${topics.join('、')}${p.topics.length > 3 ? '（只取前 3 个）' : ''}`);
    }

    if (ctx.schedule) await schedule(ctx);
    ctx.note('封面要等视频传完才能设置，传完会自动补上');
  },

  uploadDone: `!document.body.innerText.includes('上传中')`,

  // 视频传完后设封面：封面设置 → 上传封面 → 确认。
  // 快手封面弹窗受网速影响很大，这里不写死 sleep：每一步都等页面真实状态（弹窗出现/关闭、按钮可用），
  // 超时再重试 2 次；引擎层在后台失败后还会切前台重试一次，双保险。
  async afterUpload(ctx) {
    const T = ctx.tabId;
    const cover = ctx.cover('4x3') || ctx.cover('3x4');
    if (!cover) return;
    const entry = `(()=>{const l=[...document.querySelectorAll('span')].find(e=>e.textContent.trim().includes('封面设置'));
      if(!l)return null;let p=l.parentElement;for(let i=0;i<3&&p;i++,p=p.parentElement){const d=p.nextElementSibling&&p.nextElementSibling.querySelector('div');if(d)return d}
      return l.parentElement&&l.parentElement.nextElementSibling})()`;
    const IMG = `document.querySelector('.ant-modal input[type="file"]')||document.querySelector('div[role="document"] input[type="file"]')`;
    const CONFIRM = firstByText('确认');

    await retry('设置封面', async () => {
      await closeCoverModal(T);
      need(await click(T, entry), '找不到「封面设置」');
      // 弹窗可能弹得慢：延长到 45 秒
      need(await waitFor(T, `!!${IMG}`, 45000), '封面弹窗没打开（等了 45 秒）');
      await sleep(600);
      // 弹窗里可能要先切到「上传封面」页签
      await click(T, firstByText('上传封面'));
      await sleep(500);
      need(await waitFor(T, `!!${IMG}`, 8000), '「上传封面」页签里找不到图片上传框');
      await setFiles(T, IMG, [cover]);
      // 等确认按钮出现且可点（上传/裁剪完成），最多 60 秒；不写死 2.5 秒
      const READY = `(()=>{const b=${CONFIRM};return !!(b && !b.disabled && !/disabled/.test(b.className||''))})()`;
      need(await waitFor(T, READY, 60000), '封面上传后「确认」按钮一直不可用（等了 60 秒）');
      need(await click(T, CONFIRM), '封面弹窗里找不到「确认」');
      // 等弹窗真正关闭（设置生效）：以弹窗里的上传框消失为准，最多 40 秒
      need(await waitFor(T, `!${IMG}`, 40000), '点确认后封面弹窗没关闭');
      ctx.log(`封面：${ctx.cover('4x3') ? '4:3' : '3:4'}`);
    }, 2);
  },

  // 取链接：作品管理页按标题（描述首行）匹配，链接形如 https://www.kuaishou.com/short-video/<id>
  links: {
    url: 'https://cp.kuaishou.com/article/manage/video',
    ready: `document.body.innerText.includes('作品')||document.body.innerText.includes('视频管理')`,
    async collect(T, p) {
      const title = (p.title || '').trim();
      const key = title.slice(0, 6);
      // 诊断确认（fiber:false + video-item__* BEM class）：快手作品页是 Vue/原生渲染，没有 React Fiber。
      // 以「.video-item 作品卡片」为单位，按 Vue 组件实例 → React Fiber(兼容) → DOM 全属性 →
      // 全局 state → 点击跳转 顺序兜底；失败时回传卡片属性树，供下次一次定位。
      let r = await evaluate(T, `(()=>{
        const title=${JSON.stringify(title)}, key=${JSON.stringify(key)};
        const diag=[];
        const IDK=/^(photoId|photo_id|photoID|id|workId|work_id|aweme_id|videoId|video_id|resourceId)$/i;
        const isId=v=>{const s=String(v==null?'':v);return /^[0-9]{12,25}$/.test(s)||/^[A-Za-z0-9_-]{12,}$/.test(s)};
        const CAPK=['caption','title','desc','description','photoName','name','content','text','workName','videoTitle','photoDesc'];
        const capOf=v=>{for(const k of CAPK){if(typeof v[k]==='string'&&v[k])return v[k]}return ''};
        const hitCap=s=>!!s&&((title&&s.includes(title))||(key&&s.includes(key)));
        // 递归找「作品对象」：同一对象里既有标题/描述，又有像作品 ID 的字段
        const findObj=(v,depth,seen)=>{
          if(!v||typeof v!=='object'||depth>10||seen.has(v))return null;
          seen.add(v);
          const cap=capOf(v);
          if(hitCap(cap)){for(const k in v){if(IDK.test(k)&&isId(v[k]))return {id:String(v[k]),text:cap.slice(0,200),field:k}}}
          for(const k in v){const g=findObj(v[k],depth+1,seen);if(g)return g}
          return null;
        };
        const all=[...document.querySelectorAll('body *')].filter(e=>e.getClientRects().length);
        const hits=all.filter(e=>{const t=e.textContent||'';return hitCap(t)&&t.length<3000})
          .sort((a,b)=>(a.textContent||'').length-(b.textContent||'').length);
        diag.push('命中='+hits.length);
        // 定位作品卡片根：BEM block「video-item」（class 含 video-item 且无 __ 修饰符）
        const cardOf=el=>{
          let n=el;
          for(let i=0;i<18&&n;i++,n=n.parentElement){
            const c=String(n.className||'');
            if(/video-item/.test(c)&&!/__/.test(c))return n;
          }
          return null;
        };
        // A) Vue 组件实例：Vue2 挂 __vue__，Vue3 挂 __vueParentComponent / __vue_app__
        for(const el of hits.slice(0,10)){
          const card=cardOf(el)||el;
          const roots=[el,card,...(card?[...card.querySelectorAll('*')]:[])];
          for(const n of roots){
            for(const vk of ['__vue__','__vueParentComponent','__vue_app__']){
              let inst=n[vk];
              for(let d=0;d<8&&inst;d++){
                for(const s of [inst,inst.$data,inst._data,inst.proxy,inst.setupState,inst.ctx,inst.props,inst.$props]){
                  if(!s||typeof s!=='object')continue;
                  let g=null; try{g=findObj(s,0,new WeakSet())}catch(e){}
                  if(g){diag.push('Vue/'+vk+'/层'+d+'/'+g.field);return {...g,via:'Vue',diag}}
                }
                inst=inst.$parent||inst.parent||null;
              }
            }
          }
        }
        // B) React Fiber（兼容其它版本页面）
        for(const el of hits.slice(0,15)){
          const fk=Object.keys(el).find(k=>k.indexOf('__reactFiber')===0||k.indexOf('__reactInternalInstance')===0);
          if(!fk)continue;
          let f=el[fk];
          for(let i=0;i<30&&f;i++,f=f.return){
            for(const slot of ['memoizedProps','memoizedState']){
              let g=null; try{g=findObj(f[slot],0,new WeakSet())}catch(e){}
              if(g){diag.push('Fiber/层'+i+'/'+g.field);return {...g,via:'Fiber',diag}}
            }
          }
        }
        // C) DOM 全属性：扫 video-item 卡片及子元素的 href/data-*，正则提 photoId（快手为长数字）
        const grab=s=>{
          const m=s.match(/short-video\\/([A-Za-z0-9_-]{8,})/)||s.match(/photoId[=:"'\\s]+([0-9]{10,})/i)||s.match(/[?&](?:photoId|photo_id|workId)=([0-9]{12,})/i);
          if(m)return m[1];
          const ns=s.match(/\\b[0-9]{15,25}\\b/g);
          return ns?ns[0]:'';
        };
        for(const el of hits.slice(0,10)){
          const card=cardOf(el);
          const nodes=card?[card,...card.querySelectorAll('*')]:[el,...(()=>{const a=[];let n=el;for(let i=0;i<12&&n;i++,n=n.parentElement)a.push(n);return a})()];
          for(const n of nodes){
            let a=''; try{a=[...(n.attributes||[])].map(x=>x.name+'='+x.value).join(' ')}catch(e){}
            const id=grab(a);
            if(id){diag.push('DOM/'+n.tagName);return {id,text:(el.textContent||'').trim().slice(0,200),via:'DOM',diag}}
          }
        }
        // D) 全局注入数据
        for(const gk of ['__APOLLO_STATE__','__INITIAL_STATE__','__NUXT__','__VUE__','__PINIA__']){
          const o=window[gk]; if(!o)continue;
          const g=findObj(o,0,new WeakSet());
          if(g){diag.push('全局/'+gk);return {...g,via:'全局',diag}}
        }
        // 全失败：回传卡片属性树（信息密度高，便于下次精确定位）
        const first=hits[0], card=first?cardOf(first):null;
        diag.push('卡片类='+(card?String(card.className):'无'));
        if(card){
          const nodes=[card,...card.querySelectorAll('*')].slice(0,25);
          diag.push('卡片树='+nodes.map(n=>n.tagName.toLowerCase()+'['+[...n.attributes].map(a=>a.name+'='+a.value.slice(0,60)).join(' ')+']').join(' '));
        }
        return {diag};
      })()`);

      // E) 点击兜底（真机验证有效）：快手作品卡的「查看数据/编辑作品」按钮默认 display:none，
      // 只有鼠标 hover 到卡片上才出现——合成 click 不触发 :hover，按钮无 getClientRects 被过滤，
      // 所以旧版退化成点标题（不跳转）。这里用 CDP 真实鼠标先 hover 卡片、再真实点按钮。
      // 实测：点「查看数据」开新标签 → https://www.kuaishou.com/short-video/<14位短链ID>
      let clicked = false;
      let clickErr = '';
      if (!r || !r.id) {
        const before = await chrome.tabs.query({}).then(ts => new Set(ts.map(t => t.id))).catch(() => new Set());
        // 卡片根表达式：按标题/前6字匹配到最短文本元素，再向上找到作品卡根。
        // 诊断样本 class 是 video-item__detail__row 等 BEM 子元素，根可能是 video-item / 其它wrapper，
        // 放宽为「含 video-item 的祖先」，找不到就用命中元素本身。
        const CARD = `(()=>{
          const key=${JSON.stringify(key||title)}; if(!key)return null;
          const all=[...document.querySelectorAll('body *')].filter(e=>e.getClientRects().length&&(e.textContent||'').includes(key));
          const el=all.sort((a,b)=>(a.textContent||'').length-(b.textContent||'').length)[0];
          if(!el)return null;
          let card=el;
          for(let i=0;i<18&&card;i++,card=card.parentElement){
            if(/video-item/.test(String(card.className||'')))return card;
          }
          return el.closest('li,[role="listitem"]')||el;
        })()`;
        // 操作按钮表达式（相对卡片，hover 后带 getClientRects 才可见）
        const BTN = `(()=>{const c=${CARD};if(!c)return null;
          const b=[...c.querySelectorAll('*')].filter(e=>{
            const t=(e.textContent||'').trim();
            return /^(编辑作品|查看数据|作品数据|编辑|数据)$/.test(t)&&e.getClientRects().length;
          });
          return b[0]||null})()`;

        try {
          // 1) 真实鼠标 hover 卡片，触发 :hover 让操作按钮显现
          await hover(T, CARD);
          await sleep(500);
          // 2) hover 后按钮已可见，用真实鼠标点击
          if (await evaluate(T, `!!${BTN}`)) clicked = await click(T, BTN).catch(() => false);
        } catch (e) { clickErr = 'hover/click 异常:' + (e?.message || '?'); }

        // 3) 退一步：直接真实点击卡片本身（部分版本整卡可跳转）
        if (!clicked) clicked = await click(T, CARD).catch(() => false);

        if (clicked) {
          for (let i = 0; i < 15; i++) {
            await sleep(1000);
            const u = await evaluate(T, 'location.href').catch(() => '');
            let m = u.match(/short-video\/([A-Za-z0-9_-]{8,})/) || u.match(/photoId=([^&#]+)/) || u.match(/[?&]id=([0-9]{12,})/);
            if (m) { r = { text:'', id:m[1], href:u, via:'点击', diag:(r&&r.diag)||[] }; break; }
            const tabs = await chrome.tabs.query({}).catch(() => []);
            const nt = tabs.find(t => !before.has(t.id) && /kuaishou\.com/.test(t.url || ''));
            if (nt) {
              const m2 = (nt.url||'').match(/short-video\/([A-Za-z0-9_-]{8,})/) || (nt.url||'').match(/photoId=([^&#]+)/) || (nt.url||'').match(/[?&]id=([0-9]{12,})/);
              if (m2) { r = { text:'', id:m2[1], href:nt.url, via:'新标签页', diag:(r&&r.diag)||[] }; await chrome.tabs.remove(nt.id).catch(()=>{}); break; }
            }
          }
        }
      }
      if (!r || !r.id) {
        const d = (r && r.diag) || [];
        if (clickErr) d.push(clickErr);
        if (!clicked) d.push('点击兜底未成功');
        return { status:'未找到', url:'', note:'诊断：' + d.join(' ｜ ') };
      }
      const url = /^https?:/.test(r.href || '') ? r.href : `https://www.kuaishou.com/short-video/${r.id}`;
      const text = r.text || '';
      return {
        status: /定时/.test(text) || r.scheduled ? '定时' : /审核/.test(text) ? '审核中' : '已发布',
        url,
        note: '取自' + (r.via || '页面') + (r.field ? '/' + r.field : ''),
      };
    },
  },
};
