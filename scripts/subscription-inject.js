// subscription-inject.js
// 把「音源订阅 + 聚合脚本自动展开 + 定时更新」功能注入 songloft 洛雪插件前端。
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
  var API = "/api/v1/jsplugin/lxmusicplus/api";
  var DEF_INTERVAL = 30;
  function token(){
    try { var r=localStorage.getItem("songloft-auth"); if(r){var t=JSON.parse(r).accessToken||""; if(t)return t;} } catch(e){}
    try { return new URLSearchParams(location.search).get("access_token")||""; } catch(e){}
    return "";
  }
  function apiJson(p, opts){
    var sep = p.indexOf("?")>=0 ? "&" : "?";
    return fetch(p+sep+"access_token="+encodeURIComponent(token()), Object.assign({headers:{"Content-Type":"application/json"}},opts||{})).then(function(r){return r.json();});
  }
  function load(){ try{ return JSON.parse(localStorage.getItem(KEY)||"{}"); }catch(e){ return {}; } }
  function save(cfg){ localStorage.setItem(KEY, JSON.stringify(cfg)); }
  function fmt(t){ try{ return new Date(t).toLocaleString(); }catch(e){ return "-"; } }
  function toast(msg){
    var t=document.createElement("div");
    t.textContent=msg;
    t.style.cssText="position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:rgba(20,20,20,.92);color:#fff;padding:10px 18px;border-radius:8px;font-size:13px;z-index:2147483647;box-shadow:0 4px 18px rgba(0,0,0,.3);";
    document.body.appendChild(t); setTimeout(function(){ t.remove(); },2600);
  }

  var cfg = load();
  var url = cfg.url || "";
  var interval = Number(cfg.interval)||DEF_INTERVAL;
  var timer = null;

  // 从聚合脚本文本里拆出每个子源 -> 独立 .js 脚本
  function splitAggregate(text){
    var out=[];
    // 格式A：新版 JSON 数组  const EMBEDDED = [{"id":..,"name":..,"code":"..."},...]
    var em=text.match(/const EMBEDDED\s*=\s*(\[)/);
    if(em){
      var st=text.indexOf("[",em.index), depth=0, inStr=false, esc=false, en=-1;
      for(var k=st;k<text.length;k++){
        var ch=text.charAt(k);
        if(inStr){ if(esc){esc=false;continue;} if(ch==="\\"){esc=true;continue;} if(ch==="\"")inStr=false; continue; }
        if(ch==="\""){inStr=true;continue;}
        if(ch==="[")depth++; else if(ch==="]"){depth--; if(depth===0){en=k;break;}}
      }
      if(en>st){
        try{
          var arr=JSON.parse(text.slice(st,en+1));
          var seen={};
          arr.forEach(function(x){
            if(!x||!x.code) return;
            var nm=(x.code.match(/@name\s+([^\n\r*]+)/)||[])[1]||x.name||"source";
            nm=nm.trim();
            var finalName=nm;
            if(seen[nm]) finalName=nm+"-"+String(x.id||"").slice(0,6);
            seen[nm]=(seen[nm]||0)+1;
            var body=x.code.replace(/@name\s+[^\n\r*]+/, "@name "+finalName);
            out.push({filename:(x.id||("s"+out.length))+".js", content:body, srcName:nm});
          });
          if(out.length) return out;
        }catch(e){ /* 解析失败则回退到格式B */ }
      }
    }
    // 格式B：旧版静态内联  {id:"...", name:"...", init: function(...){...}}
    var re=/\{\s*\n\s*id:\s*"([a-z0-9]+)",\s*\n\s*name:\s*"([^"]+)",/g;
    var m, starts=[];
    while((m=re.exec(text))!==null){ starts.push({id:m[1],name:m[2],pos:re.lastIndex}); }
    if(starts.length===0) return out;
    var marker="init: function (globalThis, lx, console) {";
    starts.forEach(function(s){
      var i=text.indexOf(marker,s.pos);
      if(i<0) return;
      var bodyStart=i+marker.length, depth=1, j=bodyStart;
      var inStr=null,esc=false,inLine=false,inBlock=false;
      while(j<text.length && depth>0){
        var c=text.charAt(j),n=text.charAt(j+1);
        if(inLine){ if(c==="\n")inLine=false; j++; continue; }
        if(inBlock){ if(c==="*"&&n==="/"){inBlock=false;j+=2;continue;} j++; continue; }
        if(inStr){ if(esc){esc=false;j++;continue;} if(c==="\\"){esc=true;j++;continue;} if(c===inStr)inStr=null; j++; continue; }
        if(c==="/"&&n==="/"){inLine=true;j+=2;continue;}
        if(c==="/"&&n==="*"){inBlock=true;j+=2;continue;}
        if(c==="\""||c==="'"||c==="\`"){inStr=c;j++;continue;}
        if(c==="{")depth++; else if(c==="}")depth--;
        j++;
      }
      if(depth===0){
        var body=text.slice(bodyStart,j-1).trim();
        if(body){
          // 避免 @name 重名导致后端同名覆盖：重名时追加 id 后缀
          var nm=(body.match(/@name\s+([^\n\r*]+)/)||[])[1];
          if(nm){
            var clean=nm.trim();
            var dup=out.some(function(o){return o.srcName===clean;});
            if(dup){
              body=body.replace(/@name\s+[^\n\r*]+/, "@name "+clean+"-"+s.id.slice(0,6));
            }
            out.push({filename:s.id+".js", content:body, srcName:clean});
          } else {
            out.push({filename:s.id+".js", content:body, srcName:s.name});
          }
        }
      }
    });
    return out;
  }
  function uploadScripts(scripts){
    // 逐个上传（后端 importFromJS 同名覆盖，不会堆积）
    var i=0, results=[];
    function next(){
      if(i>=scripts.length) return Promise.resolve({code:0,msg:"导入 "+results.length+" 条",count:results.length,results:results});
      var s=scripts[i++];
      var fd=new FormData();
      fd.append("file", new Blob([s.content],{type:"application/javascript"}), s.filename);
      var sep=(API+"/sources/import").indexOf("?")>=0?"&":"?";
      return fetch(API+"/sources/import"+sep+"access_token="+encodeURIComponent(token()),{method:"POST",body:fd})
        .then(function(r){return r.json();})
        .then(function(r){ results.push({name:s.filename,ok:!!(r&&r.code===0),msg:r&&r.msg}); return next(); })
        .catch(function(e){ results.push({name:s.filename,ok:false,msg:String(e&&e.message||e)}); return next(); });
    }
    return next();
  }
  function fetchText(u){
    // 空壳版：只下载用户填的订阅地址（不内置、不回退任何本地音源）
    return fetch(u).then(function(r){
      if(!r.ok) throw new Error("HTTP "+r.status);
      return r.text();
    });
  }
  // 用 <script src> 绕过 CORS 加载远程脚本（script 标签不受同源策略限制）。
  // 聚合脚本会 new Function(...) 执行每个子源；我们临时 hook Function 捕获
  // 这些子源码，并伪装 lx 环境让脚本走完循环。拿到源码后即可拆成独立脚本。
  function loadScriptCapture(u){
    return new Promise(function(resolve,reject){
      var S=window.Function, captured=[], done=false;
      var fakeEnv={
        EVENT_NAMES:{inited:'inited',request:'request',updateAlert:'updateAlert'},
        version:'1', env:{}, currentScriptInfo:{name:'',rawScript:'',version:''},
        utils:{}, on:function(){}, send:function(){}, request:function(){},
        _dispatch:function(){}
      };
      var prevLx=globalThis.lx;
      function cleanup(){
        try{ window.Function=S; }catch(e){}
        try{ if(prevLx===undefined) delete globalThis.lx; else globalThis.lx=prevLx; }catch(e){}
      }
      var timer=setTimeout(function(){ if(done)return; done=true; cleanup(); reject(new Error("脚本加载超时")); },15000);
      try{ globalThis.lx=fakeEnv; }catch(e){}
      try{
        window.Function=function(){
          var args=Array.prototype.slice.call(arguments);
          var body=args[args.length-1];
          if(typeof body==='string') captured.push(body);
          return function(){}; // 空实现，阻止子源真的执行
        };
        window.Function.prototype=S.prototype;
      }catch(e){}
      var tag=document.createElement('script');
      tag.src=u; tag.async=true;
      tag.onload=function(){ if(done)return; done=true; clearTimeout(timer); cleanup(); resolve(captured); };
      tag.onerror=function(){ if(done)return; done=true; clearTimeout(timer); cleanup(); reject(new Error("脚本加载失败(CORS/网络)")); };
      (document.head||document.body).appendChild(tag);
    });
  }
  function importJsAuto(u){
    // 空壳版：内容完全来自用户填的地址，绝不内置任何音源
    return fetchText(u).then(function(text){
      var parts=splitAggregate(text);
      if(parts.length>1){ return uploadScripts(parts); }
      return apiJson(API+"/sources/import-url",{method:"POST",body:JSON.stringify({url:u})});
    }).catch(function(err){
      // fetch 被 CORS 拦时，改用 <script> 标签加载 + hook Function 捕获子源
      return loadScriptCapture(u).then(function(bodies){
        var parts=[];
        bodies.forEach(function(body,i){
          if(!body || body.length<50) return;
          var nm=(body.match(/@name\s+([^\n\r*]+)/)||[])[1];
          var fn=nm ? (nm.trim().replace(/[^\w\u4e00-\u9fa5-]/g,'_')+'.js') : ('source'+i+'.js');
          parts.push({filename:fn, content:body});
        });
        if(!parts.length) throw new Error("未捕获到子源");
        return uploadScripts(parts);
      });
    });
  }
  function isZip(u){ return /\.zip(\?|$)/i.test(u||""); }
  function importZip(u){
    return fetch(u).then(function(r){ if(!r.ok) throw new Error("下载 zip 失败: HTTP "+r.status); return r.blob(); })
      .then(function(blob){
        var fd=new FormData(); fd.append("file", blob, "sources.zip");
        var sep=(API+"/sources/import").indexOf("?")>=0?"&":"?";
        return fetch(API+"/sources/import"+sep+"access_token="+encodeURIComponent(token()),{method:"POST",body:fd}).then(function(r){return r.json();});
      });
  }
  function doUpdate(silent){
    if(!url){ if(!silent) toast("请先填写订阅地址"); return Promise.resolve(); }
    var p = isZip(url) ? importZip(url) : importJsAuto(url);
    return p.then(function(r){
        var ok = r && r.code===0;
        var detail = (r&&r.count) ? ("，共 "+r.count+" 条") : "";
        cfg.last = Date.now(); cfg.lastOk = ok; cfg.lastMsg = (ok?"成功"+detail:((r&&r.msg)||"失败"));
        save(cfg); render();
        if(!silent) toast(ok?("订阅源已更新"+detail):("更新失败: "+cfg.lastMsg));
      })
      .catch(function(e){ cfg.last=Date.now(); cfg.lastOk=false; cfg.lastMsg=String(e&&e.message||e); save(cfg); render(); if(!silent) toast("更新失败: "+cfg.lastMsg); });
  }
  function schedule(){
    if(timer) clearInterval(timer);
    if(url && interval>0){ timer = setInterval(function(){ doUpdate(true); }, interval*60*1000); }
  }

  // === UI：注入到设置页「自定义源」区块内 ===
  function makeCard(){
    var card=document.createElement("div");
    card.id="lxm-subscription-box";
    card.style.cssText="margin:12px 0;padding:12px;border:1px solid #e0e0e0;border-radius:10px;background:rgba(127,127,127,.04);font-size:12px;";
    card.innerHTML =
      '<div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">'+
        '<strong style="font-size:13px;">📡 音源订阅 <span style="font-size:10px;opacity:.6;">自动更新聚合源内全部音源</span></strong>'+
      '</div>'+
      '<div class="lxm-sub-status" style="opacity:.65;margin-bottom:8px;word-break:break-all;"></div>'+
      '<input class="lxm-sub-url" type="text" placeholder="粘贴聚合音源 .js 订阅地址（会自动展开全部音源）" style="width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid #bbb;border-radius:6px;font-size:12px;margin-bottom:6px;background:transparent;color:inherit;" />'+
      '<div style="display:flex;gap:6px;align-items:center;margin-bottom:8px;">'+
        '<span>每</span><input class="lxm-sub-interval" type="number" min="1" style="width:56px;padding:4px 6px;border:1px solid #bbb;border-radius:6px;background:transparent;color:inherit;" /><span>分钟自动更新</span>'+
      '</div>'+
      '<div style="display:flex;gap:6px;">'+
        '<button class="lxm-sub-save" style="padding:6px 14px;border:0;border-radius:6px;background:#1677ff;color:#fff;cursor:pointer;">保存</button>'+
        '<button class="lxm-sub-now" style="padding:6px 14px;border:0;border-radius:6px;background:rgba(127,127,127,.18);color:inherit;cursor:pointer;">立即更新</button>'+
      '</div>';
    card.querySelector(".lxm-sub-url").value=url;
    card.querySelector(".lxm-sub-interval").value=interval;
    card.querySelector(".lxm-sub-save").onclick=function(){
      url=card.querySelector(".lxm-sub-url").value.trim();
      interval=Number(card.querySelector(".lxm-sub-interval").value)||DEF_INTERVAL;
      cfg.url=url; cfg.interval=interval; save(cfg); schedule(); render();
      toast(url?("已保存，将每 "+interval+" 分钟自动更新"):"已清空订阅地址");
      if(url) doUpdate(true);
    };
    card.querySelector(".lxm-sub-now").onclick=function(){ doUpdate(false); };
    return card;
  }
  function mountIntoSettings(){
    if(document.getElementById("lxm-subscription-box")) return;
    var section=document.querySelector(".lxm-source-section");
    if(!section) return;
    section.appendChild(makeCard());
    render();
  }
  function render(){
    var box=document.getElementById("lxm-subscription-box");
    if(!box) return;
    var st = url ? ("上次更新: "+fmt(cfg.last)+" ("+(cfg.lastOk?"成功":cfg.lastMsg)+")") : "未配置订阅地址";
    var s=box.querySelector(".lxm-sub-status"); if(s) s.textContent=st;
  }
  function boot(){
    // 监听 DOM，等到设置页的「自定义源」区块出现后插入卡片
    var tries=0;
    var iv=setInterval(function(){
      tries++;
      mountIntoSettings();
      if(tries>600) clearInterval(iv); // 兜底：最多监听 60 秒
    },100);
    schedule();
    if(url) doUpdate(true);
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
