// subscription-inject.js
// 把「音源订阅地址 + 定时自动更新」功能注入 songloft 洛雪插件前端 bundle。
// 上游更新后，Actions 下载新 zip，用本脚本注入即可重新生成定制版。
// 稳定注入点：bundle 末尾的 `Us.mount("#app");`（上游各版本均有）。

const fs = require('fs');
const path = require('path');

function inject(bundlePath) {
  let code = fs.readFileSync(bundlePath, 'utf8');
  const NEEDLE = 'Us.mount("#app");';
  if (!code.includes(NEEDLE)) {
    throw new Error('找不到注入点 Us.mount("#app"); —— 上游 bundle 结构可能变化');
  }
  if (code.includes('LXM_SOURCE_SUBSCRIPTION_INJECTED')) {
    console.log('  已注入过，跳过');
    return false;
  }

  const snippet = String.raw`
Us.mount("#app");
/* === LXM_SOURCE_SUBSCRIPTION_INJECTED 音源订阅自动更新 === */
(function(){
  var KEY = "lxm_source_subscription";
  var API = "/api/v1/jsplugin/lxmusic/api";
  var DEF_INTERVAL = 30; // 分钟
  function token(){
    try { var r=localStorage.getItem("songloft-auth"); if(r){var t=JSON.parse(r).accessToken||""; if(t)return t;} } catch(e){}
    try { return new URLSearchParams(location.search).get("access_token")||""; } catch(e){}
    return "";
  }
  function api(p, opts){
    var sep = p.indexOf("?")>=0 ? "&" : "?";
    return fetch(p+sep+"access_token="+encodeURIComponent(token()), Object.assign({headers:{"Content-Type":"application/json"}},opts||{}))
      .then(function(r){return r.json();});
  }
  function load(){ try{ return JSON.parse(localStorage.getItem(KEY)||"{}"); }catch(e){ return {}; } }
  function save(cfg){ localStorage.setItem(KEY, JSON.stringify(cfg)); }
  function fmt(t){ try{ return new Date(t).toLocaleString(); }catch(e){ return "-"; } }

  var cfg = load();
  var url = cfg.url || "";
  var interval = Number(cfg.interval)||DEF_INTERVAL;
  var timer = null;

  function isZip(u){ return /\.zip(\?|$)/i.test(u||""); }
  function importZip(u){
    // 下载 zip 二进制，用 multipart 上传到 /sources/import（后端按文件名逐个导入 .js，同名覆盖）
    return fetch(u).then(function(r){
      if(!r.ok) throw new Error("下载 zip 失败: HTTP "+r.status);
      return r.blob();
    }).then(function(blob){
      var fd=new FormData();
      fd.append("file", blob, "sources.zip");
      var sep = (API+"/sources/import").indexOf("?")>=0 ? "&" : "?";
      return fetch(API+"/sources/import"+sep+"access_token="+encodeURIComponent(token()),{method:"POST",body:fd})
        .then(function(r){return r.json();});
    });
  }
  function doUpdate(silent){
    if(!url){ if(!silent) toast("请先填写订阅地址"); return Promise.resolve(); }
    var p = isZip(url) ? importZip(url) : api(API+"/sources/import-url",{method:"POST",body:JSON.stringify({url:url})});
    return p.then(function(r){
        var ok = r && r.code===0;
        cfg.last = Date.now(); cfg.lastOk = ok; cfg.lastMsg = ok?"成功":((r&&r.msg)||"失败");
        save(cfg); render();
        if(!silent) toast(ok?(isZip(url)?"订阅源已更新(批量)":"订阅源已更新"):"更新失败: "+cfg.lastMsg);
      })
      .catch(function(e){ cfg.last=Date.now(); cfg.lastOk=false; cfg.lastMsg=String(e&&e.message||e); save(cfg); render(); if(!silent) toast("更新失败: "+cfg.lastMsg); });
  }
  function schedule(){
    if(timer) clearInterval(timer);
    if(url && interval>0){ timer = setInterval(function(){ doUpdate(true); }, interval*60*1000); }
  }
  function toast(msg){
    var t=document.createElement("div");
    t.textContent=msg;
    t.style.cssText="position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:rgba(20,20,20,.92);color:#fff;padding:10px 18px;border-radius:8px;font-size:13px;z-index:2147483647;box-shadow:0 4px 18px rgba(0,0,0,.3);";
    document.body.appendChild(t); setTimeout(function(){ t.remove(); },2600);
  }
  function render(){
    var box=document.getElementById("lxm-subscription-box");
    if(!box) return;
    var st = url ? ("上次更新: "+fmt(cfg.last)+" ("+(cfg.lastOk?"成功":cfg.lastMsg)+")") : "未配置订阅地址";
    box.querySelector(".lxm-sub-status").textContent=st;
  }
  function buildUI(){
    if(document.getElementById("lxm-subscription-box")) return;
    var box=document.createElement("div");
    box.id="lxm-subscription-box";
    box.style.cssText="position:fixed;right:12px;top:12px;z-index:2147483000;background:rgba(255,255,255,.98);color:#222;border:2px solid #1677ff;border-radius:10px;padding:10px 12px;font-size:12px;width:280px;box-shadow:0 4px 18px rgba(0,0,0,.28);font-family:inherit;";
    box.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">'+
        '<strong style="font-size:13px;">📡 音源订阅 <span style="font-size:10px;color:#1677ff;">增强版</span></strong>'+
        '<span id="lxm-sub-toggle" style="cursor:pointer;color:#666;font-size:16px;line-height:1;">−</span>'+
      '</div>'+
      '<div id="lxm-sub-body">'+
        '<div class="lxm-sub-status" style="color:#666;margin-bottom:6px;word-break:break-all;"></div>'+
        '<input id="lxm-sub-url" type="text" placeholder="订阅地址: 单个.js 或 批量.zip" style="width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid #ccc;border-radius:6px;font-size:12px;margin-bottom:6px;" />'+
        '<div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">'+
          '<span>每</span><input id="lxm-sub-interval" type="number" min="1" style="width:56px;padding:4px 6px;border:1px solid #ccc;border-radius:6px;" /><span>分钟更新</span>'+
        '</div>'+
        '<div style="display:flex;gap:6px;">'+
          '<button id="lxm-sub-save" style="flex:1;padding:6px;border:0;border-radius:6px;background:#1677ff;color:#fff;cursor:pointer;">保存</button>'+
          '<button id="lxm-sub-now" style="flex:1;padding:6px;border:0;border-radius:6px;background:#eee;color:#333;cursor:pointer;">立即更新</button>'+
        '</div>'+
      '</div>';
    document.body.appendChild(box);
    box.querySelector("#lxm-sub-url").value = url;
    box.querySelector("#lxm-sub-interval").value = interval;
    var body = box.querySelector("#lxm-sub-body");
    box.querySelector("#lxm-sub-toggle").onclick = function(){
      var hide = body.style.display !== "none";
      body.style.display = hide ? "none" : "block";
      this.textContent = hide ? "+" : "−";
    };
    box.querySelector("#lxm-sub-save").onclick = function(){
      url = box.querySelector("#lxm-sub-url").value.trim();
      interval = Number(box.querySelector("#lxm-sub-interval").value)||DEF_INTERVAL;
      cfg.url=url; cfg.interval=interval; save(cfg); schedule(); render();
      toast(url ? "已保存，将每 "+interval+" 分钟自动更新" : "已清空订阅地址");
      if(url) doUpdate(true);
    };
    box.querySelector("#lxm-sub-now").onclick = function(){ doUpdate(false); };
    render();
  }
  function boot(){
    // 等 DOM 就绪后挂载 UI 并启动定时器
    var n=0;
    var iv=setInterval(function(){
      n++;
      if(document.body){ clearInterval(iv); buildUI(); schedule(); if(url) doUpdate(true); }
      else if(n>50){ clearInterval(iv); }
    },100);
  }
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",boot); else boot();
})();`;

  code = code.replace(NEEDLE, snippet);
  fs.writeFileSync(bundlePath, code, 'utf8');
  return true;
}

// CLI: node subscription-inject.js <bundlePath>
if (require.main === module) {
  const p = process.argv[2];
  if (!p) { console.error('用法: node subscription-inject.js <bundlePath>'); process.exit(1); }
  const changed = inject(path.resolve(p));
  console.log(changed ? '注入完成' : '无需注入');
}
module.exports = { inject };
