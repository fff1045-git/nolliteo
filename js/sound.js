// 사이트 소리: 로비 배경 음악(assets/bgm/home.mp3) + 메뉴 누를 때·화면 바뀔 때 효과음(assets/sfx/ui-*.mp3)
// 모두 일레븐랩스로 만든 파일. 게임 안 소리(효과음·게임 음악)는 각 게임과 SDK 가 따로 낸다.
// 브라우저 규칙상 소리는 첫 클릭·터치·키 입력 뒤에야 난다(자동 재생을 허락한 브라우저면 바로 시작).
// 게임 플레이 화면에서는 게임 음악이 나오므로 로비 음악을 멈춘다.
import * as store from './store.js';
import { asset } from './data.js';
import { icon } from './icons.js';

let bgm = null, unlocked = false, inGame = false;
const pool = {};

function music() {
  if (!bgm) { bgm = new Audio(asset('assets/bgm/home.mp3')); bgm.loop = true; bgm.preload = 'auto'; bgm.volume = .3; }
  return bgm;
}
function sync() {
  if (!store.soundOn() || inGame || document.hidden) { bgm?.pause(); return; }
  if (!unlocked) return;   // 첫 입력 전: 자동 재생을 시도하는 중일 수 있으니 멈추지 않고 둔다
  if (music().paused) music().play().catch(() => {});
}

/** 짧은 효과음. 같은 소리는 3개까지 겹쳐 난다 */
export function sfx(name, vol = .5) {
  if (!store.soundOn()) return;
  const list = pool[name] ||= [];
  let a = list.find(x => x.paused || x.ended);
  if (!a) { if (list.length >= 3) a = list[0]; else { a = new Audio(asset(`assets/sfx/${name}.mp3`)); list.push(a); } }
  try { a.currentTime = 0; } catch { /* 아직 못 불러온 소리 */ }
  a.volume = vol;
  a.play().catch(() => {});
}

/** 소리 켜기/끄기 버튼 (홈 머리글·사이드바). 누르면 app.js 가 toggleSound 를 부른다 */
export function soundBtn(cls = 'icon-btn') {
  const on = store.soundOn();
  return `<button class="${cls}" data-sound aria-pressed="${on}" aria-label="${on ? '소리 끄기' : '소리 켜기'}">${icon(on ? 'volume' : 'volumeOff', 22)}</button>`;
}

/** 화면이 바뀔 때 */
export function pageSound() { sfx('ui-page', .55); }

/** 게임 플레이 화면에 들어가고 나올 때 */
export function setInGame(v) { inGame = v; sync(); }

/** 소리 켜기/끄기 (설정에 저장). 바뀐 상태를 돌려준다 */
export function toggleSound() {
  store.setSound(!store.soundOn());
  sync();
  return store.soundOn();
}

export function initSound() {
  const unlock = () => { if (!unlocked) { unlocked = true; sync(); } };
  ['pointerdown', 'touchstart', 'keydown'].forEach(t => window.addEventListener(t, unlock, true));
  document.addEventListener('visibilitychange', sync);
  // 버튼·메뉴 누를 때 "톡". 다른 화면으로 가는 링크는 화면 전환 소리만 낸다
  document.addEventListener('click', e => {
    const el = e.target.closest('button, a[href], [role="button"]');
    if (!el || el.disabled || el.matches('[data-sound]')) return;
    const href = el.getAttribute('href') || '';
    if (href.startsWith('#/') && href !== location.hash && !(href === '#/' && location.hash === '')) return;
    sfx('ui-tap', .45);
  }, true);
  // 자동 재생을 허락한 브라우저라면 첫 화면부터 바로 음악
  if (store.soundOn() && !inGame) {
    music().play().then(() => { unlocked = true; sync(); }).catch(() => {});
  }
}
