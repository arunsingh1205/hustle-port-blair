# Port Blair Hustle v2.4.0 - play on phones (touch controls, light graphics, landscape)
# usage: python3 mobile_v240.py in.html out.html [small_assets_dir]
#   small_assets_dir (optional): <blob>__<name>.glb files with smaller textures -> phone build
import sys, os, re, json, base64, io
src, out = sys.argv[1], sys.argv[2]
small = sys.argv[3] if len(sys.argv) > 3 else None
html = open(src).read()
def rep(a, b):
    global html
    assert html.count(a) == 1, 'patch point not found (%d): %s' % (html.count(a), a[:80])
    html = html.replace(a, b)
if 'v2.4.0 touch' in html: raise SystemExit('already applied')

rep('<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">'
    '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">'
    '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="theme-color" content="#0b1a22">')

CSS = r"""
/* v2.4.0 touch */
#touch,#rotate{display:none}
body.touch{touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;overscroll-behavior:none}
body.touch #touch{display:block;position:fixed;inset:0;z-index:6;pointer-events:none}
body.touch #help,body.touch #title,body.touch #odo{display:none!important}
body.touch #zone{font-size:12px;top:calc(6px + env(safe-area-inset-top));left:calc(12px + env(safe-area-inset-left))}
body.touch #cash{font-size:16px;top:calc(22px + env(safe-area-inset-top));left:calc(12px + env(safe-area-inset-left))}
body.touch #clock{font-size:12px!important;top:calc(43px + env(safe-area-inset-top))!important;left:calc(12px + env(safe-area-inset-left))!important}
body.touch #bars{top:calc(62px + env(safe-area-inset-top));bottom:auto!important;left:calc(12px + env(safe-area-inset-left));transform:scale(.72);transform-origin:left top}
body.touch #mini{width:96px;height:96px;top:calc(6px + env(safe-area-inset-top));right:calc(10px + env(safe-area-inset-right));border-width:2px}
body.touch #obj{top:calc(6px + env(safe-area-inset-top));min-width:0;max-width:40vw;font-size:12px;padding:5px 10px}
body.touch #speed{font-size:26px;bottom:calc(4px + env(safe-area-inset-bottom));right:auto;left:50%;transform:translateX(-50%);text-align:center}
body.touch #speed small{font-size:11px}
body.touch #dlg{top:20%;bottom:auto;width:min(520px,58vw);font-size:14px;padding:10px 14px;pointer-events:auto}
body.touch #prompt{top:54%;font-size:13px;padding:6px 14px}
body.touch #toast{top:19%;font-size:13px}
body.touch #count{font-size:70px}
body.touch #banner{transform:translate(-50%,-50%) scale(.7)}
#jzone{display:none}
#joy{position:absolute;width:30vh;height:30vh;margin:-15vh 0 0 -15vh;border-radius:50%;background:rgba(0,0,0,.25);border:2px solid rgba(255,255,255,.55);display:none}
#joy.live{display:block}
#knob{position:absolute;left:50%;top:50%;width:12vh;height:12vh;margin:-6vh 0 0 -6vh;border-radius:50%;background:rgba(255,255,255,.85);box-shadow:0 2px 8px #0008}
.tb{position:absolute;display:flex;flex-direction:column;align-items:center;justify-content:center;border-radius:50%;font:800 clamp(12px,4.2vh,18px) system-ui,sans-serif;color:#fff;text-shadow:0 1px 2px #000;border:2px solid rgba(255,255,255,.6);box-shadow:0 2px 8px #0006;line-height:1.05;user-select:none;-webkit-user-select:none}
.tb small{font-size:clamp(8px,2.6vh,11px);font-weight:700;opacity:.9}
.tb.on{filter:brightness(1.6);transform:scale(.92);border-color:#fff}
#sl,#sr{bottom:calc(6vh + env(safe-area-inset-bottom));width:30vh;height:30vh;border-radius:22%;background:rgba(0,0,0,.35);font-size:clamp(20px,9vh,40px)}
#sl{left:calc(3vw + env(safe-area-inset-left))}
#sr{left:calc(3vw + 34vh + env(safe-area-inset-left))}
#gas{right:calc(3vw + env(safe-area-inset-right));bottom:calc(6vh + env(safe-area-inset-bottom));width:32vh;height:32vh;background:rgba(40,160,70,.75)}
#brk{right:calc(3vw + 35vh + env(safe-area-inset-right));bottom:calc(4vh + env(safe-area-inset-bottom));width:24vh;height:24vh;background:rgba(200,50,40,.75)}
#act{right:calc(3vw + 31vh + env(safe-area-inset-right));bottom:calc(33vh + env(safe-area-inset-bottom));width:19vh;height:19vh;background:rgba(30,90,200,.75);font-size:clamp(14px,6vh,24px)}
#door{right:calc(3vw + 5vh + env(safe-area-inset-right));bottom:calc(40vh + env(safe-area-inset-bottom));width:19vh;height:19vh;background:rgba(210,150,20,.8);font-size:clamp(14px,6vh,24px)}
body.foot #brk,body.foot #sl,body.foot #sr{display:none}
body.foot #gas{background:rgba(40,120,200,.75)}
#tdbg{position:absolute;left:50%;top:22%;transform:translateX(-50%);background:rgba(0,0,0,.7);color:#fff;font:12px/1.4 monospace;padding:6px 10px;border-radius:8px;display:none;white-space:pre}
body.tdbg #tdbg{display:block}
#row{position:absolute;right:calc(10px + env(safe-area-inset-right));top:calc(110px + env(safe-area-inset-top));display:flex;gap:5px;pointer-events:auto}
#row button,#menu button{font:700 11px system-ui,sans-serif;color:#fff;background:rgba(0,0,0,.5);border:1px solid rgba(255,255,255,.5);border-radius:8px;padding:6px 8px}
#row button:active,#menu button:active{background:rgba(255,255,255,.35)}
#menu{position:absolute;right:calc(10px + env(safe-area-inset-right));top:calc(144px + env(safe-area-inset-top));display:none;grid-template-columns:repeat(2,auto);gap:6px;pointer-events:auto;background:rgba(6,10,16,.85);padding:8px;border-radius:12px}
#menu.open{display:grid}
#menu button{padding:8px 10px}
body.journal #joy,body.journal .tb,body.journal #row button:not(#bJ){display:none}
body.journal #bJ{display:inline-block!important}
#bJ{display:none}
#rotate{position:fixed;inset:0;z-index:30;background:#0b1a22;color:#fff;align-items:center;justify-content:center;flex-direction:column;font-size:18px;text-align:center;padding:30px}
#rotate b{font-size:26px;margin-bottom:10px}
@media (orientation:portrait){body.touch #rotate{display:flex}}
"""
rep('#load b{font-size:34px;margin-bottom:10px}', '#load b{font-size:34px;margin-bottom:10px}' + CSS)

UI = r"""
<div id="rotate"><b>Turn your phone sideways</b>Port Blair Hustle plays in landscape.</div>
<div id="touch">
  <div id="joy"><div id="knob"></div></div>
  <div id="sl" class="tb">&#9664;</div>
  <div id="sr" class="tb">&#9654;</div>
  <div id="brk" class="tb">BRAKE</div>
  <div id="gas" class="tb">GAS</div>
  <div id="act" class="tb">E<small>ACTION</small></div>
  <div id="door" class="tb">F<small id="doorL">GET OUT</small></div>
  <div id="row"><button id="bMenu">MENU</button><button data-k="KeyC">CAMERA</button><button data-k="KeyH">HORN</button><button id="bJ" data-k="KeyJ">CLOSE</button></div>
  <div id="menu">
    <button data-k="KeyJ">JOURNAL</button><button data-k="KeyN">DAY / NIGHT</button>
    <button data-k="KeyR">RAIN</button><button data-k="KeyO">CLOUDY SKY</button>
    <button id="bGfx">GRAPHICS: FAST</button><button data-k="KeyM">SOUND ON/OFF</button>
    <button data-k="KeyP">CALL FUEL BOY</button><button data-k="KeyT">RESET AUTO</button>
    <button id="bDbg">TOUCH TEST</button><button data-k="Backspace">QUIT JOB</button>
    <button id="bClose">CLOSE MENU</button>
  </div>
  <div id="tdbg"></div>
</div>
<script>
(() => {
  const isTouch = matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window && navigator.maxTouchPoints > 0);
  window.__touch = { steer: 0 };
  if (!isTouch) return;
  document.body.classList.add('touch');
  const T = window.__touch, $ = (id) => document.getElementById(id);
  const KEYNAME = { KeyW: 'w', KeyA: 'a', KeyS: 's', KeyD: 'd', KeyE: 'e', KeyF: 'f', ShiftLeft: 'Shift', Enter: 'Enter', Backspace: 'Backspace' };
  const fire = (type, code, rep) => dispatchEvent(new KeyboardEvent(type, { code, key: KEYNAME[code] || code.replace('Key', '').toLowerCase(), bubbles: true, cancelable: true, repeat: !!rep }));
  const tap = (code) => { fire('keydown', code); setTimeout(() => fire('keyup', code), 70); };
  let fsTried = false;
  const goFull = () => { if (fsTried) return; fsTried = true; const d = document.documentElement; try { const f = d.requestFullscreen || d.webkitRequestFullscreen; if (f) { const r = f.call(d); if (r && r.catch) r.catch(() => {}); } } catch (e) {} try { screen.orientation.lock('landscape').catch(() => {}); } catch (e) {} };
  let foot = false;
  // ---------- held keys: what should be down right now ----------
  const held = new Set(); // keys we are holding for the game
  const setHeld = (want) => {
    for (const k of held) if (!want.has(k)) { held.delete(k); fire('keyup', k); }
    for (const k of want) if (!held.has(k)) { held.add(k); fire('keydown', k); }
  };
  // safety net: keep re-sending the held movement keys, so nothing gets silently dropped
  setInterval(() => { for (const k of held) if (k !== 'KeyE') fire('keydown', k, true); }, 250);
  const releaseAll = () => { setHeld(new Set()); T.steer = 0; joyOff(); for (const el of document.querySelectorAll('.tb.on')) el.classList.remove('on'); };
  addEventListener('blur', releaseAll); document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
  const setMode = () => {
    const f = !!window.__onFoot; const pb = window.__pb, j = !!(pb && pb.HS && pb.HS.journal);
    document.body.classList.toggle('journal', j);
    if (f !== foot) { foot = f; document.body.classList.toggle('foot', f); releaseAll(); $('gas').firstChild.textContent = f ? 'RUN' : 'GAS'; $('doorL').textContent = f ? 'GET IN' : 'GET OUT'; }
  };
  setInterval(setMode, 150);
  // ---------- one handler for the whole screen ----------
  // Each finger belongs to the side it first touched. On every touch event the phone gives the full list of fingers
  // still on the screen (e.touches); the controls are worked out again from that list, so left and right never fight.
  const starts = {}; // finger id -> { side, x0, y0, fFired }
  const BTN = ['gas', 'brk', 'act', 'door'];
  let rects = {}; const measure = () => { rects = {}; for (const id of ['sl', 'sr', ...BTN]) { const r = $(id).getBoundingClientRect(); rects[id] = { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 }; } };
  addEventListener('resize', () => setTimeout(measure, 300)); setTimeout(measure, 500);
  const blocked = (el) => { const t2 = $('title2'); if (t2 && t2.offsetParent !== null && getComputedStyle(t2).display !== 'none' && getComputedStyle(t2).visibility !== 'hidden') return true;
    return !!(el && el.closest && (el.closest('#row') || el.closest('#menu') || el.closest('#dlg') || el.closest('#journal') || el.closest('#rotate'))); };
  const nearestBtn = (x, y) => { let best = null, bd = 1e9; for (const id of BTN) { const b = rects[id]; if (!b || $(id).offsetParent === null) continue; const d = Math.hypot(x - b.x, y - b.y) / b.r; if (d < bd) { bd = d; best = id; } } return bd < 1.45 ? best : null; };
  const joy = $('joy'), knob = $('knob'); let joyId = null;
  const joyOff = () => { joyId = null; joy.classList.remove('live'); knob.style.transform = ''; };
  const update = (e) => {
    if (!rects.gas) measure();
    const want = new Set(); let steer = 0, leftSeen = false; const on = {};
    for (const t of e.touches) {
      const st = starts[t.identifier]; if (!st) continue;
      if (st.side === 'L') {
        if (leftSeen) continue; leftSeen = true; // the first left finger steers / walks
        if (!foot) { const mid = (rects.sl.x + rects.sr.x) / 2; if (t.clientX < mid) { steer = 1; on.sl = 1; } else { steer = -1; on.sr = 1; } }
        else { if (joyId !== t.identifier) { joyId = t.identifier; st.x0 = t.clientX; st.y0 = t.clientY; joy.style.left = st.x0 + 'px'; joy.style.top = st.y0 + 'px'; joy.classList.add('live'); }
          const R = innerHeight * 0.12; let dx = t.clientX - st.x0, dy = t.clientY - st.y0; const L = Math.hypot(dx, dy); if (L > R) { dx *= R / L; dy *= R / L; }
          knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)'; const vx = dx / R, vy = dy / R, th = 0.3;
          if (vy < -th) want.add('KeyW'); if (vy > th) want.add('KeyS'); if (vx < -th) want.add('KeyA'); if (vx > th) want.add('KeyD'); }
      } else {
        const id = nearestBtn(t.clientX, t.clientY); if (!id) continue; on[id] = 1;
        if (id === 'gas') want.add(foot ? 'ShiftLeft' : 'KeyW');
        else if (id === 'brk') want.add('KeyS');
        else if (id === 'act') want.add('KeyE');
        else if (id === 'door' && !st.fFired) { st.fFired = true; tap('KeyF'); }
      }
    }
    if (!leftSeen || !foot) joyOff();
    T.steer = steer; setHeld(want);
    for (const id of ['sl', 'sr', ...BTN]) $(id).classList.toggle('on', !!on[id]);
    if (document.body.classList.contains('tdbg')) $('tdbg').textContent = 'fingers: ' + e.touches.length + '\nsteer: ' + steer + '\nkeys: ' + [...held].join(' ');
  };
  const onStart = (e) => {
    if (blocked(e.target)) return;
    e.preventDefault(); goFull();
    for (const t of e.changedTouches) starts[t.identifier] = { side: t.clientX < innerWidth / 2 ? 'L' : 'R', x0: t.clientX, y0: t.clientY, fFired: false };
    update(e);
  };
  const onMove = (e) => { let mine = false; for (const t of e.changedTouches) if (starts[t.identifier]) mine = true; if (!mine) return; e.preventDefault(); update(e); };
  const onEnd = (e) => { for (const t of e.changedTouches) delete starts[t.identifier]; for (const k in starts) { let alive = false; for (const t of e.touches) if (String(t.identifier) === k) alive = true; if (!alive) delete starts[k]; } update(e); };
  document.addEventListener('touchstart', onStart, { passive: false });
  document.addEventListener('touchmove', onMove, { passive: false });
  document.addEventListener('touchend', onEnd, { passive: false });
  document.addEventListener('touchcancel', onEnd, { passive: false });
  // ---------- menu and small buttons ----------
  document.querySelectorAll('#touch button').forEach((b) => b.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); goFull();
    if (b.id === 'bMenu') { $('menu').classList.toggle('open'); return; }
    if (b.id === 'bClose') { $('menu').classList.remove('open'); return; }
    if (b.id === 'bDbg') { document.body.classList.toggle('tdbg'); $('menu').classList.remove('open'); return; }
    if (b.id === 'bGfx') { if (window.__toggleHQ) { const v = window.__toggleHQ(); b.textContent = v ? 'GRAPHICS: HIGH' : 'GRAPHICS: FAST'; } $('menu').classList.remove('open'); return; }
    if (b.dataset.k) { tap(b.dataset.k); if (b.closest('#menu')) $('menu').classList.remove('open'); } }, { passive: false }));
  const hookDlg = () => { const d = $('dlg'); if (!d) return setTimeout(hookDlg, 1000); d.addEventListener('click', () => tap('Enter')); }; hookDlg();
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault());
})();
</script>
<script>
// phone performance mode: draw small repeated things (plants, grass, posts…) only near the player, lighter shadows
(() => {
  if (!matchMedia('(pointer: coarse)').matches) return;
  const R = 300, R2 = R * R; let list = null, lx = 1e9, lz = 1e9, frame = 0;
  const ready = () => window.__pb && window.__pb.scene && document.getElementById('load') && document.getElementById('load').style.display === 'none';
  const init = () => {
    const S = window.__pb.scene, cand = [];
    S.traverse((o) => { if (o.isInstancedMesh && o.count >= 12) cand.push({ m: o, v: o.instanceMatrix.version }); });
    setTimeout(() => { // leave alone anything the game itself keeps moving (birds, waves, walkers)
      list = [];
      for (const c of cand) { const m = c.m; if (m.instanceMatrix.version !== c.v || (m.instanceColor && m.instanceColor.needsUpdate === true && false)) continue;
        m.castShadow = false; m.frustumCulled = false;
        list.push({ m, n: m.count, mat: m.instanceMatrix.array.slice(0, m.count * 16), col: m.instanceColor ? m.instanceColor.array.slice(0, m.count * 3) : null }); }
      console.log('phone mode: culling', list.length, 'instanced sets');
    }, 3000);
    const R0 = window.__pb.renderer; R0.shadowMap.autoUpdate = false;
    const loop = () => { frame++; if (frame % 3 === 0) R0.shadowMap.needsUpdate = true; requestAnimationFrame(loop); }; loop();
    setInterval(cull, 400);
    // repeated detailed models (traffic autos, buses, walkers): only draw the ones within 150 m
    setTimeout(() => { const use = new Map(), me = window.__pb.auto; S.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && o.geometry) use.set(o.geometry, (use.get(o.geometry) || 0) + 1); });
      heavy = []; S.traverse((o) => { if (!o.isMesh || o.isInstancedMesh || !o.geometry) return; const g = o.geometry, t = (g.index ? g.index.count : g.attributes.position.count) / 3;
        if (t < 2500 || (use.get(g) || 0) < 3) return; let p = o; while (p) { if (p === me) return; p = p.parent; } heavy.push(o); });
      console.log('phone mode: distance-limited models', heavy.length); }, 3000);
    setInterval(lod, 300);
  };
  let heavy = null; const wp = { x: 0, y: 0, z: 0 };
  const lod = () => { if (!heavy) return; const c = window.__pb.camera.position;
    for (const o of heavy) { const e = o.matrixWorld.elements, dx = e[12] - c.x, dz = e[14] - c.z; const near = dx * dx + dz * dz < 150 * 150; if (o.visible !== near) o.visible = near; } };
  const cull = () => {
    if (!list) return; const c = window.__pb.camera.position;
    if (Math.hypot(c.x - lx, c.z - lz) < 12) return; lx = c.x; lz = c.z;
    for (const e of list) { const m = e.m, A = m.instanceMatrix.array, C = m.instanceColor ? m.instanceColor.array : null, src = e.mat, sc = e.col;
      const px = c.x - m.position.x, pz = c.z - m.position.z; let k = 0;
      for (let i = 0; i < e.n; i++) { const o = i * 16, dx = src[o + 12] - px, dz = src[o + 14] - pz; if (dx * dx + dz * dz > R2) continue;
        if (k !== i) { A.set(src.subarray(o, o + 16), k * 16); if (C) C.set(sc.subarray(i * 3, i * 3 + 3), k * 3); } else if (A[o + 12] !== src[o + 12]) { A.set(src.subarray(o, o + 16), o); if (C) C.set(sc.subarray(i * 3, i * 3 + 3), i * 3); }
        k++; }
      m.count = k; m.instanceMatrix.needsUpdate = true; if (C) m.instanceColor.needsUpdate = true; }
  };
  const wait = () => { if (ready()) init(); else setTimeout(wait, 500); }; wait();
})();
</script>
"""
rep('<script id="data"', UI + '<script id="data"')

# the auto reads the analog joystick
rep("const steer = window.__onFoot ? 0 : (left ? 1 : 0) - (right ? 1 : 0);",
    "const steer = window.__onFoot ? 0 : (window.__touch && window.__touch.steer ? window.__touch.steer : (left ? 1 : 0) - (right ? 1 : 0)); /* v2.4.0 touch */")

# lighter graphics on phones (the menu's GRAPHICS button switches back to high)
rep("renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));",
    "const __mob = matchMedia('(pointer: coarse)').matches; renderer.setPixelRatio(Math.min(devicePixelRatio, __mob ? 1 : 1.5));")
rep("sun.shadow.mapSize.set(4096, 4096); const sc", "sun.shadow.mapSize.set(__mob ? 1024 : 4096, __mob ? 1024 : 4096); const sc")
rep("sun.shadow.mapSize.set(4096, 4096); sun.shadow.normalBias", "sun.shadow.mapSize.set(__mob ? 1024 : 4096, __mob ? 1024 : 4096); sun.shadow.normalBias")
rep("let composer = null, bloom = null, water = null, hq = true;",
    "let composer = null, bloom = null, water = null, hq = !__mob; window.__toggleHQ = () => { hq = !hq; return hq; };")
rep("const AR = { t: 0, n: 0, sum: 0, pr: Math.min(devicePixelRatio, 1.5), max: Math.min(devicePixelRatio, 2) };",
    "const AR = { t: 0, n: 0, sum: 0, pr: Math.min(devicePixelRatio, __mob ? 1 : 1.5), max: Math.min(devicePixelRatio, __mob ? 1.5 : 2) };")

if small:
    from PIL import Image
    def swap_blob(name, fn):
        global html
        m = re.search(r'(<script id="%s"[^>]*>)(.*?)(</script>)' % name, html, flags=re.S)
        d = json.loads(m.group(2)); fn(d)
        html = html[:m.start(2)] + json.dumps(d) + html[m.end(2):]
    n = [0]
    def glbs(blob):
        def f(d):
            for k in d:
                p = os.path.join(small, '%s__%s.glb' % (blob, k))
                if os.path.exists(p): d[k] = base64.b64encode(open(p, 'rb').read()).decode(); n[0] += 1
        return f
    for b in ['models', 'chars', 'carmodels', 'crowd', 'landmarks']: swap_blob(b, glbs(b))
    def imgs(d):
        for k, v in d.items():
            if 'hdr' in k: continue
            im = Image.open(io.BytesIO(base64.b64decode(v)))
            if k.startswith('sky_'): im = im.resize((2048, 1024), Image.LANCZOS)
            elif k.startswith('tree_'): im = im.resize((im.width // 2, im.height // 2), Image.LANCZOS)
            else: continue
            buf = io.BytesIO()
            if im.mode == 'RGBA': im.save(buf, 'PNG', optimize=True)
            else: im.save(buf, 'JPEG', quality=82)
            d[k] = base64.b64encode(buf.getvalue()).decode(); n[0] += 1
    swap_blob('realism', imgs)
    print('smaller assets:', n[0])
rep("if (avg > 0.026 && pr > 1) pr = Math.max(1, pr - 0.25);", "if (avg > 0.026 && pr > (__mob ? 0.7 : 1)) pr = Math.max(__mob ? 0.7 : 1, pr - 0.15);")
rep("for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {\n    if (!keep(i, j) && !keep(i + 1, j) && !keep(i, j + 1) && !keep(i + 1, j + 1)) continue;\n    if (H(i, j) < -15 && H(i + 1, j) < -15 && H(i, j + 1) < -15 && H(i + 1, j + 1) < -15) continue; // open sea\n    const a = vert(i, j), b = vert(i + 1, j), c = vert(i, j + 1), d = vert(i + 1, j + 1);",
    "const BS = __mob ? 2 : 1; /* phones: distant islands at half detail */ for (let j = 0; j + BS < ny; j += BS) for (let i = 0; i + BS < nx; i += BS) {\n    if (!keep(i, j) && !keep(i + BS, j) && !keep(i, j + BS) && !keep(i + BS, j + BS)) continue;\n    if (H(i, j) < -15 && H(i + BS, j) < -15 && H(i, j + BS) < -15 && H(i + BS, j + BS) < -15) continue; // open sea\n    const a = vert(i, j), b = vert(i + BS, j), c = vert(i, j + BS), d = vert(i + BS, j + BS);")
open(out, 'w').write(html)
print('DONE v2.4.0 touch ->', out, round(len(html) / 1e6, 1), 'MB')
