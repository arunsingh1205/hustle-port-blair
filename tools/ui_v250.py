# Port Blair Hustle v2.5.0 - one game look: fonts, HUD, loading and title screens (desktop and phone)
# usage: python3 ui_v250.py in.html out.html   (run after mobile_v240.py; fonts live in lib/fonts on the site)
import sys
src, out = sys.argv[1], sys.argv[2]
html = open(src).read()
def rep(a, b):
    global html
    assert html.count(a) == 1, 'patch point not found (%d): %s' % (html.count(a), a[:80])
    html = html.replace(a, b)
if 'ui v2.5.0' in html: raise SystemExit('already applied')

# the touch layer must leave the title screen alone, so a tap starts the game
rep("const t2 = $('title2'); if (t2 && t2.offsetParent !== null && getComputedStyle(t2).display !== 'none' && getComputedStyle(t2).visibility !== 'hidden') return true;",
    "if ($('title2')) return true;")

# engine sound: silent on foot, a faint soft hum when parked (it was a constant clicky "t-t-t-t" at idle)
rep("SND.g.gain.setTargetAtTime(0.018 + throttle * 0.018 + Math.min(v, 15) * 0.0007, t, 0.15);",
    "const idle = v < 0.4 && throttle < 0.05; SND.g.gain.setTargetAtTime(window.__onFoot ? 0 : idle ? 0.004 : 0.012 + throttle * 0.016 + Math.min(v, 15) * 0.0007, t, 0.25); if (SND.lg) SND.lg.gain.setTargetAtTime(window.__onFoot ? 0 : idle ? 0.0008 : 0.009, t, 0.25);")
# the engine's putt-putt wobble rides on top of its volume: keep a handle so it goes quiet too
rep("Object.assign(SND, { o1, o2, f, g, lfo });", "Object.assign(SND, { o1, o2, f, g, lfo, lg });")
# crickets removed: their pulse was added on top of a zero volume, so they ticked all day long
rep("o.connect(og); og.connect(SND.master); o.start(); lfo.start(); AMB.cricket = og;", "AMB.cricket = og; /* crickets off */")
rep("SND.f.frequency.setTargetAtTime(380 + v * 22 + throttle * 220, t, 0.1);",
    "SND.f.frequency.setTargetAtTime((v < 0.4 && throttle < 0.05) ? 160 : 380 + v * 22 + throttle * 220, t, 0.1);")

# phones: steady 30 frames a second (about half the work, so far less heat); GRAPHICS: HIGH lifts the cap
rep("const __mob = matchMedia('(pointer: coarse)').matches;", "const __mob = matchMedia('(pointer: coarse)').matches; window.__fpsCap = __mob ? 30 : 0;")
rep("renderer.setAnimationLoop(() => {", "renderer.setAnimationLoop((__tms) => { if (window.__fpsCap && __tms - (window.__lastF || 0) < 1000 / window.__fpsCap - 3) return; window.__lastF = __tms;")
# resolution: judge phones against the 30 fps target (not 60), so a capped phone is not mistaken for a slow one and blurred
rep("const AR = { t: 0, n: 0, sum: 0, pr: Math.min(devicePixelRatio, __mob ? 1 : 1.5), max: Math.min(devicePixelRatio, __mob ? 1.5 : 2) };",
    "const AR = { t: 0, n: 0, sum: 0, pr: Math.min(devicePixelRatio, __mob ? 1.1 : 1.5), max: Math.min(devicePixelRatio, __mob ? 1.3 : 2) };")
rep("if (avg > 0.026 && pr > (__mob ? 0.7 : 1)) pr = Math.max(__mob ? 0.7 : 1, pr - 0.15); else if (avg < 0.0135 && pr < AR.max)",
    "if (avg > (__mob ? 0.046 : 0.026) && pr > (__mob ? 0.8 : 1)) pr = Math.max(__mob ? 0.8 : 1, pr - 0.1); else if (avg < (__mob ? 0.037 : 0.0135) && pr < AR.max)")
rep("const v = window.__toggleHQ(); b.textContent = v ? 'GRAPHICS: HIGH' : 'GRAPHICS: FAST';",
    "const v = window.__toggleHQ(); window.__fpsCap = v ? 0 : 30; b.textContent = v ? 'GRAPHICS: HIGH (60 FPS, WARMER)' : 'GRAPHICS: FAST';")

# loading screen markup: logo, progress bar, tip
rep('<div id="load"><b>PORT BLAIR HUSTLE</b><span id="loadmsg">Loading Port Blair…</span></div>',
    '<div id="load"><div class="lsub">ANDAMAN &amp; NICOBAR ISLANDS</div><b>PORT BLAIR HUSTLE</b>'
    '<div class="lbar"><i id="lbarv"></i></div><span id="loadmsg">Loading Port Blair…</span><div class="ltip" id="ltip"></div></div>')

UI = r"""
<style id="ui250">
/* ui v2.5.0: one game look */
@font-face{font-family:'Teko';font-weight:500;font-display:swap;src:url(lib/fonts/teko-500.woff2) format('woff2')}
@font-face{font-family:'Teko';font-weight:600;font-display:swap;src:url(lib/fonts/teko-600.woff2) format('woff2')}
@font-face{font-family:'Teko';font-weight:700;font-display:swap;src:url(lib/fonts/teko-700.woff2) format('woff2')}
@font-face{font-family:'Rajdhani';font-weight:500;font-display:swap;src:url(lib/fonts/rajdhani-500.woff2) format('woff2')}
@font-face{font-family:'Rajdhani';font-weight:600;font-display:swap;src:url(lib/fonts/rajdhani-600.woff2) format('woff2')}
@font-face{font-family:'Rajdhani';font-weight:700;font-display:swap;src:url(lib/fonts/rajdhani-700.woff2) format('woff2')}
:root{--ui:'Rajdhani',system-ui,sans-serif;--disp:'Teko','Rajdhani',system-ui,sans-serif;--gold:#ffc531;--money:#6bea8a;--panel:rgba(9,13,19,.74);--line:rgba(255,255,255,.12)}
html,body{font-family:var(--ui);font-weight:600}
#hud{text-shadow:0 1px 2px rgba(0,0,0,.9),0 0 8px rgba(0,0,0,.35)}
#hud #title{display:none}
/* ---- left status stack ---- */
#zone{top:16px;left:20px;font:600 15px/1.2 var(--ui);letter-spacing:.4px;opacity:1;max-width:38vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#cash{top:36px;left:20px;font:600 38px/1 var(--disp);color:var(--money);letter-spacing:.5px}
#clock{top:72px!important;left:20px!important;font:600 22px/1 var(--disp)!important;letter-spacing:.5px}
#bars{left:20px;bottom:80px;width:220px}
body.titling #touch,body.titling #hud{visibility:hidden!important}
.bar{font:700 12px/1 var(--ui);letter-spacing:1.4px;margin-top:9px}
.bar i{height:6px;border-radius:3px;background:rgba(255,255,255,.16);margin-top:4px;box-shadow:inset 0 0 0 1px rgba(0,0,0,.25)}
.bar i b{border-radius:3px}
#help{font:600 13px/1.6 var(--ui);left:20px;bottom:16px;opacity:.8;max-width:56vw}
/* ---- right side ---- */
#mini{top:16px;right:20px;border:3px solid rgba(255,255,255,.9);box-shadow:0 0 0 3px rgba(0,0,0,.35),0 6px 18px rgba(0,0,0,.5)}
#speed{right:26px;bottom:14px;font:600 70px/.9 var(--disp);letter-spacing:1px}
#speed small{font:700 15px var(--ui);letter-spacing:1.5px;margin-left:4px}
#odo{right:28px;bottom:84px;font:600 13px/1.3 var(--ui);letter-spacing:.5px;opacity:.85}
/* ---- objective card ---- */
#obj{top:16px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:8px 18px 9px;min-width:300px;box-shadow:0 6px 18px rgba(0,0,0,.35)}
#obj .t{font:600 17px/1 var(--disp);letter-spacing:2.5px;color:var(--gold)}
#obj .o{font:700 19px/1.2 var(--ui);margin-top:2px}
#obj .r{font:600 15px/1 var(--ui);margin-top:6px}
#timer{font-family:var(--disp);font-size:20px}
/* ---- prompts, toasts, dialogue, banners ---- */
#prompt{background:var(--panel);border:1px solid var(--line);border-radius:999px;padding:7px 20px 7px 9px;font:700 17px/1.2 var(--ui);box-shadow:0 4px 14px rgba(0,0,0,.35)}
#prompt kbd,#dlg kbd,#journal kbd,#title2 kbd{display:inline-block;min-width:26px;text-align:center;background:var(--gold);color:#111;border-radius:6px;padding:1px 7px 0;font:600 18px/1.25 var(--disp);box-shadow:0 2px 0 #a07a10;margin-right:6px;text-shadow:none}
#toast{background:var(--panel);border:1px solid var(--line);border-radius:10px;font:700 17px/1.3 var(--ui);padding:8px 18px;max-width:60vw;text-align:center}
#dlg{background:rgba(9,13,19,.86);border:1px solid var(--line);border-left-width:5px;border-radius:12px;font:600 19px/1.45 var(--ui);padding:14px 22px;box-shadow:0 8px 24px rgba(0,0,0,.45)}
#dlg .who{font:600 24px/1 var(--disp);letter-spacing:1px;margin-bottom:4px}
#dlg .hint{font:700 12px var(--ui);letter-spacing:1px;opacity:.55;text-transform:uppercase}
#banner .big{font:700 76px/.9 var(--disp);letter-spacing:2px;text-shadow:0 3px 0 rgba(0,0,0,.55),0 0 24px rgba(0,0,0,.6)}
#banner .small{font:700 20px/1.35 var(--ui);margin-top:8px}
#count{font:700 150px/1 var(--disp);color:var(--gold);text-shadow:0 4px 0 rgba(0,0,0,.5)}
/* ---- jobs journal ---- */
#journal .card{background:#0d161e;border:1px solid var(--line);border-radius:14px;font:600 16px/1.35 var(--ui)}
#journal h2{font:600 36px/1 var(--disp);letter-spacing:1px;color:var(--gold)}
#journal .stats{font:700 14px var(--ui);letter-spacing:.4px}
#journal .m b{font-weight:700}
/* ---- loading screen ---- */
#load{background:radial-gradient(ellipse at 50% 30%,#14333f 0%,#0a1a22 55%,#060d12 100%);font-family:var(--ui)}
#load .lsub{font:700 13px var(--ui);letter-spacing:6px;opacity:.75;margin-bottom:2px}
#load b{font:700 clamp(46px,8vw,92px)/.9 var(--disp);letter-spacing:2px;color:var(--gold);margin:0 0 18px;text-shadow:0 3px 0 rgba(0,0,0,.5)}
#load .lbar{width:min(440px,70vw);height:8px;border-radius:4px;background:rgba(255,255,255,.12);overflow:hidden}
#load .lbar i{display:block;height:100%;width:2%;background:var(--gold);border-radius:4px;transition:width .35s ease}
#loadmsg{font:600 16px/1.3 var(--ui);margin-top:12px;opacity:.9;text-align:center;max-width:80vw}
#load .ltip{font:600 14px/1.4 var(--ui);margin-top:26px;opacity:.6;max-width:min(520px,80vw);text-align:center}
/* ---- title screen ---- */
#title2{background:linear-gradient(to top,rgba(4,8,12,.88) 0%,rgba(4,8,12,.55) 38%,rgba(0,0,0,0) 65%)}
#title2 .tbox{margin-bottom:5vh;text-shadow:0 2px 10px rgba(0,0,0,.8)}
#title2 .tsub{font:700 14px var(--ui);letter-spacing:7px;opacity:.85}
#title2 .tname{font:700 clamp(58px,10vw,124px)/.88 var(--disp);letter-spacing:3px;color:var(--gold);text-shadow:0 4px 0 rgba(0,0,0,.55),0 0 30px rgba(0,0,0,.5)}
#title2 .ttag{font:600 20px var(--ui);letter-spacing:.5px;margin:6px 0 18px}
#title2 .tkeys{font:600 15px var(--ui);gap:10px 20px}
#title2 .tstart{display:inline-block;margin-top:22px;font:600 30px/1 var(--disp);letter-spacing:3px;color:#111;background:var(--gold);padding:10px 34px 6px;border-radius:8px;box-shadow:0 4px 0 #a07a10,0 10px 26px rgba(0,0,0,.45);text-shadow:none;animation:tp2 1.8s ease-in-out infinite}
#title2 .tstart kbd{display:none}
@keyframes tp2{50%{transform:scale(1.05)}}
#title2 .tcred{font:600 11px var(--ui);letter-spacing:.3px;opacity:.5}
/* ---- touch buttons: dark glass, thin outlines (no toy colours) ---- */
.tb{background:rgba(12,16,22,.42)!important;border:1.5px solid rgba(255,255,255,.42)!important;box-shadow:0 4px 14px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.14)!important;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.8)}
.tb.on{background:rgba(255,197,49,.26)!important;border-color:var(--gold)!important;filter:none!important;transform:scale(.94)}
#gas{border:2px solid rgba(255,197,49,.9)!important;color:var(--gold)}
#brk{border-color:rgba(255,110,96,.75)!important}
#sl,#sr{background:rgba(12,16,22,.32)!important;color:rgba(255,255,255,.92)}
#joy{background:rgba(12,16,22,.28);border:1.5px solid rgba(255,255,255,.4)} #knob{background:rgba(255,255,255,.78)}
#row button,#menu button{background:rgba(12,16,22,.5)!important;border:1px solid rgba(255,255,255,.3)!important}
#menu{background:rgba(9,13,19,.88)!important;border:1px solid var(--line)}
/* ---- touch buttons in the game font ---- */
.tb{font-family:var(--disp)!important;font-weight:600!important;letter-spacing:1px}
.tb small{font-family:var(--ui);letter-spacing:.8px}
#row button,#menu button{font:700 12px var(--ui)!important;letter-spacing:1px;border-radius:8px}
#rotate{font-family:var(--ui)} #rotate b{font:700 34px var(--disp);letter-spacing:1px;color:var(--gold)}

/* ================= phone ================= */
body.touch #zone{top:calc(6px + env(safe-area-inset-top));left:calc(12px + env(safe-area-inset-left));font-size:12px;max-width:30vw}
body.touch #cash{top:calc(21px + env(safe-area-inset-top));left:calc(12px + env(safe-area-inset-left));font-size:27px}
body.touch #clock{top:calc(46px + env(safe-area-inset-top))!important;left:calc(12px + env(safe-area-inset-left))!important;font-size:17px!important}
body.touch #bars{top:calc(64px + env(safe-area-inset-top));transform:scale(.72);transform-origin:left top}
body.touch #obj{top:calc(6px + env(safe-area-inset-top));min-width:0;max-width:40vw;padding:5px 12px 6px}
body.touch #obj .t{font-size:14px;letter-spacing:2px}
body.touch #obj .o{font-size:14px}
body.touch #obj .r{font-size:12px;margin-top:3px}
body.touch #speed{font-size:34px;bottom:calc(2px + env(safe-area-inset-bottom))}
body.touch #speed small{font-size:11px}
body.touch #prompt{font-size:14px;padding:5px 14px 5px 7px;top:54%}
body.touch #prompt kbd,body.touch #dlg kbd{font-size:15px;min-width:22px}
body.touch #toast{font-size:13px;max-width:38vw}
body.touch #dlg{font-size:15px;padding:9px 14px}
body.touch #dlg .who{font-size:19px}
body.touch #banner .big{font-size:44px}
body.touch #banner .small{font-size:14px}
body.touch #count{font-size:90px}
body.touch #journal .card{padding:14px 18px;max-height:86vh;overflow:auto;font-size:14px}
body.touch #journal h2{font-size:28px}
body.touch #load b{font-size:clamp(40px,15vh,72px);margin-bottom:12px}
body.touch #load .ltip{margin-top:14px}
body.touch #title2 .tbox{margin-bottom:4vh}
body.touch #title2 .tsub{font-size:11px;letter-spacing:5px}
body.touch #title2 .tname{font-size:clamp(40px,16vh,86px)}
body.touch #title2 .ttag{font-size:15px;margin:2px 0 10px}
body.touch #title2 .tkeys{font-size:13px;gap:6px 16px}
body.touch #title2 .tstart{font-size:26px;margin-top:12px;padding:9px 30px 5px}
body.touch #title2 .tcred{margin-top:10px;font-size:9px}
@media (max-height:340px){body.touch #title2 .tkeys{display:none}}
/* phone right edge, all sized from the screen height so nothing overlaps on short screens:
   map top-right, MENU / CAMERA / HORN in a column just left of it, action buttons in the thumb arc below */
body.touch #mini{width:27vh;height:27vh;top:calc(2vh + env(safe-area-inset-top));right:calc(10px + env(safe-area-inset-right));border-width:2px}
body.touch #row{flex-direction:column;align-items:stretch;gap:1.2vh;top:calc(2vh + env(safe-area-inset-top));right:calc(27vh + 18px + env(safe-area-inset-right))}
body.touch #row button{height:8vh;min-height:22px;padding:0 9px;font-size:clamp(9px,3.1vh,12px)!important;line-height:1}
body.touch #menu{top:calc(2vh + 27vh + 8px + env(safe-area-inset-top));right:calc(10px + env(safe-area-inset-right))}
body.touch #door{bottom:calc(42vh + env(safe-area-inset-bottom))}
</style>
<script>
// ui v2.5.0: loading progress, tips, and the right start words for phone or keyboard
(() => {
  const touch = matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window && navigator.maxTouchPoints > 0);
  const TIPS = ['Tip: fares pay more when you drive smoothly. Passengers hate hard braking.', 'Tip: Vicky waits beside your auto near the Clock Tower. Start your first job with her.', 'Tip: low on fuel? Call the fuel boy from the menu.', 'Tip: open the Journal to see every job and what it pays.', 'Tip: the monsoon makes roads slippery. Take the corners slowly.', 'Tip: honk at the Clock Tower roundabout, everyone does.'];
  const tip = document.getElementById('ltip'); if (tip) tip.textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
  // progress: download 0-55%, models 55-75%, characters 75-82%, building the town 82-100%
  const bar = document.getElementById('lbarv'), msg = document.getElementById('loadmsg');
  const pct = (t) => { let m;
    if ((m = t.match(/(\d+) \/ (\d+) MB/))) return 2 + 53 * (+m[1] / Math.max(1, +m[2]));
    if (/Starting the engine/.test(t)) return 56;
    if ((m = t.match(/autos and buses .*\((\d+) \/ (\d+)\)/))) return 56 + 19 * (+m[1] / +m[2]);
    if ((m = t.match(/driver and townsfolk .*\((\d+) \/ (\d+)\)/))) return 75 + 7 * (+m[1] / +m[2]);
    if ((m = t.match(/Building Port Blair… (\d+) \/ (\d+)/))) return 82 + 18 * (+m[1] / +m[2]);
    return null; };
  if (bar && msg) new MutationObserver(() => { const t = msg.textContent, p = pct(t); if (p != null) bar.style.width = Math.max(parseFloat(bar.style.width) || 0, Math.min(100, p)) + '%';
    const m = t.match(/Building Port Blair… (\d+) \/ (\d+)/); if (m) msg.textContent !== 'Building the town…' && (msg.dataset.raw = t, msg.textContent = 'Building the town… ' + Math.round(100 * m[1] / m[2]) + '%'); }).observe(msg, { childList: true, characterData: true, subtree: true });
  // title screen: the right words for the device
  const fixTitle = () => { const t = document.getElementById('title2'); if (!t) return false;
    const st = t.querySelector('.tstart'); if (st) st.textContent = touch ? 'TAP TO START' : 'PRESS ENTER';
    const k = t.querySelector('.tkeys');
    if (k && touch) k.innerHTML = '<span><kbd>&#9664; &#9654;</kbd> left thumb steers</span><span><kbd>GAS</kbd> right thumb drives</span><span><kbd>E</kbd> talk / act</span><span><kbd>F</kbd> get in / out</span><span><kbd>MENU</kbd> jobs &amp; more</span>';
    return true; };
  // real visible height, updated when the address bar shows or hides
  const setVh = () => document.documentElement.style.setProperty('--vh', ((window.visualViewport ? visualViewport.height : innerHeight) / 100) + 'px');
  setVh(); addEventListener('resize', setVh); addEventListener('orientationchange', () => setTimeout(setVh, 300)); if (window.visualViewport) visualViewport.addEventListener('resize', setVh);
  // safety check on the real screen: the map must never sit under F; shrink the map if it would
  const guard = () => { if (!touch) return; const m = document.getElementById('mini'), d = document.getElementById('door'), g = document.getElementById('gas'); if (!m || !d || d.offsetParent === null) return;
    m.style.width = m.style.height = ''; d.style.bottom = ''; let mr = m.getBoundingClientRect(), dr = d.getBoundingClientRect();
    const hits = () => mr.bottom + 6 > dr.top && mr.left < dr.right && dr.left < mr.right;
    if (!hits()) return;
    // 1) move F down until it clears the map (but not into GAS)
    const gr = g.getBoundingClientRect(), H = innerHeight, want = H - (mr.bottom + 8) - dr.height, floor = H - gr.top - dr.height * 0.25;
    d.style.bottom = Math.max(floor, want) + 'px'; dr = d.getBoundingClientRect();
    // 2) still touching on a very short screen: shrink the map to fit above F
    if (hits()) { const sz = Math.max(48, dr.top - 8 - mr.top); m.style.width = m.style.height = sz + 'px'; } };
  addEventListener('resize', () => setTimeout(guard, 350)); setInterval(guard, 1500);
  let fixed = false; new MutationObserver(() => { const has = !!document.getElementById('title2'); document.body.classList.toggle('titling', has); if (has && !fixed) fixed = fixTitle(); }).observe(document.body, { childList: true });
})();
</script>
"""
rep('</body>', UI + '</body>')
# size phone controls from the real visible height (--vh, set by script), not CSS vh, which on phones
# counts the browser's address bar as screen and pushes bottom-anchored buttons up into the map
import re
def vhfix(css): return re.sub(r'(?<![\w.-])(\d+(?:\.\d+)?)vh\b', r'calc(\1*var(--vh,1vh))', css)
a = html.index('/* v2.4.0 touch */'); b = html.index('</style>', a); html = html[:a] + vhfix(html[a:b]) + html[b:]
a = html.index('<style id="ui250">'); b = html.index('</style>', a); html = html[:a] + vhfix(html[a:b]) + html[b:]
open(out, 'w').write(html)
print('DONE ui v2.5.0 ->', out)
