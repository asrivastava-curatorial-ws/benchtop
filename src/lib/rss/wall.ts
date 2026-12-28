/** The news wall as a page of its own, for any screen on the network: it reads a feed from the same server. */
import { escapeAttribute, escapeHtml } from './tree';

export interface WallLook {
  title: string;
  /** Seconds for each item. */
  seconds: number;
  dark: boolean;
  accent: string;
  /** A code with the article's address, for visitors' phones. */
  code: boolean;
  clock: boolean;
  /** How many items take turns. */
  most: number;
}

export const WALL: WallLook = { title: 'News', seconds: 12, dark: true, accent: '#4fc38a', code: true, clock: true, most: 20 };

/**
 * One file for the server. `feed` is the name of a feed the same server makes; the codes are made
 * beforehand only for the preview, so here the page draws them with the small coder it carries.
 */
export function wallPage(look: WallLook, feed: string, coder: string): string {
  const colours = look.dark ? { back: '#0d1512', text: '#f2f7f4', soft: '#a9bab1' } : { back: '#f7f9f8', text: '#14201a', soft: '#4c5d54' };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(look.title)}</title>
<style>
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{background:${colours.back};color:${colours.text};font-family:system-ui,"Noto Sans","Noto Sans Kannada","Noto Sans Devanagari",sans-serif;overflow:hidden;cursor:none}
main{height:100%;display:grid;grid-template-rows:auto 1fr auto;padding:4vh 5vw}
header,footer{display:flex;justify-content:space-between;align-items:center;gap:3vw;font-size:2.6vh;color:${colours.soft}}
header strong{color:${escapeAttribute(look.accent)};font-size:3.4vh}
article{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4vw;align-items:center;min-height:0;transition:opacity .6s}
h1{font-size:clamp(28px,7.2vh,120px);line-height:1.12;margin:0 0 2.4vh;text-wrap:balance}
p{font-size:3.2vh;line-height:1.45;margin:0;color:${colours.soft};display:-webkit-box;-webkit-line-clamp:6;-webkit-box-orient:vertical;overflow:hidden}
#code{background:#fff;border-radius:1vh;padding:1vh;width:24vh;height:24vh}
#code svg{width:100%;height:100%;display:block}
#bar{height:.6vh;background:${escapeAttribute(look.accent)};width:0;margin-top:2vh}
@media (prefers-reduced-motion:reduce){article{transition:none}#bar{display:none}}
</style>
</head>
<body>
<main>
<header><strong>${escapeHtml(look.title)}</strong><span id="clock"></span></header>
<article aria-live="polite"><div><h1 id="title">…</h1><p id="text"></p></div><div id="code" hidden></div></article>
<footer><span id="from"></span><span id="count"></span></footer>
<div id="bar"></div>
</main>
<script>
${coder}
(function(){
  var FEED=${JSON.stringify(`/feeds/${feed}.json`)},SECONDS=${Math.max(3, Math.round(look.seconds))},MOST=${Math.max(1, Math.round(look.most))},CODE=${look.code},CLOCK=${look.clock};
  var items=[],at=-1,one=function(id){return document.getElementById(id)};
  function words(html){var d=new DOMParser().parseFromString(html||'','text/html');return (d.body.textContent||'').replace(/\\s+/g,' ').trim()}
  function load(){fetch(FEED,{cache:'no-store'}).then(function(r){return r.json()}).then(function(f){items=(f.items||[]).slice(0,MOST);if(at<0)next()}).catch(function(){if(at<0){one('title').textContent='Waiting for the news…';setTimeout(load,15000)}})}
  function next(){
    if(!items.length)return;
    at=(at+1)%items.length;
    var i=items[at],a=document.querySelector('article'),bar=one('bar');
    a.style.opacity=0;
    setTimeout(function(){
      one('title').textContent=i.title||'';
      var t=words(i.summary||i.content_html||i.content_text);
      one('text').textContent=t===i.title?'':t;
      one('from').textContent=[(i.authors&&i.authors[0]&&i.authors[0].name)||'',i.date_published?new Date(i.date_published).toLocaleDateString([], {day:'numeric',month:'long',year:'numeric'}):''].filter(Boolean).join(', ');
      one('count').textContent=(at+1)+' / '+items.length;
      var c=one('code');c.hidden=!(CODE&&i.url);
      if(!c.hidden)c.innerHTML=qrSvg(i.url);
      a.style.opacity=1;
    },at===0&&!one('from').textContent?0:600);
    bar.style.transition='none';bar.style.width='0';void bar.offsetWidth;bar.style.transition='width '+SECONDS+'s linear';bar.style.width='100%';
    clearTimeout(next.timer);next.timer=setTimeout(next,SECONDS*1000);
  }
  function tick(){one('clock').textContent=new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}
  document.addEventListener('keydown',function(e){if(e.key==='ArrowRight'||e.key===' ')next();if(e.key==='ArrowLeft'){at=(at-2+items.length)%items.length;next()}if(e.key==='f'&&document.documentElement.requestFullscreen)document.documentElement.requestFullscreen()});
  document.addEventListener('click',function(){if(document.documentElement.requestFullscreen)document.documentElement.requestFullscreen()});
  if(CLOCK){tick();setInterval(tick,5000)}
  load();setInterval(load,300000);
})();
</script>
</body>
</html>
`;
}
