/* 놀이터 게임 SDK — 게임이 플랫폼과 대화하는 유일한 통로
 *
 *   PG.ready()          로딩 끝
 *   PG.gameStart()      플레이 시작 (플레이 시간 측정 시작)
 *   PG.score(n)         현재 점수 (화면 표시용)
 *   PG.gameOver(score)  한 판 끝
 *   PG.save(data)       이어하기 저장 → 플랫폼이 대신 저장
 *   PG.load()           Promise로 저장 데이터 받기
 *   PG.onPause(fn) / PG.onResume(fn)   플랫폼이 잠깐 멈추라고 할 때 (예: 하트가 없어서 막을 때)
 *   PG.revive({ text })  죽었을 때 부르기. 영상 광고나 코인으로 이어하면 true (한 판에 1번, PG.gameOver 전에)
 *   PG.item({ name, desc, onGet })  게임 아이템 버튼. 영상 광고나 코인 30개로 받음 → .show() / .hide()
 *   PG.status(text)      화면 위 작은 알림 ("방패 준비됨"), 빈 글자면 숨김
 *   PG.sfx(name, { rate, vol })  효과음 (assets/sfx/<name>.mp3: tap place clear pop coin hit over stage flap jump meow power start swipe merge boom bell reward)
 *   PG.music()           이 게임 배경 음악(assets/bgm/<slug>.mp3) 반복 재생. 광고·멈춤·다른 탭일 땐 자동으로 멈춤
 *   PG.setMuted(bool)    게임의 소리 버튼과 연결 (효과음·음악·목소리 모두)
 *   플랫폼이 { type: 'showAd', data: { kind, placement } } 를 보내면 광고를 띄운다 (예: 하트 관문의 "광고 보고 하트")
 *   결과 광고는 PG.gameOver 를 부르면 SDK 가 알아서 띄운다.
 *
 * 광고는 지금 연습용(놀이터 게임 소개 화면)이다. 진짜 광고로 바꿀 땐 showAd 만 고치면 된다.
 * 광고를 끝까지 보면 플랫폼(host.js / 앱 play.dart)이 포인트·코인을 준다.
 *
 * 실행 환경 3가지를 자동으로 고른다.
 *   1) 놀이터 플레이 화면 iframe 안   → window.parent 로 postMessage
 *   2) 놀이터 모바일 앱(Flutter WebView) → NolBridge 채널로 전달, 앱이 PG._receive 로 답함
 *   3) 게임 파일을 직접 연 경우         → 이 기기 localStorage 에 저장 (개발 확인용)
 */
(function () {
  'use strict';
  var slug = (document.currentScript && document.currentScript.dataset.game) || location.pathname.split('/').filter(Boolean).slice(-2, -1)[0] || 'game';
  var inFrame = window.parent !== window;
  var seq = 0;
  var waiting = {};
  var pauseFns = [], resumeFns = [];
  var hostPaused = false, adOpen = false, reviveUsed = false;
  var root = new URL('../', document.currentScript ? document.currentScript.src : location.href).href;

  function bridge() { return window.NolBridge && typeof window.NolBridge.postMessage === 'function' ? window.NolBridge : null; }

  function send(type, data, id) {
    var msg = { pg: 1, type: type, data: data, id: id };
    if (inFrame) { window.parent.postMessage(msg, '*'); return true; }
    var b = bridge();
    if (b) { b.postMessage(JSON.stringify(msg)); return true; }
    return false;
  }

  function runAll(list) { list.forEach(function (f) { try { f(); } catch (e) {} }); }

  function receive(m) {
    if (typeof m === 'string') { try { m = JSON.parse(m); } catch (e) { return; } }
    if (!m || m.pg !== 1) return;
    if (m.type === 'pause') { hostPaused = true; if (!adOpen) runAll(pauseFns); musicSync(); return; }
    if (m.type === 'resume') { hostPaused = false; if (!adOpen) runAll(resumeFns); musicSync(); return; }   // 광고 중이면 광고가 끝날 때 재개
    if (m.type === 'showAd') { var d = m.data || {}; showAd(d.kind === 'interstitial' ? 'interstitial' : 'rewarded', String(d.placement || 'host')); return; }
    if (['loadResult', 'coinsResult', 'spendResult'].indexOf(m.type) < 0 || !waiting[m.id]) return;
    waiting[m.id](m.data == null ? null : m.data);
    delete waiting[m.id];
  }
  window.addEventListener('message', function (e) {
    if (inFrame && e.source !== window.parent) return;
    receive(e.data);
  });

  var LS = 'pg-local-save:' + slug;
  function localSave(d) { try { localStorage.setItem(LS, JSON.stringify(d)); } catch (e) {} }
  function localLoad() { try { return JSON.parse(localStorage.getItem(LS)); } catch (e) { return null; } }

  // 플랫폼에 묻고 답을 기다린다. 답이 없으면 fallback
  function ask(type, data, fallback) {
    return new Promise(function (resolve) {
      if (!inFrame && !bridge()) return resolve(fallback);
      var id = 'a' + (++seq), done = false;
      waiting[id] = function (d) { done = true; resolve(d == null ? fallback : d); };
      send(type, data, id);
      setTimeout(function () { if (!done) { delete waiting[id]; resolve(fallback); } }, 1500);
    });
  }

  // ---------- 광고 화면 (연습용) ----------
  var AD_POINTS = 9, AD_COINS = 10, ITEM_COST = 30, REVIVE_COST = 50;   // 표시용. 실제 지급은 플랫폼 store 가 한다
  var HOUSE = [
    ['block-pop', '블록 팡팡', '꽉 찬 줄을 한 번에 팡!'], ['2048', '2048 머지', '숫자를 합쳐 2048까지'],
    ['pop-star', '팝팝 스타', '같은 색 별을 톡톡 터뜨려요'], ['flap-bird', '파닥 버드', '파이프 사이로 파닥파닥'],
    ['endless-jump', '무한 점프', '지그재그 계단을 끝없이'], ['cat-pang', '캣팡', '고양이 셋을 맞춰 콤보!'],
    ['dragon-flight', '드래곤 비행', '드래곤 타고 멀리멀리'], ['kakaka', '다함께 카카카', '3칸 도로를 신나게 질주'],
  ].filter(function (a) { return a[0] !== slug; });
  var cssDone = false;
  function css() {
    if (cssDone) return; cssDone = true;
    var s = document.createElement('style');
    s.textContent = '.pgx{position:fixed;inset:0;z-index:99999;background:rgba(26,16,51,.94);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:64px 18px 18px;box-sizing:border-box;font-family:Jua,"Noto Sans KR",sans-serif;text-align:center;touch-action:none}'
      + '.pgx *{box-sizing:border-box}.pgx [hidden]{display:none!important}.pgx-tag{position:absolute;top:18px;right:14px;background:#FFD23F;color:#1A1033;border-radius:99px;padding:4px 10px;font-size:13px}'
      + '.pgx-pic{width:min(66vw,38vh,300px);aspect-ratio:1;border-radius:24px;border:3px solid #fff;object-fit:cover;background:#6C4DFF}.pgx-play .pgx-pic{animation:pgxz 15s linear both}@keyframes pgxz{to{transform:scale(1.08)}}'
      + '.pgx h3{margin:0;font-size:28px;font-weight:400}.pgx p{margin:0;font-size:15px;line-height:1.45;font-family:"Noto Sans KR",sans-serif}.pgx small{font-size:13px;opacity:.8;font-family:"Noto Sans KR",sans-serif}'
      + '.pgx-bar{width:min(80vw,320px);height:8px;border-radius:9px;background:rgba(255,255,255,.25);overflow:hidden}.pgx-bar i{display:block;height:100%;width:0;background:#FFD23F}'
      + '.pgx-btn{min-height:50px;width:min(84vw,340px);border:3px solid #1A1033;border-radius:16px;background:#FFD23F;color:#1A1033;font:18px Jua,sans-serif;box-shadow:0 4px 0 #000;cursor:pointer;padding:6px 12px}.pgx-btn:disabled{background:#8d86a8;color:#2c2546;box-shadow:none;cursor:default}.pgx-btn.mint{background:#2EE6A6}.pgx-btn.mint:disabled{background:#8d86a8}'
      + '.pgx-link{background:none;border:0;color:#fff;opacity:.8;font:14px "Noto Sans KR",sans-serif;text-decoration:underline;min-height:44px;cursor:pointer}'
      + '.pgx-item{position:fixed;left:50%;bottom:max(8px,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:9000;min-height:44px;padding:0 14px;border:3px solid #1A1033;border-radius:99px;background:#2EE6A6;color:#1A1033;font:15px Jua,sans-serif;box-shadow:0 3px 0 #000;cursor:pointer;white-space:nowrap}.pgx-item[hidden],.pgx-status[hidden]{display:none}'
      + '.pgx-status{position:fixed;left:50%;top:max(66px,env(safe-area-inset-top));transform:translateX(-50%);z-index:9000;padding:4px 12px;border:2px solid #1A1033;border-radius:99px;background:#FFD23F;color:#1A1033;font:14px Jua,sans-serif;pointer-events:none;white-space:nowrap}';
    document.head.appendChild(s);
  }
  // 광고·선택 화면과 버튼을 누른 것이 게임으로 새지 않게 막는다
  function shield(el) {
    ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click'].forEach(function (t) { el.addEventListener(t, function (e) { e.stopPropagation(); }); });
    return el;
  }
  function layer(cls, html) {
    css();
    var el = document.createElement('div');
    el.className = 'pgx ' + cls; el.innerHTML = html;
    document.body.appendChild(el);
    return el;
  }
  window.addEventListener('keydown', function (e) { if (document.querySelector('.pgx')) e.stopImmediatePropagation(); }, true);

  /** 광고 1회. 끝까지 봤으면 true. 진짜 광고를 붙일 곳은 여기 하나다. */
  function showAd(kind, placement) {
    return new Promise(function (resolve) {
      if (window.__PG_NO_ADS) return resolve(kind === 'rewarded');
      if (adOpen) return resolve(false);
      adOpen = true; runAll(pauseFns); musicSync();
      var video = kind === 'rewarded', total = video ? 15 : 5, left = total, done = false;
      var a = HOUSE[Math.floor(Math.random() * HOUSE.length)];
      var el = layer(video ? 'pgx-play' : '', '<span class="pgx-tag">광고 · 연습용</span>'
        + '<img class="pgx-pic" alt="" src="' + root + 'assets/img/' + a[0] + '.webp">'
        + '<h3>' + a[1] + '</h3><p>' + a[2] + '</p><div class="pgx-bar"><i></i></div>'
        + '<small>끝까지 보면 +' + AD_POINTS + 'P · 코인 +' + AD_COINS + ' (광고 수익의 60%는 내 몫)</small>'
        + '<button class="pgx-btn" disabled></button>' + (video ? '<button class="pgx-link" hidden>건너뛰기 (보상 없음)</button>' : ''));
      shield(el);
      var btn = el.querySelector('.pgx-btn'), bar = el.querySelector('.pgx-bar i'), skip = el.querySelector('.pgx-link');
      send('ad', { state: 'open', kind: kind, placement: placement });
      function finish() {
        clearInterval(t); el.remove(); adOpen = false; musicSync();
        send('ad', { state: 'close', kind: kind, placement: placement, done: done });
        if (!hostPaused) runAll(resumeFns);
        resolve(done);
      }
      function paint() {
        bar.style.width = ((total - left) / total * 100) + '%';
        btn.textContent = done ? (video ? '보상 받기' : '닫기') : Math.ceil(left) + '초 남았어요';
        btn.disabled = !done;
        if (skip) skip.hidden = done || total - left < 5;
      }
      var last = Date.now();
      var t = setInterval(function () {
        var now = Date.now();
        if (!document.hidden) left = Math.max(0, left - (now - last) / 1000);   // 화면이 안 보이면 멈춤
        last = now;
        if (left <= 0) done = true;
        paint();
      }, 200);
      btn.addEventListener('click', function () { if (done) finish(); });
      if (skip) skip.addEventListener('click', finish);
      paint();
    });
  }

  /** 버튼 고르는 창. 고른 key, 시간이 다 되거나 취소면 null */
  function choose(o) {
    return new Promise(function (resolve) {
      var el = layer('', '<h3>' + o.title + '</h3><p>' + o.text + '</p>' + o.buttons.map(function (b) {
        return '<button class="pgx-btn ' + (b.cls || '') + '" data-k="' + b.key + '"' + (b.off ? ' disabled' : '') + '>' + b.label + '</button>';
      }).join('') + '<button class="pgx-link" data-k="">' + o.cancel + (o.secs ? ' (<b>' + o.secs + '</b>)' : '') + '</button>');
      var left = o.secs, t = 0;
      function close(k) { clearInterval(t); el.remove(); resolve(k || null); }
      // 버튼 처리 뒤에 이벤트를 막아야 하므로 처리부터 붙이고 shield
      el.addEventListener('click', function (e) { var b = e.target.closest('[data-k]'); if (b && !b.disabled) close(b.dataset.k); });
      shield(el);
      if (o.secs) t = setInterval(function () {
        if (document.hidden) return;
        left--; if (left <= 0) return close(null);
        el.querySelector('.pgx-link b').textContent = left;
      }, 1000);
    });
  }
  function adOrCoins(o) {
    return ask('coins', null, 0).then(function (c) {
      return choose({ title: o.title, text: o.text, secs: o.secs, cancel: o.cancel, buttons: [
        { key: 'ad', label: '영상 광고 보고 받기 (15초)' },
        { key: 'coin', cls: 'mint', label: '코인 ' + o.cost + '개 쓰기 (내 코인 ' + c + ')', off: c < o.cost },
      ] });
    }).then(function (k) {
      if (k === 'ad') return showAd('rewarded', o.placement);
      if (k === 'coin') sfx('reward', { vol: .6 });
      if (k === 'coin') return ask('spend', o.cost, false);
      return false;
    });
  }

  // ---------- 소리: 일레븐랩스로 만든 효과음(assets/sfx)·배경 음악(assets/bgm/<게임>.mp3)·목소리(assets/voice) ----------
  // <audio> 로 튼다: 샌드박스 iframe 에서도 다른 출처 허락(CORS) 없이 재생된다.
  // 브라우저 규칙상 첫 터치·키 입력 뒤에야 소리가 나므로, 그 전에 부른 배경 음악은 첫 입력 때 시작한다.
  var muted = false, unlocked = false, wantMusic = false, bgm = null, ducked = 0, pool = {};
  function aurl(dir, name) { return root + 'assets/' + dir + '/' + name + '.mp3'; }
  function noSound() { return muted || window.__PG_NO_SOUND; }
  function newAudio(src) { var a = new Audio(src); a.preload = 'auto'; return a; }
  function sfx(name, o) {
    if (noSound()) return;
    o = o || {};
    var list = pool[name] || (pool[name] = [newAudio(aurl('sfx', name))]);
    var a = null;
    for (var i = 0; i < list.length; i++) if (list[i].paused || list[i].ended) { a = list[i]; break; }
    if (!a) { if (list.length >= 5) a = list[0]; else { a = newAudio(aurl('sfx', name)); list.push(a); } }   // 겹쳐 나는 소리는 5개까지
    try { a.currentTime = 0; } catch (e) {}
    a.volume = Math.max(0, Math.min(1, o.vol == null ? .8 : o.vol));
    a.preservesPitch = a.mozPreservesPitch = a.webkitPreservesPitch = false;   // 빠르게 틀면 음도 올라가게(콤보)
    a.playbackRate = o.rate || 1;
    var p = a.play(); if (p && p.catch) p.catch(function () {});
  }
  function musicSync() {
    var on = wantMusic && unlocked && !muted && !window.__PG_NO_SOUND && !adOpen && !hostPaused && !document.hidden;
    if (!on) { if (bgm) bgm.pause(); return; }
    if (!bgm) { bgm = newAudio(aurl('bgm', slug)); bgm.loop = true; }
    bgm.volume = ducked ? .12 : .38;
    if (bgm.paused) { var p = bgm.play(); if (p && p.catch) p.catch(function () {}); }
  }
  function voice(id) {
    if (noSound()) return;
    var a = newAudio(aurl('voice', id));
    ducked++; musicSync();   // 말하는 동안 배경 음악을 줄인다
    a.onended = a.onerror = function () { ducked = Math.max(0, ducked - 1); musicSync(); };
    var p = a.play(); if (p && p.catch) p.catch(function () { a.onended(); });
  }
  ['pointerdown', 'touchstart', 'keydown'].forEach(function (t) {
    window.addEventListener(t, function () { if (!unlocked) { unlocked = true; musicSync(); } }, true);
  });
  document.addEventListener('visibilitychange', musicSync);

  window.PG = {
    ready: function () { send('ready'); },
    gameStart: function () { send('gameStart'); },
    score: function (n) { send('score', Number(n) || 0); },
    gameOver: function (score) {
      send('gameOver', Number(score) || 0);
      reviveUsed = false;
      setTimeout(function () { showAd('interstitial', 'result'); }, 500);   // 결과 때 광고 1번
    },
    revive: function (o) {
      if (reviveUsed || window.__PG_NO_ADS) return Promise.resolve(false);
      reviveUsed = true;   // 한 판에 1번
      voice('g-revive');   // 민지: "한 번 더 해 볼래? 광고 보면 이어서 할 수 있어!"
      return adOrCoins({ title: '이어서 할까요?', text: (o && o.text) || '여기서 이어서 해요', secs: 8, cancel: '그만하기', cost: REVIVE_COST, placement: 'revive' });
    },
    item: function (o) {
      css();
      var b = document.createElement('button');
      b.className = 'pgx-item'; b.hidden = true; b.textContent = o.name + ' 받기';
      if (o.bottom) b.style.bottom = 'calc(' + o.bottom + 'px + env(safe-area-inset-bottom))';   // 게임 아래 메뉴 위로
      b.addEventListener('click', function () {
        adOrCoins({ title: o.name, text: o.desc, cancel: '다음에', cost: ITEM_COST, placement: 'item' }).then(function (ok) {
          if (ok) { b.hidden = true; o.onGet(); }
        });
      });
      shield(b);
      document.body.appendChild(b);
      return { show: function () { b.hidden = !!window.__PG_NO_ADS; }, hide: function () { b.hidden = true; } };
    },
    sfx: sfx,
    music: function () { wantMusic = true; musicSync(); },
    setMuted: function (v) { muted = !!v; musicSync(); },
    status: (function () {
      var el = null;
      return function (text) {
        css();
        if (!el) { el = document.createElement('div'); el.className = 'pgx-status'; document.body.appendChild(el); }
        el.textContent = text || ''; el.hidden = !text;
      };
    })(),
    save: function (data) { if (!send('save', data)) localSave(data); },
    load: function () {
      return new Promise(function (resolve) {
        var id = 'l' + (++seq);
        if (!inFrame && !bridge()) return resolve(localLoad());
        var done = false;
        waiting[id] = function (d) { done = true; resolve(d); };
        send('load', null, id);
        // 플랫폼이 답하지 않으면 1.5초 뒤 빈 데이터로 시작
        setTimeout(function () { if (!done) { delete waiting[id]; resolve(null); } }, 1500);
      });
    },
    onPause: function (fn) { pauseFns.push(fn); },
    onResume: function (fn) { resumeFns.push(fn); },
    vibrate: function (ms) { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} },
    _receive: receive,
  };
})();
