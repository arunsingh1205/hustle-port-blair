# Port Blair Hustle v2.6.0 - poster start screen: the key-art poster shows while the island loads, then "Tap to play"
# usage: python3 tools/poster_v260.py index.html --files poster   (run after ui_v250.py; images live in poster/ on the site)
#        python3 tools/poster_v260.py game.html                  (single-file build: images inlined)
# the images (bg_portrait.jpg, bg_landscape.jpg, logo.webp) are read from poster/ next to this tools folder
import os, sys, shutil, base64
here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:]]
files = None
if '--files' in args:
    i = args.index('--files'); files = args[i + 1]; del args[i:i + 2]
cur = args[0]
html = open(cur).read()
if '<!-- v2.6.0 poster -->' in html: raise SystemExit('already applied')
P = os.path.join(os.path.dirname(here), 'poster')
names = {'bgp': 'bg_portrait.jpg', 'bgl': 'bg_landscape.jpg', 'logo': 'logo.webp'}
src = {}
if files:
    out = os.path.join(os.path.dirname(os.path.abspath(cur)), files); os.makedirs(out, exist_ok=True)
    for k, n in names.items():
        if os.path.abspath(os.path.join(P, n)) != os.path.abspath(os.path.join(out, n)): shutil.copy(os.path.join(P, n), os.path.join(out, n))
        src[k] = files.rstrip('/') + '/' + n
else:
    mime = {'jpg': 'image/jpeg', 'webp': 'image/webp', 'png': 'image/png'}
    for k, n in names.items():
        src[k] = 'data:%s;base64,%s' % (mime[n.rsplit('.', 1)[1]], base64.b64encode(open(os.path.join(P, n), 'rb').read()).decode())

POSTER = r'''<!-- v2.6.0 poster -->
<style>
#poster{position:fixed;inset:0;z-index:60;background:#120d1c;overflow:hidden;color:#fff;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-user-select:none;user-select:none;touch-action:manipulation;transition:opacity .7s}
#poster picture,#poster .pbg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:62% 50%}
#poster .pshade{position:absolute;inset:0;pointer-events:none}
#poster .pcol{position:absolute;display:flex;flex-direction:column;align-items:center;text-align:center}
#poster .plogo{display:block;filter:drop-shadow(0 6px 18px rgba(0,0,0,.55));animation:plin 1s cubic-bezier(.2,1.4,.4,1) both}
#poster .ptag{font-weight:900;letter-spacing:.06em;text-transform:uppercase;text-shadow:0 2px 10px #000,0 0 2px #000;margin-top:.5em;animation:pfade 1.2s .5s both}
#poster .pbtn{margin-top:1em;border:0;border-radius:999px;padding:.8em 2.1em;font:900 1em system-ui,-apple-system,sans-serif;letter-spacing:.08em;color:#1b1200;background:linear-gradient(#ffe066,#ffb703);box-shadow:0 6px 24px rgba(255,183,3,.45),inset 0 -3px 0 rgba(0,0,0,.18);cursor:pointer;white-space:nowrap;max-width:92vw;overflow:hidden;text-overflow:ellipsis;animation:pfade 1s .8s both}
#poster .pbtn.wait{color:#fff;background:rgba(0,0,0,.45);box-shadow:inset 0 0 0 2px rgba(255,255,255,.35);cursor:default;font-weight:700;letter-spacing:.03em}
#poster .pbtn.go{animation:pfade 1s both,ppulse 1.6s 1s infinite}
#poster .pbar{width:100%;height:3px;border-radius:3px;background:rgba(255,255,255,.18);margin-top:.7em;overflow:hidden}
#poster .pbar i{display:block;height:100%;width:30%;background:#ffd23f;border-radius:3px;animation:pslide 1.3s infinite ease-in-out}
#poster .pkeys{margin-top:.9em;font-size:.72em;opacity:.85;text-shadow:0 1px 4px #000}
#poster .pcred{position:absolute;left:0;right:0;bottom:calc(6px + env(safe-area-inset-bottom));text-align:center;font-size:10px;opacity:.6;text-shadow:0 1px 3px #000;padding:0 10px}
body.touch #poster .pkeys{display:none}
@keyframes plin{from{opacity:0;transform:scale(.8) translateY(-12px)}to{opacity:1;transform:none}}
@keyframes pfade{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@keyframes ppulse{50%{transform:scale(1.06);box-shadow:0 6px 34px rgba(255,210,63,.8),inset 0 -3px 0 rgba(0,0,0,.18)}}
@keyframes pslide{0%{transform:translateX(-110%)}100%{transform:translateX(360%)}}
/* landscape: logo column on the calm left side of the art */
@media (min-aspect-ratio:1/1){
 #poster .pshade{background:linear-gradient(90deg,rgba(10,6,20,.62),rgba(10,6,20,.25) 42%,rgba(0,0,0,0) 60%),linear-gradient(0deg,rgba(0,0,0,.45),rgba(0,0,0,0) 30%)}
 #poster .pcol{left:calc(2vw + env(safe-area-inset-left));width:44vw;top:0;bottom:0;justify-content:center;font-size:clamp(12px,min(2.1vw,3.6vh),26px)}
 #poster .plogo{width:min(36vw,58vh)}
}
/* portrait (phones held upright): logo up top in the sky, button at the bottom */
@media (max-aspect-ratio:1/1){
 #poster .pbg{object-position:50% 50%}
 #poster .pshade{background:linear-gradient(180deg,rgba(20,10,40,.35),rgba(0,0,0,0) 32%),linear-gradient(0deg,rgba(0,0,0,.7),rgba(0,0,0,0) 30%)}
 #poster .pcol{left:0;right:0;top:calc(3.5vh + env(safe-area-inset-top));bottom:calc(5vh + env(safe-area-inset-bottom));font-size:clamp(12px,min(4.2vw,2.3vh),22px)}
 #poster .plogo{width:min(84vw,40vh)}
 #poster .ptag{font-size:.88em;letter-spacing:.03em;padding:0 14px}
 #poster .pspace{flex:1}
}
</style>
<div id="poster">
 <picture><source media="(max-aspect-ratio: 1/1)" srcset="__BGP__"><img class="pbg" src="__BGL__" alt="Port Blair Hustle"></picture>
 <div class="pshade"></div>
 <div class="pcol">
  <img class="plogo" src="__LOGO__" alt="Port Blair Hustle">
  <div class="ptag">Rain or shine, the hustle never stops.</div>
  <div class="pspace"></div>
  <button class="pbtn wait" id="pgo" type="button">Loading the island…</button>
  <div class="pbar" id="pbar"><i></i></div>
  <div class="pkeys">W A S D drive · F get out · E talk · J jobs · H horn</div>
 </div>
 <div class="pcred">Map © OpenStreetMap contributors · Skies &amp; textures: Poly Haven (CC0) · Art, characters &amp; music made with Higgsfield</div>
</div>
<script>
(() => {
  const P = document.getElementById('poster'), B = document.getElementById('pgo'), bar = document.getElementById('pbar');
  const touch = matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window && navigator.maxTouchPoints > 0);
  let ready = false, gone = false;
  const check = () => {
    if (gone) return;
    const t = document.getElementById('title2'), l = document.getElementById('load'), m = document.getElementById('loadmsg');
    if (t && l && getComputedStyle(l).display === 'none') {
      ready = true; B.className = 'pbtn go'; B.textContent = touch ? 'TAP TO PLAY' : 'CLICK OR PRESS ENTER TO PLAY'; bar.style.display = 'none'; return;
    }
    if (m && m.textContent) B.textContent = m.textContent.replace('Loading Port Blair…', 'Loading the island…').replace(/ [\w-]+ \((\d+) \/ (\d+)\)$/, ' $1/$2').replace(/ \(\w+\)$/, '');
    setTimeout(check, 250);
  };
  const start = (e) => {
    if (!ready || gone) return; gone = true; if (e) { e.preventDefault(); e.stopPropagation(); }
    if (touch) { const d = document.documentElement; try { const f = d.requestFullscreen || d.webkitRequestFullscreen; if (f) { const p = f.call(d); if (p && p.catch) p.catch(() => {}); } } catch (_) {} try { screen.orientation.lock('landscape').catch(() => {}); } catch (_) {} }
    const t = document.getElementById('title2'); if (t) t.click();   // the game's own start: sound on, HUD on, keys on
    P.style.opacity = '0'; P.style.pointerEvents = 'none'; setTimeout(() => P.remove(), 750);
  };
  P.addEventListener('click', start);
  addEventListener('keydown', (e) => { if (gone) return; e.stopImmediatePropagation(); if (e.code === 'Enter' || e.code === 'Space') start(e); }, true);
  window.__poster = { start, get ready() { return ready; } };
  check();
})();
</script>
'''
POSTER = POSTER.replace('__BGP__', src['bgp']).replace('__BGL__', src['bgl']).replace('__LOGO__', src['logo'])
assert html.count('<body>') == 1, 'no <body>'
html = html.replace('<body>', '<body>\n' + POSTER, 1)
open(cur, 'w').write(html)
print('poster added to', cur)
