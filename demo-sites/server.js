// Demo websites for ConsentProbe.
//
// Everything here is fictional and runs on *.localhost (Chromium resolves any
// *.localhost name to 127.0.0.1), so the demo needs no internet and touches no
// real company. Each host plays a role:
//
//   shop.localhost             "Kirana Kart", a grocery shop (two releases)
//   news.localhost             "Deccan Daily", a news site run by the same team
//   cdn.consentkit.localhost   "ConsentKit", a cookie-banner vendor (not a tracker)
//   fonts.localhost            a font CDN (third party, but no identifiers)
//   insights.localhost         an analytics vendor
//   adnet.localhost            an advertising pixel
//   chat.localhost             a customer-support chat widget
//   heatmap.localhost          a session-recording vendor
//
// Planted behaviour (what the agent should discover):
//   Kirana Kart release 1: analytics loads before consent; the ad pixel and the
//     chat widget load even after "Reject all".
//   Kirana Kart release 2: the ad pixel is fixed, but the release adds a
//     session recorder that also ignores "Reject all" (a regression).
//   Deccan Daily: same banner vendor, the same ad-pixel bug as release 1, and
//     the same chat widget.

import express from 'express';
import { randomBytes } from 'node:crypto';

const state = { shopRelease: 1 };
export const getShopRelease = () => state.shopRelease;
export const setShopRelease = (r) => { state.shopRelease = r === 2 ? 2 : 1; return state.shopRelease; };

const id = () => randomBytes(8).toString('hex');
const hostOf = (req) => (req.headers.host || '').split(':')[0].toLowerCase();

function page({ title, brand, accent, body, head = '', tags }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
${head}
<link rel="stylesheet" href="${origin('fonts')}/inter.css">
<style>
body{margin:0;font:16px/1.5 Inter,system-ui,sans-serif;color:#1b1b1b;background:#fafaf7}
header{background:${accent};color:#fff;padding:14px 24px;display:flex;justify-content:space-between;align-items:center}
header b{font-size:20px}main{max-width:960px;margin:0 auto;padding:24px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:16px}
.card{background:#fff;border:1px solid #e5e5df;border-radius:10px;padding:16px}
.demo{font-size:13px;color:#777;margin-top:32px}
</style>
<script src="${origin('cdn.consentkit')}/ck.js"></script>
</head><body>
<header><b>${brand}</b><span>Demo site for ConsentProbe</span></header>
<main>${body}<p class="demo">Fictional demo site. Every vendor on this page is simulated on localhost.</p></main>
<script>${tags}</script>
</body></html>`;
}

// Origins are built from the port the page was served on, so the demo works on any port.
const PORT = Number(process.env.DEMO_PORT || 4400);
const origin = (name) => `http://${name}.localhost:${PORT}`;

const loader = `function cpLoad(src){var s=document.createElement('script');s.src=src;document.head.appendChild(s);}`;

function shopPage() {
  const r = state.shopRelease;
  const products = ['Basmati rice 5 kg', 'Toor dal 1 kg', 'Filter coffee 500 g', 'Groundnut oil 1 L', 'Alphonso mango pulp', 'Masala chai 250 g']
    .map((p, i) => `<div class="card"><b>${p}</b><p>₹${[499, 189, 340, 210, 260, 150][i]}</p><button>Add to cart</button></div>`).join('');
  // Release 1: ad pixel ignores the visitor's choice. Release 2: the pixel is gated,
  // but a new session recorder is added without a consent check.
  const onDecision = r === 1
    ? `ConsentKit.onDecision(function(c){
         cpLoad('${origin('adnet')}/px.js');      // bug: ignores c.advertising
         cpLoad('${origin('chat')}/widget.js');   // support chat
       });`
    : `ConsentKit.onDecision(function(c){
         if (c.advertising) cpLoad('${origin('adnet')}/px.js');   // fixed in release 2
         cpLoad('${origin('heatmap')}/rec.js');   // new in release 2: no consent check
         cpLoad('${origin('chat')}/widget.js');   // support chat
       });`;
  return page({
    title: 'Kirana Kart — groceries delivered',
    brand: `Kirana Kart <small style="font-weight:400;opacity:.8">release ${r}.0</small>`,
    accent: '#0f6e4f',
    // Analytics in <head> runs before any consent (planted in both releases).
    head: `<script src="${origin('insights')}/i.js"></script>`,
    body: `<h1>Fresh groceries, delivered in 30 minutes</h1><div class="grid">${products}</div>`,
    tags: `${loader}\n${onDecision}`
  });
}

function newsPage() {
  const stories = ['Metro phase 3 corridor gets approval', 'Monsoon review: city drains audited', 'Startups line up for data-protection deadline', 'Weekend: lake walks reopen']
    .map((s) => `<article class="card"><b>${s}</b><p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p></article>`).join('');
  return page({
    title: 'Deccan Daily — news',
    brand: 'Deccan Daily',
    accent: '#1f3b73',
    body: `<h1>Today's top stories</h1><div class="grid">${stories}</div>`,
    tags: `${loader}
      ConsentKit.onDecision(function(c){
        cpLoad('${origin('adnet')}/px.js');       // same bug as Kirana Kart release 1
        cpLoad('${origin('chat')}/widget.js');    // same support chat vendor
        if (c.analytics) cpLoad('${origin('insights')}/i.js');
      });`
  });
}

// ConsentKit: a small, realistic two-layer banner. "Reject all" sits on the
// second layer, behind "Manage choices", as it does on many real sites.
const consentKit = `(function(){
  var KEY='ck_choice';
  var listeners=[];
  function get(){try{return JSON.parse(localStorage.getItem(KEY)||'null')}catch(e){return null}}
  window.ConsentKit={get:get,onDecision:function(fn){listeners.push(fn);var c=get();if(c)fn(c);}};
  function decide(c){try{localStorage.setItem(KEY,JSON.stringify(c))}catch(e){}
    var b=document.getElementById('ck-banner');if(b)b.remove();
    listeners.forEach(function(fn){fn(c)});}
  function render(){
    if(get())return;
    var css=document.createElement('style');
    css.textContent='#ck-banner{position:fixed;left:16px;right:16px;bottom:16px;z-index:9999;background:#fff;border:1px solid #ddd;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.18);padding:18px 20px;font:15px/1.45 system-ui,sans-serif;max-width:720px;margin:0 auto}'+
      '#ck-banner button{font:inherit;padding:9px 16px;border-radius:8px;border:1px solid #bbb;background:#fff;cursor:pointer;margin:6px 8px 0 0}'+
      '#ck-banner .ck-primary{background:#111;color:#fff;border-color:#111}#ck-panel label{display:block;margin:6px 0}';
    document.head.appendChild(css);
    var d=document.createElement('div');d.id='ck-banner';d.className='consentkit-banner';
    d.setAttribute('role','dialog');d.setAttribute('aria-label','Cookie consent');
    d.innerHTML='<p><b>Your privacy</b><br>We use cookies to run this site and, with your permission, for analytics and advertising. <a href="#privacy">Privacy notice</a></p>'+
      '<div id="ck-first"><button id="ck-manage">Manage choices</button><button id="ck-accept" class="ck-primary">Accept all</button></div>'+
      '<div id="ck-panel" hidden><label><input type="checkbox" checked disabled> Strictly necessary</label>'+
      '<label><input type="checkbox" id="ck-an"> Analytics</label><label><input type="checkbox" id="ck-ad"> Advertising</label>'+
      '<button id="ck-save">Save choices</button><button id="ck-reject">Reject all</button></div>';
    document.body.appendChild(d);
    document.getElementById('ck-accept').onclick=function(){decide({analytics:true,advertising:true})};
    document.getElementById('ck-manage').onclick=function(){document.getElementById('ck-first').hidden=true;document.getElementById('ck-panel').hidden=false};
    document.getElementById('ck-save').onclick=function(){decide({analytics:document.getElementById('ck-an').checked,advertising:document.getElementById('ck-ad').checked})};
    document.getElementById('ck-reject').onclick=function(){decide({analytics:false,advertising:false})};
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',render);else render();
})();`;

// Vendor scripts. Each sends an identifier, as real trackers do.
const vendorScripts = {
  insights: `(function(){var k='_ins_id',m=document.cookie.match(/_ins_id=([^;]+)/),v=m?m[1]:Math.random().toString(36).slice(2,12)+Date.now().toString(36);
    document.cookie=k+'='+v+'; path=/; max-age=31536000';
    new Image().src='${origin('insights')}/collect?cid='+v+'&ev=pageview&url='+encodeURIComponent(location.href);})();`,
  adnet: `(function(){new Image().src='${origin('adnet')}/px?uid='+Math.random().toString(36).slice(2,14)+'&ev=PageView&src='+encodeURIComponent(location.host);})();`,
  chat: `(function(){var b=document.createElement('div');b.textContent='Chat with us';
    b.style.cssText='position:fixed;right:20px;bottom:20px;background:#0f6e4f;color:#fff;padding:10px 14px;border-radius:20px;font:14px system-ui';
    document.body.appendChild(b);fetch('${origin('chat')}/session?sid='+Math.random().toString(36).slice(2,14)).catch(function(){});})();`,
  heatmap: `(function(){var vid=Math.random().toString(36).slice(2,14);
    function send(){new Image().src='${origin('heatmap')}/rec?vid='+vid+'&events='+Math.floor(Math.random()*40);}
    send();setInterval(send,1500);})();`
};

const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');

export function createDemoApp() {
  const app = express();
  app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  app.use((req, res) => {
    const host = hostOf(req);
    const p = req.path;
    const js = (body) => res.type('application/javascript').send(body);
    const pixel = (cookieName) => {
      res.set('Set-Cookie', `${cookieName}=${id()}; Path=/; Max-Age=31536000`);
      res.type('image/gif').send(gif);
    };

    switch (host) {
      case 'shop.localhost':
        if (p === '/' || p === '/index.html') return res.type('html').send(shopPage());
        break;
      case 'news.localhost':
        if (p === '/' || p === '/index.html') return res.type('html').send(newsPage());
        break;
      case 'cdn.consentkit.localhost':
        if (p === '/ck.js') return js(consentKit);
        break;
      case 'fonts.localhost':
        if (p === '/inter.css') return res.type('text/css').send('/* demo font stylesheet */');
        break;
      case 'insights.localhost':
        if (p === '/i.js') return js(vendorScripts.insights);
        if (p === '/collect') return pixel('ins_srv');
        break;
      case 'adnet.localhost':
        if (p === '/px.js') return js(vendorScripts.adnet);
        if (p === '/px') return pixel('adn_uid');
        break;
      case 'chat.localhost':
        if (p === '/widget.js') return js(vendorScripts.chat);
        if (p === '/session') { res.set('Set-Cookie', `chat_sid=${id()}; Path=/`); return res.json({ ok: true }); }
        break;
      case 'heatmap.localhost':
        if (p === '/rec.js') return js(vendorScripts.heatmap);
        if (p === '/rec') return pixel('hm_vid');
        break;
    }
    res.status(404).type('text/plain').send('Not found');
  });
  return app;
}

export function startDemoSites(port = PORT) {
  return new Promise((resolve) => {
    const server = createDemoApp().listen(port, '127.0.0.1', () => resolve(server));
  });
}

const runDirectly = /demo-sites[\\/]server\.js$/.test(process.argv[1] || '');
if (runDirectly) {
  startDemoSites().then(() => console.log(`Demo sites on http://shop.localhost:${PORT} and http://news.localhost:${PORT}`));
}
