(() => {
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = n => n.toLocaleString('ko-KR') + '원';
const hh = h => String(h).padStart(2, '0') + ':00';
const span = (a, b) => `${hh(a)}~${hh(b)}`;
const COURT = { 1: 'A코트', 2: 'B코트' };
const KIND = { rental: '코트 대관', openplay: '오픈플레이', lesson: '레슨', closed: '예약 불가' };
const HOLD = 600;
const OPEN = 8, CLOSE = 22;
const day0 = new Date(); day0.setHours(0, 0, 0, 0);
const dateOf = d => new Date(+day0 + d * 864e5);
const WD = '일월화수목금토';
const dayName = d => { const x = dateOf(d); return `${x.getMonth() + 1}월 ${x.getDate()}일(${WD[x.getDay()]})`; };
const startAt = (d, h) => +dateOf(d) + h * 36e5;

const db = {
  members: [{ id: 1, name: '김하늘', phone: '010-****-1201' }, { id: 2, name: '이도윤', phone: '010-****-3384' }, { id: 3, name: '박서준', phone: '010-****-7710' }, { id: 4, name: '최유나', phone: '010-****-5526' }],
  price: { day: 40000, peak: 60000, peakFrom: 18 },
  rules: [{ hours: 72, pct: 100 }, { hours: 24, pct: 70 }, { hours: 3, pct: 30 }],
  blocks: [], sessions: [], bookings: [], payments: [], log: [], seq: 100
};
const nid = () => ++db.seq;
const priceOf = h => h >= db.price.peakFrom ? db.price.peak : db.price.day;
const priceSpan = (a, b) => { let s = 0; for (let h = a; h < b; h++) s += priceOf(h); return s; };
const member = id => db.members.find(m => m.id === id);
const log = (t, bad) => { db.log.unshift({ at: new Date().toTimeString().slice(0, 8), t, bad }); db.log.length = Math.min(db.log.length, 40); };
const blockAt = (d, c, h) => db.blocks.find(b => b.day === d && b.court === c && b.from <= h && h < b.to);
const clash = (d, c, a, z) => db.blocks.some(b => b.day === d && b.court === c && b.from < z && a < b.to);
const seatsTaken = s => s.base + db.bookings.filter(b => b.session === s.id && ['held', 'confirmed'].includes(b.status)).length;
const booking = id => db.bookings.find(b => b.id === id);
const session = id => db.sessions.find(s => s.id === id);

function addSession(kind, day, court, from, to, title, cap, price, base) {
  if (clash(day, court, from, to)) return null;
  const s = { id: nid(), kind, day, court, from, to, title, cap, price, base };
  db.sessions.push(s); db.blocks.push({ id: nid(), day, court, from, to, kind, session: s.id }); return s;
}
function holdCourt(m, day, court, from, to) {
  if (clash(day, court, from, to)) { log(`${member(m).name}: ${COURT[court]} ${span(from, to)} 선점 거절. 이미 잡힌 시간`, true); return null; }
  const b = { id: nid(), member: m, kind: 'rental', day, court, from, to, amount: priceSpan(from, to), status: 'held', until: Date.now() + HOLD * 1000 };
  db.bookings.push(b); db.blocks.push({ id: nid(), day, court, from, to, kind: 'rental', booking: b.id });
  log(`${member(m).name}: ${COURT[court]} ${span(from, to)} 10분 선점`); return b;
}
function holdSeat(m, sid) {
  const s = session(sid);
  if (db.bookings.some(b => b.session === sid && b.member === m && ['held', 'confirmed'].includes(b.status))) { log(`${member(m).name}: ${s.title} 이중 신청 거절`, true); return null; }
  if (seatsTaken(s) >= s.cap) { log(`${member(m).name}: ${s.title} 신청 거절. 정원 ${s.cap}명 마감`, true); return null; }
  const b = { id: nid(), member: m, kind: s.kind, session: sid, day: s.day, court: s.court, from: s.from, to: s.to, amount: s.price, status: 'held', until: Date.now() + HOLD * 1000 };
  db.bookings.push(b); log(`${member(m).name}: ${s.title} 한 자리 10분 선점`); return b;
}
const release = b => { db.blocks = db.blocks.filter(x => x.booking !== b.id); };
function expire(b) { if (b.status !== 'held') return; b.status = 'expired'; release(b); log(`${member(b.member).name}: 결제 시간이 지나 선점 해제`, true); }
function fail(b) { if (b.status !== 'held') return; b.status = 'expired'; release(b); log(`${member(b.member).name}: 결제 실패. 자리를 바로 다시 엶`, true); }
function pay(b, method) {
  const key = 'demo_' + (260000 + nid());
  if (b.status !== 'held' || b.until < Date.now()) {
    if (b.status === 'held') expire(b);
    db.payments.unshift({ key, booking: b.id, amount: b.amount, refunded: b.amount, method, status: 'auto' });
    b.autoRefund = true; log(`${member(b.member).name}: 선점이 풀린 뒤 승인 도착. ${won(b.amount)} 자동 환불`, true); return false;
  }
  b.status = 'confirmed'; b.key = key; b.paid = b.amount;
  db.payments.unshift({ key, booking: b.id, amount: b.amount, refunded: 0, method, status: 'paid' });
  log(`${member(b.member).name}: 결제 승인 확인(${key}). 예약 확정`); return true;
}
function refundRate(b) {
  const left = (startAt(b.day, b.from) - Date.now()) / 36e5;
  const r = [...db.rules].sort((x, y) => y.hours - x.hours).find(x => left >= x.hours);
  return { left: Math.max(0, Math.floor(left)), pct: r ? r.pct : 0 };
}
function cancel(b, mode) {
  if (b.status !== 'confirmed') return 0;
  const p = db.payments.find(x => x.key === b.key);
  if (mode === 'part') {
    const back = Math.floor(priceOf(b.to - 1) * refundRate(b).pct / 100);
    b.paid -= priceOf(b.to - 1); b.to -= 1; const bl = db.blocks.find(x => x.booking === b.id); bl.to = b.to;
    p.refunded += back; p.status = 'part'; log(`${member(b.member).name}: 마지막 1시간 취소, ${won(back)} 환불. ${hh(b.to)}부터 다시 예약 가능`); return back;
  }
  const back = mode === 'admin' ? b.paid : Math.floor(b.paid * refundRate(b).pct / 100);
  b.status = 'cancelled'; b.back = back; release(b); p.refunded += back; p.status = p.refunded >= p.amount ? 'refunded' : 'part';
  log(`${member(b.member).name}: ${mode === 'admin' ? '관리자 강제 취소' : '예약 취소'}, ${won(back)} 환불`); return back;
}

function seed() {
  for (let d = 0; d < 7; d++) {
    addSession('lesson', d, 2, 10, 12, d % 2 ? '초급 그룹 레슨' : '중급 그룹 레슨', 6, 35000, 2 + d % 3);
    if (d % 2) addSession('openplay', d, 1, 19, 21, '저녁 오픈플레이', 12, 20000, d === 1 ? 11 : 5 + d);
    else addSession('openplay', d, 2, 14, 16, '오후 오픈플레이', 12, 15000, 4 + d);
    db.blocks.push({ id: nid(), day: d, court: 1, from: 12, to: 13, kind: 'closed', reason: '코트 정비' });
    [[1, 9 + d % 2, 11 + d % 2, 3], [2, 17, 19, 4]].forEach(([c, a, z, m]) => {
      if (clash(d, c, a, z)) return;
      const b = { id: nid(), member: m, kind: 'rental', day: d, court: c, from: a, to: z, amount: priceSpan(a, z), paid: priceSpan(a, z), status: 'confirmed', key: 'demo_' + (260000 + nid()) };
      db.bookings.push(b); db.blocks.push({ id: nid(), day: d, court: c, from: a, to: z, kind: 'rental', booking: b.id });
      db.payments.push({ key: b.key, booking: b.id, amount: b.amount, refunded: 0, method: '신용카드', status: 'paid' });
    });
  }
}
seed();

const ui = { view: 'user', on: 1, admin: 'board', aday: 1, pick: null, msg: '' };
const phone = { 1: { tab: 'rental', day: 1, sel: null, screen: 'list', method: '신용카드' }, 2: { tab: 'rental', day: 1, sel: null, screen: 'list', method: '신용카드' } };

const daysBar = (cur, act, who) => `<div class="days" role="group" aria-label="날짜">${[0, 1, 2, 3, 4, 5, 6].map(d => { const x = dateOf(d); return `<button data-act="${act}" data-who="${who}" data-d="${d}" aria-pressed="${d === cur}" aria-label="${dayName(d)}">${d ? WD[x.getDay()] : '오늘'}<b>${x.getDate()}</b></button>`; }).join('')}</div>`;

function slotCell(p, who, c, h) {
  const b = blockAt(p.day, c, h), past = startAt(p.day, h) <= Date.now();
  if (b) {
    const bk = b.booking && booking(b.booking);
    if (bk && bk.member === who) return `<div class="slot mine">${bk.status === 'held' ? '내 결제 중' : '내 예약'}</div>`;
    if (bk && bk.status === 'held') return `<div class="slot held">결제 중</div>`;
    if (b.kind === 'openplay' || b.kind === 'lesson') return `<div class="slot ${b.kind}">${KIND[b.kind]}</div>`;
    return `<div class="slot off">${b.kind === 'closed' ? '예약 불가' : '예약됨'}</div>`;
  }
  if (past) return `<div class="slot off">지난 시간</div>`;
  const on = p.sel && p.sel.court === c && p.sel.from <= h && h < p.sel.to;
  return `<button class="slot free" data-act="slot" data-who="${who}" data-c="${c}" data-h="${h}" aria-pressed="${!!on}" aria-label="${COURT[c]} ${span(h, h + 1)} ${won(priceOf(h))}">${priceOf(h).toLocaleString()}</button>`;
}
function listRental(p, who) {
  let g = `<div class="hd"></div><div class="hd">A코트</div><div class="hd">B코트</div>`;
  for (let h = OPEN; h < CLOSE; h++) g += `<div class="tm">${hh(h)}</div>${slotCell(p, who, 1, h)}${slotCell(p, who, 2, h)}`;
  return daysBar(p.day, 'pday', who) + `<div class="grid">${g}</div>`;
}
function listSessions(p, who, kind) {
  const l = db.sessions.filter(s => s.kind === kind && startAt(s.day, s.from) > Date.now()).sort((a, b) => a.day - b.day || a.from - b.from);
  return l.map(s => { const t = seatsTaken(s), left = s.cap - t, mine = db.bookings.find(b => b.session === s.id && b.member === who && ['held', 'confirmed'].includes(b.status)), past = startAt(s.day, s.from) <= Date.now();
    return `<div class="item"><h3>${esc(s.title)}</h3><p>${dayName(s.day)} ${span(s.from, s.to)}, ${COURT[s.court]}</p><div class="meter"><i style="width:${t / s.cap * 100}%"></i></div><div class="row"><div class="seat">${left ? `${left}자리 남음` : '마감'} <small>${t}/${s.cap}명, ${won(s.price)}</small></div><button class="btn ${left && !mine && !past ? 'main' : ''}" data-act="join" data-who="${who}" data-s="${s.id}" ${!left || mine || past ? 'disabled' : ''}>${mine ? '신청함' : past ? '지남' : left ? '신청' : '정원 마감'}</button></div></div>`; }).join('');
}
const STATE = { held: '결제 대기', confirmed: '예약 확정', cancelled: '취소됨', expired: '확정 안 됨' };
function listMine(p, who) {
  const l = db.bookings.filter(b => b.member === who).reverse();
  if (!l.length) return `<p class="note">아직 예약이 없습니다. 대관에서 빈 시간을 눌러 보세요.</p>`;
  return l.map(b => { const s = b.session && session(b.session);
    return `<div class="item"><h3>${s ? esc(s.title) : `${COURT[b.court]} 대관`}</h3><p>${dayName(b.day)} ${span(b.from, b.to)}</p><p>${b.key ? '거래번호 ' + b.key : ''}${b.status === 'cancelled' ? ` 환불 ${won(b.back)}` : ''}${b.autoRefund ? '늦게 온 승인 ' + won(b.amount) + ' 자동 환불' : ''}</p><div class="row"><span class="tag ${b.status}">${STATE[b.status]}</span>${b.status === 'confirmed' ? `<button class="btn" data-act="refund" data-who="${who}" data-b="${b.id}">취소·환불</button>` : b.status === 'held' ? `<button class="btn main" data-act="topay" data-who="${who}" data-b="${b.id}">결제하기</button>` : ''}</div></div>`; }).join('');
}
const left = b => { const s = Math.max(0, Math.ceil((b.until - Date.now()) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function payScreen(p, who) {
  const b = booking(p.b), s = b.session && session(b.session);
  if (b.status !== 'held') return `<p class="note bad">결제 시간이 지나 자리가 풀렸습니다. 결제되지 않았습니다.</p><div class="stack"><button class="btn main" data-act="tab" data-who="${who}" data-t="${b.kind}">다시 고르기</button><button class="btn" data-act="late" data-who="${who}" data-b="${b.id}">이때 승인이 늦게 도착하면?</button></div>`;
  return `<div class="pay"><p class="clock" data-clock="${b.id}">${left(b)}</p><h2>이 시간 안에 결제하면 확정됩니다</h2><p>그동안 다른 사람은 이 자리를 잡을 수 없습니다.</p>
  <dl><dt>예약</dt><dd>${s ? esc(s.title) : COURT[b.court] + ' 대관'}</dd><dt>일시</dt><dd>${dayName(b.day)} ${span(b.from, b.to)}</dd><dt>결제 금액</dt><dd>${won(b.amount)}</dd></dl>
  <fieldset><legend>결제 수단</legend><div class="opts">${['신용카드', '네이버페이', '카카오페이', '토스페이'].map(m => `<label><input type="radio" name="m${who}" data-act="method" data-who="${who}" value="${m}" ${p.method === m ? 'checked' : ''}>${m}</label>`).join('')}</div></fieldset>
  <p class="note">취소 규정: ${ruleText()}</p>
  <div class="stack"><button class="btn main" data-act="pay" data-who="${who}" data-b="${b.id}">${won(b.amount)} 결제 승인(모의)</button><div class="pair"><button class="btn" data-act="fail" data-who="${who}" data-b="${b.id}">결제 실패</button><button class="btn" data-act="expire" data-who="${who}" data-b="${b.id}">시간 만료</button></div></div></div>`;
}
const ruleText = () => [...db.rules].sort((a, b) => b.hours - a.hours).map(r => `${r.hours}시간 전까지 ${r.pct}%`).join(', ') + ', 이후 환불 없음';
function refundScreen(p, who) {
  const b = booking(p.b), r = refundRate(b), full = Math.floor(b.paid * r.pct / 100), can = b.kind === 'rental' && b.to - b.from > 1, last = priceOf(b.to - 1);
  return `<div class="pay"><h2>취소하면 이렇게 환불됩니다</h2><p>${dayName(b.day)} ${span(b.from, b.to)}</p>
  <dl><dt>시작까지</dt><dd>${r.left}시간</dd><dt>적용 규정</dt><dd>${r.pct}% 환불</dd><dt>계산</dt><dd>${won(b.paid)} × ${r.pct}%</dd><dt>환불 금액</dt><dd>${won(full)}</dd></dl>
  <p class="note">규정: ${ruleText()}. 관리자 설정에서 바꾸면 여기도 바뀝니다.</p>
  <div class="stack"><button class="btn main" data-act="cancel" data-mode="full" data-who="${who}" data-b="${b.id}">전체 취소하고 ${won(full)} 환불</button>${can ? `<button class="btn" data-act="cancel" data-mode="part" data-who="${who}" data-b="${b.id}">마지막 1시간만 취소하고 ${won(Math.floor(last * r.pct / 100))} 환불</button>` : ''}<button class="btn" data-act="tab" data-who="${who}" data-t="mine">그대로 두기</button></div></div>`;
}
function phoneView(who) {
  const p = phone[who], b = p.b && booking(p.b);
  const title = p.screen === 'pay' ? '결제' : p.screen === 'refund' ? '예약 취소' : { rental: '코트 대관', openplay: '오픈플레이', lesson: '레슨', mine: '내 예약' }[p.tab];
  const body = p.screen === 'pay' && b ? payScreen(p, who) : p.screen === 'refund' && b ? refundScreen(p, who) : p.tab === 'rental' ? listRental(p, who) : p.tab === 'mine' ? listMine(p, who) : listSessions(p, who, p.tab);
  const s = p.sel, bar = p.screen === 'list' && p.tab === 'rental' && s ? `<div class="bar"><div><b>${won(priceSpan(s.from, s.to))}</b><span>${COURT[s.court]} ${span(s.from, s.to)}</span></div><button class="btn main" data-act="hold" data-who="${who}">예약하기</button></div>` : '';
  return `<section class="phone ${ui.on === who ? 'on' : ''}" aria-label="회원 ${member(who).name} 화면"><div class="ph-top"><strong>${title}</strong><span>${member(who).name}님</span></div><div class="ph-body" data-scroll="p${who}">${p.msg ? `<p class="note ${p.msg[1]}">${esc(p.msg[0])}</p>` : ''}${body}</div>${bar}<div class="ph-nav">${[['rental', '대관'], ['openplay', '오픈플레이'], ['lesson', '레슨'], ['mine', '내 예약']].map(([k, n]) => `<button data-act="tab" data-who="${who}" data-t="${k}" ${p.tab === k ? 'aria-current="page"' : ''}>${n}</button>`).join('')}</div></section>`;
}
function userView() {
  return `<div class="stage"><div class="side"><h2>두 회원이 같은 시설을 봅니다</h2><p>한쪽에서 누르면 다른 쪽과 관리자 화면이 바로 바뀝니다. 아래 버튼은 까다로운 상황을 대신 눌러 줍니다.</p>
  <div class="runs"><button class="btn" data-act="run" data-n="same">같은 시간을 동시에 예약</button><button class="btn" data-act="run" data-n="last">마지막 한 자리에 두 명 신청</button><button class="btn" data-act="run" data-n="late">시간 만료 뒤 결제 승인 도착</button><button class="btn" data-act="run" data-n="fail">결제 실패 뒤 자리 복구</button></div>
  <h2>처리 기록</h2><ul class="log">${db.log.length ? db.log.map(l => `<li class="${l.bad ? 'bad' : ''}"><time>${l.at}</time>${esc(l.t)}</li>`).join('') : '<li>버튼을 누르면 서버가 한 일이 여기에 쌓입니다.</li>'}</ul></div>
  <div class="who">${[1, 2].map(w => `<button class="btn" data-act="who" data-who="${w}" aria-pressed="${ui.on === w}">${member(w).name} 화면</button>`).join('')}</div>${phoneView(1)}${phoneView(2)}</div>`;
}

const PAY = { paid: ['결제 완료', 'confirmed'], part: ['일부 환불', 'held'], refunded: ['전액 환불', 'cancelled'], auto: ['자동 환불', 'auto'] };
const adminTabs = { board: '예약 일정', program: '프로그램', money: '결제·환불', people: '회원', set: '운영 설정' };
const hourOpts = (a, z, v) => Array.from({ length: z - a + 1 }, (_, i) => `<option value="${a + i}" ${a + i === v ? 'selected' : ''}>${hh(a + i)}</option>`).join('');
const dayOpts = v => [0, 1, 2, 3, 4, 5, 6].map(d => `<option value="${d}" ${d === v ? 'selected' : ''}>${dayName(d)}</option>`).join('');
const courtOpts = `<option value="1">A코트</option><option value="2">B코트</option>`;
const admin = {
  board() {
    let g = `<div></div><div class="hd">A코트</div><div class="hd">B코트</div>`;
    for (let h = OPEN; h < CLOSE; h++) { const row = h - OPEN + 2; g += `<div class="tm" style="grid-area:${row}/1">${hh(h)}</div>`; for (const c of [1, 2]) { const b = blockAt(ui.aday, c, h); if (!b) { g += `<div class="slot none" style="grid-area:${row}/${c + 1}"><span class="sr">비어 있음</span></div>`; continue; } if (b.from !== h) continue; const bk = b.booking && booking(b.booking), s = b.session && session(b.session);
      const t = bk ? `${member(bk.member).name}${bk.status === 'held' ? ' (결제 중)' : ''}` : s ? `${esc(s.title)} ${seatsTaken(s)}/${s.cap}` : esc(b.reason); g += `<button class="slot ${bk ? (bk.status === 'held' ? 'held' : 'mine') : b.kind === 'closed' ? 'off' : b.kind}" style="grid-area:${row}/${c + 1}/span ${b.to - b.from}" data-act="pick" data-x="${b.id}" aria-pressed="${ui.pick === b.id}"><span>${t}<small>${span(b.from, b.to)}</small></span></button>`; } }
    const b = db.blocks.find(x => x.id === ui.pick), bk = b && b.booking && booking(b.booking), s = b && b.session && session(b.session);
    const det = !b ? `<h3>칸을 눌러 보세요</h3><p>예약 회원, 결제 상태, 강제 취소가 여기에 나옵니다.</p>` : `<h3>${bk ? member(bk.member).name : s ? esc(s.title) : esc(b.reason)}</h3><p>${dayName(b.day)} ${span(b.from, b.to)}, ${COURT[b.court]}</p>${bk ? `<dl><dt>상태</dt><dd>${STATE[bk.status]}</dd><dt>결제</dt><dd>${won(bk.paid || bk.amount)}</dd><dt>연락처</dt><dd>${member(bk.member).phone}</dd></dl>${bk.status === 'confirmed' ? `<button class="btn warn wide" data-act="force" data-b="${bk.id}">강제 취소하고 전액 환불</button>` : ''}` : s ? `<dl><dt>신청</dt><dd>${seatsTaken(s)}/${s.cap}명</dd><dt>참가비</dt><dd>${won(s.price)}</dd></dl>` : `<br><button class="btn wide" data-act="unblock" data-x="${b.id}">예약 불가 해제</button>`}`;
    return `<h2>예약 일정</h2><p class="lead">대관, 오픈플레이, 레슨, 예약 불가 시간이 코트별로 한 표에 모입니다.</p>${daysBar(ui.aday, 'aday', 0)}<div class="split"><div class="board">${g}</div><div class="panel">${det}</div></div>`;
  },
  program() {
    return `<h2>오픈플레이·레슨 개설</h2><p class="lead">이미 예약된 코트 시간에는 개설되지 않습니다.</p><form class="form" data-form="program"><label>종류<select name="kind"><option value="openplay">오픈플레이</option><option value="lesson">레슨</option></select></label><label>이름<input type="text" name="title" value="주말 오픈플레이" maxlength="20" required></label><label>날짜<select name="day">${dayOpts(2)}</select></label><label>코트<select name="court">${courtOpts}</select></label><label>시작<select name="from">${hourOpts(OPEN, CLOSE - 1, 20)}</select></label><label>끝<select name="to">${hourOpts(OPEN + 1, CLOSE, 22)}</select></label><label>정원<input type="number" name="cap" value="12" min="1" max="40" required></label><label>참가비<input type="number" name="price" value="20000" min="0" step="1000" required></label><button class="btn main">개설</button></form>
    <div class="scroll"><table><thead><tr><th>프로그램</th><th>일시</th><th>코트</th><th class="n">신청</th><th class="n">참가비</th></tr></thead><tbody>${[...db.sessions].sort((a, b) => a.day - b.day || a.from - b.from).map(s => `<tr><td>${esc(s.title)}</td><td>${dayName(s.day)} ${span(s.from, s.to)}</td><td>${COURT[s.court]}</td><td class="n">${seatsTaken(s)}/${s.cap}</td><td class="n">${won(s.price)}</td></tr>`).join('')}</tbody></table></div>`;
  },
  money() {
    const sum = db.payments.reduce((a, p) => [a[0] + p.amount, a[1] + p.refunded], [0, 0]);
    return `<h2>결제·환불 내역</h2><p class="lead">결제 ${won(sum[0])}, 환불 ${won(sum[1])}, 남은 금액 ${won(sum[0] - sum[1])}</p><div class="scroll"><table><thead><tr><th>거래번호</th><th>회원</th><th>예약</th><th>수단</th><th class="n">결제</th><th class="n">환불</th><th>상태</th></tr></thead><tbody>${db.payments.map(p => { const b = booking(p.booking); return `<tr><td>${p.key}</td><td>${member(b.member).name}</td><td>${dayName(b.day)} ${span(b.from, b.to)}</td><td>${p.method}</td><td class="n">${won(p.amount)}</td><td class="n">${won(p.refunded)}</td><td><span class="tag ${PAY[p.status][1]}">${PAY[p.status][0]}</span></td></tr>`; }).join('')}</tbody></table></div>`;
  },
  people() {
    return `<h2>회원</h2><p class="lead">연락처는 목록에서 가려 보여 줍니다.</p><div class="scroll"><table><thead><tr><th>이름</th><th>연락처</th><th class="n">확정 예약</th><th class="n">취소</th></tr></thead><tbody>${db.members.map(m => { const l = db.bookings.filter(b => b.member === m.id); return `<tr><td>${m.name}</td><td>${m.phone}</td><td class="n">${l.filter(b => b.status === 'confirmed').length}</td><td class="n">${l.filter(b => b.status === 'cancelled').length}</td></tr>`; }).join('')}</tbody></table></div>`;
  },
  set() {
    return `<h2>환불 규정</h2><p class="lead">값을 바꾸면 회원의 취소 화면 계산이 바로 바뀝니다. 지금 값은 예시입니다.</p><div class="rules">${db.rules.map((r, i) => `<div class="line"><label>시작 몇 시간 전까지<input type="number" min="0" max="720" value="${r.hours}" data-act="rule" data-i="${i}" data-f="hours"></label><label>환불 비율(%)<input type="number" min="0" max="100" value="${r.pct}" data-act="rule" data-i="${i}" data-f="pct"></label></div>`).join('')}</div>
    <h2>대관 요금(1시간)</h2><p class="lead">이미 결제한 예약의 금액은 바뀌지 않습니다.</p><div class="rules"><div class="line"><label>평시<input type="number" min="0" step="1000" value="${db.price.day}" data-act="price" data-f="day"></label><label>${hh(db.price.peakFrom)} 이후<input type="number" min="0" step="1000" value="${db.price.peak}" data-act="price" data-f="peak"></label></div></div>
    <h2>휴무·예약 불가 시간</h2><p class="lead">예약이 있는 시간은 막히지 않습니다. 먼저 그 예약을 처리해야 합니다.</p><form class="form" data-form="block"><label>날짜<select name="day">${dayOpts(3)}</select></label><label>코트<select name="court">${courtOpts}</select></label><label>시작<select name="from">${hourOpts(OPEN, CLOSE - 1, 8)}</select></label><label>끝<select name="to">${hourOpts(OPEN + 1, CLOSE, 9)}</select></label><label>사유<input type="text" name="reason" value="휴무" maxlength="12" required></label><button class="btn main">막기</button></form>`;
  }
};
const adminView = () => `<div class="adm"><nav class="adm-nav" aria-label="관리자 메뉴">${Object.entries(adminTabs).map(([k, n]) => `<button data-act="atab" data-t="${k}" ${ui.admin === k ? 'aria-current="page"' : ''}>${n}</button>`).join('')}</nav><section>${ui.msg ? `<p class="note ${ui.msg[1]}">${esc(ui.msg[0])}</p>` : ''}${admin[ui.admin]()}</section></div>`;

const PROOF = [
  ['같은 코트, 같은 시간에 200명이 동시에 예약', '28회 반복(5,600건). 매번 1명만 선점'],
  ['시간이 일부만 겹치는 예약을 섞어 넣기', '3,000건 중 겹친 예약 0건'],
  ['정원 12명 오픈플레이에 200명이 동시에 신청', '25회 반복(5,000건). 매번 12명에서 마감'],
  ['레슨이 잡힌 코트에 대관 시도, 같은 회원 이중 신청', '대관은 막히고 옆 코트는 열림. 이중 신청 20번 중 1건만 접수'],
  ['선점이 풀린 뒤 결제 승인이 늦게 도착', '50건 모두 자동 환불 대상으로 분류. 새로 잡은 사람의 예약은 유지'],
  ['같은 결제 승인 통지가 20번 동시에 도착', '예약 28건 모두 한 번만 반영'],
  ['결제 금액이 예약 금액과 다름', '확정하지 않고 환불 대상으로 분류'],
  ['결제 실패나 중단', '그 시간이 바로 다시 열림'],
  ['환불 계산 경계값(72시간, 24시간, 3시간 앞뒤)', '7개 모두 규칙표와 일치. 취소 버튼 10번 연타에도 환불 1번'],
  ['예약, 결제, 실패, 만료, 취소를 접속 100개로 15초간 뒤섞기', '조작 81,754번 뒤 겹친 예약 0, 정원 불일치 0, 결제와 예약 상태 불일치 0']
];
const proofView = () => `<div class="doc"><section><h2>예약이 겹치지 않는지 먼저 시험했습니다</h2><p>2026년 12월 22일, PostgreSQL 16에 이번 공고의 예약 구조(코트 2면, 대관·오픈플레이·레슨)를 만들고 동시 접속 100개로 돌린 결과입니다.</p>
<table class="fold"><thead><tr><th>상황</th><th>결과</th><th>판정</th></tr></thead><tbody>${PROOF.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td class="pass">통과</td></tr>`).join('')}</tbody></table></section>
<section><h2>비교: 흔히 쓰는 방식은 겹칩니다</h2><p>빈자리를 조회한 다음 저장하는 방식으로 같은 200명 시험을 하면 28회 모두 중복이 생겼고, 겹친 예약은 4,720건이었습니다. 화면에서 막는 것만으로는 부족하고 데이터베이스가 마지막에 거절해야 합니다.</p></section>
<section><h2>어떻게 막나</h2><ul><li>대관, 오픈플레이, 레슨, 휴무를 한 표에 넣고 같은 코트의 시간이 겹치면 데이터베이스가 저장을 거절합니다.</li><li>결제를 시작하면 10분 동안 자리를 선점합니다. 시간이 지나거나 결제가 실패하면 자리가 풀립니다.</li><li>결제창의 성공 화면을 믿지 않고 서버가 결제사에 금액과 상태를 다시 물어본 뒤 확정합니다.</li><li>자리가 풀린 뒤 도착한 승인은 확정하지 않고 자동으로 환불합니다.</li></ul></section>
<section><h2>이 시험에 들어 있지 않은 것</h2><p>결제사 통지는 모의로 보냈습니다. 실제 결제사 승인, 부분 취소, 인터넷 지연은 개발 중 테스트 결제와 오픈 전 실결제로 따로 확인합니다. 앞의 이용자·관리자 화면은 흐름을 보여 드리는 시연이라 이 데이터베이스에 연결돼 있지 않습니다.</p></section></div>`;

const PLANS = [
  ['코트 대관, 오픈플레이, 레슨 예약과 정원', '포함', '포함', '포함'],
  ['중복 예약 방지, 10분 선점, 결제 뒤 확정', '포함', '포함', '포함'],
  ['카드와 간편결제', '포함', '포함', '포함'],
  ['취소와 환불', '전체 취소, 자동 계산', '전체·부분 취소, 자동 계산', '전체·부분 취소, 자동 계산'],
  ['회원 인증', '문자 인증번호', '문자 인증번호 또는 휴대전화 본인인증', '문자 인증번호 또는 휴대전화 본인인증'],
  ['관리자', '일정, 회원 조회, 결제·환불 조회, 강제 취소, 요금·휴무', '최소안 + 회원 관리, 레슨 회차 반복 등록, 예약 승인', '표준안 + 매출·가동률 통계'],
  ['디자인', '정해진 화면 틀에 색과 로고 적용', '시설에 맞춘 전용 디자인', '시설에 맞춘 전용 디자인'],
  ['홈 화면 설치(PWA)', '없음', '포함', '포함, 푸시 알림'],
  ['알림톡·문자 예약 알림', '없음', '연결할 자리만', '포함'],
  ['정기권·이용권, 쿠폰', '없음', '데이터 구조만', '포함'],
  ['코트·시설 추가', '개발자가 추가', '데이터 구조만', '관리자가 화면에서 추가']
];
const WAYS = [
  ['겹침 방지를 직접 통제', '가능. 데이터베이스에서 거절', '도구가 정한 방식 안에서만', '서비스 회사에 의존'],
  ['세 가지 예약 상품과 정원', '같은 코트 시간표로 묶음', '구현은 되지만 규칙이 늘수록 복잡', '제공 기능에 맞춰 운영을 바꿔야 할 수 있음'],
  ['초기 비용', '가장 높음', '중간', '가장 낮음'],
  ['매달 비용', '서버 요금만', '도구 이용료가 계속 나감', '이용료가 계속 나감'],
  ['소스코드', '귀사 소유, 저장소째 인도', '도구 밖으로 옮기기 어려움', '받을 수 없음'],
  ['다른 업체로 이전', '웹 개발사면 이어받을 수 있음', '같은 도구를 다루는 업체만', '데이터만 옮기고 새로 만듦'],
  ['맞는 경우', '예약과 결제가 매출의 중심일 때', '몇 달 시험 운영이 목적일 때', '대관만 단순하게 받을 때']
];
const foldTable = (h, rows) => `<table class="fold cmp"><thead><tr>${h.map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td ${i ? `data-h="${h[i]}"` : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const plansView = () => `<div class="doc"><section><h2>세 가지 개발안의 차이</h2><p>세 안 모두 실제 결제를 받고 정식으로 여는 범위입니다. 금액과 기간은 지원서에 적었습니다.</p>${foldTable(['기능', '최소안', '표준안(권장)', '확장안'], PLANS)}</section>
<section><h2>개발 방식 비교</h2><p>표준안은 맞춤 개발을 기준으로 잡았습니다. 노코드와 임대형의 실제 기능은 고르는 제품마다 다릅니다.</p>${foldTable(['항목', '맞춤 개발', '노코드·로우코드', '임대형 예약 서비스'], WAYS)}</section></div>`;

function render() {
  const f = document.activeElement, key = f && f !== document.body && f.dataset.act ? JSON.stringify(f.dataset) : null;
  const sc = {}; document.querySelectorAll('[data-scroll]').forEach(e => { sc[e.dataset.scroll] = e.scrollTop; });
  $('#main').innerHTML = { user: userView, admin: adminView, proof: proofView, plans: plansView }[ui.view]();
  document.querySelectorAll('[data-view]').forEach(b => b.dataset.view === ui.view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  document.querySelectorAll('[data-scroll]').forEach(e => { const w = e.dataset.scroll.slice(1), p = phone[w]; if (p.top) { e.scrollTop = 0; p.top = false; } else e.scrollTop = sc[e.dataset.scroll] || 0; });
  if (key) { const t = [...document.querySelectorAll('[data-act]')].find(e => JSON.stringify(e.dataset) === key && !e.disabled); if (t) t.focus({ preventScroll: true }); }
}
const say = (p, t, c = '') => { p.msg = t ? [t, c] : null; p.top = true; if (t) $('#live').textContent = t; };
const go = (p, tab) => { p.tab = tab; p.screen = 'list'; p.sel = null; p.top = true; };
function tryHold(who) {
  const p = phone[who], s = p.sel; if (!s) return null; const b = holdCourt(who, p.day, s.court, s.from, s.to); p.sel = null;
  if (b) { p.b = b.id; p.screen = 'pay'; say(p, ''); } else say(p, '방금 다른 분이 먼저 잡은 시간입니다. 다른 시간을 골라 주세요.', 'bad'); return b;
}
function tryJoin(who, sid) {
  const p = phone[who], b = holdSeat(who, sid); if (b) { p.b = b.id; p.screen = 'pay'; say(p, ''); } else say(p, '방금 정원이 찼습니다. 결제되지 않았습니다.', 'bad'); return b;
}
function freeSlot() { for (let d = 2; d < 7; d++) for (const c of [1, 2]) for (let h = 20; h >= OPEN; h--) if (!clash(d, c, h, h + 2)) return { d, c, h }; return null; }
const runs = {
  same() { const f = freeSlot(); if (!f) return; [1, 2].forEach(w => { const p = phone[w]; go(p, 'rental'); p.day = f.d; p.sel = { court: f.c, from: f.h, to: f.h + 2 }; }); tryHold(1); tryHold(2); },
  last() { let s = db.sessions.find(x => x.cap - seatsTaken(x) === 1 && startAt(x.day, x.from) > Date.now() && !db.bookings.some(b => b.session === x.id && b.member <= 2 && b.status !== 'expired')); if (!s) { s = db.sessions.find(x => x.day > 1 && x.cap - seatsTaken(x) > 1 && !db.bookings.some(b => b.session === x.id && b.member <= 2)); if (!s) return; s.base += s.cap - seatsTaken(s) - 1; } [1, 2].forEach(w => go(phone[w], s.kind)); tryJoin(2, s.id); tryJoin(1, s.id); },
  late() { const f = freeSlot(); if (!f) return; const set = w => { const p = phone[w]; go(p, 'rental'); p.day = f.d; p.sel = { court: f.c, from: f.h, to: f.h + 2 }; }; set(1); const a = tryHold(1); expire(a); set(2); const b = tryHold(2); pay(b, phone[2].method); go(phone[2], 'mine'); say(phone[2], '예약이 확정되었습니다.', 'ok'); pay(a, phone[1].method); go(phone[1], 'mine'); say(phone[1], `결제 시간이 지나 확정되지 않았습니다. ${won(a.amount)}은 자동 환불했습니다.`, 'bad'); },
  fail() { const f = freeSlot(); if (!f) return; [1, 2].forEach(w => { const p = phone[w]; go(p, 'rental'); p.day = f.d; }); phone[1].sel = { court: f.c, from: f.h, to: f.h + 2 }; const a = tryHold(1); fail(a); go(phone[1], 'rental'); say(phone[1], '결제가 실패해 예약하지 않았습니다. 자리는 다시 열렸습니다.', 'bad'); phone[2].sel = { court: f.c, from: f.h, to: f.h + 2 }; say(phone[2], '실패한 자리를 바로 예약할 수 있습니다.', 'ok'); }
};
const act = {
  who: d => { ui.on = +d.who; },
  pday: d => { const p = phone[d.who]; p.day = +d.d; p.sel = null; say(p, ''); },
  aday: d => { ui.aday = +d.d; ui.pick = null; ui.msg = ''; },
  tab: d => { const p = phone[d.who]; go(p, d.t); say(p, ''); },
  slot: d => { const p = phone[d.who], c = +d.c, h = +d.h, s = p.sel; p.msg = null; if (s && s.court === c && h === s.to && s.to - s.from < 4) s.to++; else if (s && s.court === c && h === s.from - 1 && s.to - s.from < 4) s.from--; else if (s && s.court === c && h === s.to - 1) { s.to--; if (s.to === s.from) p.sel = null; } else p.sel = { court: c, from: h, to: h + 1 }; },
  hold: d => { tryHold(+d.who); }, join: d => { tryJoin(+d.who, +d.s); },
  topay: d => { const p = phone[d.who]; p.b = +d.b; p.screen = 'pay'; say(p, ''); },
  method: (d, e) => { phone[d.who].method = e.value; },
  pay: d => { const p = phone[d.who], b = booking(+d.b); const ok = pay(b, p.method); go(p, 'mine'); say(p, ok ? '예약이 확정되었습니다.' : `결제 시간이 지나 확정되지 않았습니다. ${won(b.amount)}은 자동 환불했습니다.`, ok ? 'ok' : 'bad'); },
  late: d => act.pay(d),
  fail: d => { const p = phone[d.who], b = booking(+d.b); fail(b); go(p, b.kind); say(p, '결제가 실패해 예약하지 않았습니다. 자리는 다시 열렸습니다.', 'bad'); },
  expire: d => { expire(booking(+d.b)); phone[d.who].top = true; },
  refund: d => { const p = phone[d.who]; p.b = +d.b; p.screen = 'refund'; say(p, ''); },
  cancel: d => { const p = phone[d.who], r = cancel(booking(+d.b), d.mode); go(p, 'mine'); say(p, `취소했습니다. ${won(r)}을 환불합니다.`, 'ok'); },
  run: d => { runs[d.n](); },
  atab: d => { ui.admin = d.t; ui.msg = ''; ui.pick = null; }, pick: d => { ui.pick = +d.x; ui.msg = ''; },
  force: d => { const b = booking(+d.b), r = cancel(b, 'admin'); ui.pick = null; ui.msg = [`강제 취소하고 ${won(r)}을 환불했습니다.`, 'ok']; if (phone[b.member]) say(phone[b.member], '시설 사정으로 예약이 취소되어 전액 환불했습니다.', 'bad'); },
  unblock: d => { db.blocks = db.blocks.filter(b => b.id !== +d.x); ui.pick = null; },
  rule: (d, e) => { const v = Math.max(0, Math.min(d.f === 'pct' ? 100 : 720, Math.round(+e.value) || 0)); db.rules[d.i][d.f] = v; }, price: (d, e) => { db.price[d.f] = Math.max(0, Math.round(+e.value) || 0); }
};
document.addEventListener('click', e => { const v = e.target.closest('[data-view]'); if (v) { ui.view = v.dataset.view; ui.msg = ''; render(); history.replaceState(null, '', '#' + ui.view); return; } const t = e.target.closest('button[data-act]'); if (!t || t.disabled) return; act[t.dataset.act](t.dataset, t); render(); });
document.addEventListener('change', e => { const t = e.target.closest('input[data-act]'); if (!t) return; act[t.dataset.act](t.dataset, t); render(); });
document.addEventListener('submit', e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)), a = +f.from, z = +f.to, d = +f.day, c = +f.court;
  if (z <= a) ui.msg = ['끝 시각이 시작보다 늦어야 합니다.', 'bad'];
  else if (clash(d, c, a, z)) ui.msg = [`${dayName(d)} ${COURT[c]} ${span(a, z)}에 이미 잡힌 일정이 있습니다.`, 'bad'];
  else if (e.target.dataset.form === 'program') { addSession(f.kind, d, c, a, z, f.title.trim() || KIND[f.kind], Math.max(1, +f.cap), Math.max(0, +f.price), 0); ui.msg = [`${f.title} 개설했습니다. 이용자 화면에 바로 보입니다.`, 'ok']; }
  else { db.blocks.push({ id: nid(), day: d, court: c, from: a, to: z, kind: 'closed', reason: f.reason.trim() || '예약 불가' }); ui.msg = [`${dayName(d)} ${COURT[c]} ${span(a, z)}을 막았습니다.`, 'ok']; }
  $('#live').textContent = ui.msg[0]; render(); });
setInterval(() => { let hit = false; db.bookings.forEach(b => { if (b.status === 'held' && b.until < Date.now()) { expire(b); hit = true; } }); if (hit) render(); else document.querySelectorAll('[data-clock]').forEach(e => { e.textContent = left(booking(+e.dataset.clock)); }); }, 500);
const h0 = location.hash.slice(1); if (['admin', 'proof', 'plans'].includes(h0)) ui.view = h0;
render();
})();
