// ===== Human Radar Dashboard (S3KM1110 + ESP32-C3) =====
// รับข้อมูลผ่าน Web Serial (USB) จากบรรทัดที่บอร์ดพิมพ์ เช่น
// "สถานะ: พบคน | ระยะ: 1.23 ม. | OT2=1 | UART=ON"  — ไม่ต้องแก้โค้ดบอร์ด
const MAX_M = 8, MAX_POINTS = 60;
const $ = id => document.getElementById(id);
const S = { mode: 'idle', present: false, dist: null, ot2: null, uart: null,
            count: 0, presentMs: 0, minDist: null, start: 0, lastTick: 0 };
let port, reader, closed, demoTimer, chart;
const cv = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const fmt = n => String(n).padStart(2, '0');
const clock = () => new Date().toLocaleTimeString('th-TH');
const dur = s => `${fmt(Math.floor(s / 3600))}:${fmt(Math.floor(s % 3600 / 60))}:${fmt(s % 60)}`;

// ---------- Radar SVG ----------
const CX = 160, CY = 175, R = 150;
function buildRadar() {
  let h = `<defs><linearGradient id="sweepGrad" x1="0" y1="1" x2="0" y2="0"><stop offset="0" style="stop-color:var(--green)" stop-opacity=".35"/><stop offset="1" style="stop-color:var(--green)" stop-opacity="0"/></linearGradient></defs>`;
  h += `<path class="r-fill" d="M${CX - R} ${CY}A${R} ${R} 0 0 1 ${CX + R} ${CY}Z"/>`;
  for (let m = 2; m <= MAX_M; m += 2) {
    const r = R * m / MAX_M;
    h += `<path class="r-ring" d="M${CX - r} ${CY}A${r} ${r} 0 0 1 ${CX + r} ${CY}"/>`;
    h += `<text class="r-label" x="${CX + 4}" y="${CY - r + 11}">${m} ม.</text>`;
  }
  h += `<line class="r-axis" x1="${CX}" y1="${CY}" x2="${CX}" y2="${CY - R}"/>`;
  h += `<path class="r-sweep" d="M${CX} ${CY}L${CX - 40} ${CY - R + 8}A${R} ${R} 0 0 1 ${CX + 40} ${CY - R + 8}Z"/>`;
  h += `<circle class="r-ping" id="rPing" cx="${CX}" cy="${CY}" r="6"/><circle class="r-dot" id="rDot" cx="${CX}" cy="${CY}" r="8"/>`;
  h += `<circle cx="${CX}" cy="${CY}" r="5" style="fill:var(--green-800)"/>`;
  $('radarSvg').innerHTML = h;
}

// ---------- Chart ----------
function buildChart() {
  chart = new Chart($('trendChart'), {
    type: 'line',
    data: { labels: [], datasets: [{ label: 'ระยะ (ม.)', data: [], borderColor: cv('--green'), borderWidth: 2.5, tension: .35,
      pointRadius: 0, fill: true, spanGaps: false,
      backgroundColor: c => { const a = c.chart.chartArea; if (!a) return `rgba(${cv('--acc-rgb')},.1)`;
        const g = c.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom); g.addColorStop(0, `rgba(${cv('--acc-rgb')},.25)`); g.addColorStop(1, `rgba(${cv('--acc-rgb')},0)`); return g; } }] },
    options: { responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false } },
      scales: { y: { min: 0, max: MAX_M, ticks: { font: { family: 'JetBrains Mono', size: 10 }, color: '#a0b0a9', stepSize: 2 }, grid: { color: '#eaf3ee' } },
                x: { ticks: { display: false }, grid: { display: false } } } }
  });
}
function pushPoint() {
  const d = chart.data;
  d.labels.push(clock()); d.datasets[0].data.push(S.present && S.dist != null ? S.dist : null);
  if (d.labels.length > MAX_POINTS) { d.labels.shift(); d.datasets[0].data.shift(); }
  chart.update(); $('chartEmpty').classList.add('hidden');
}

// ---------- Update UI ----------
function apply(p) {
  const was = S.present; S.lastData = Date.now();
  Object.assign(S, p);
  if (S.present && !was) { S.count++; addLog(true); if (S.sound) beep(); }
  if (!S.present && was) addLog(false);
  if (S.present && S.dist != null && (S.minDist == null || S.dist < S.minDist)) S.minDist = S.dist;

  const alert = S.present;
  $('hero').classList.toggle('alert', alert);
  $('heroTitle').textContent = alert ? 'พบคนในพื้นที่!' : 'ไม่พบคนในพื้นที่';
  $('heroSub').textContent = alert ? (S.dist != null ? `อยู่ห่างจากเซนเซอร์ประมาณ ${S.dist.toFixed(2)} เมตร` : 'ตรวจพบการเคลื่อนไหว')
                                   : S.far ? 'พบสัญญาณไกลเกิน 8 เมตร — ยังไม่นับว่าพบคน' : 'เรดาร์กำลังเฝ้าระวัง ระยะสูงสุด 8 เมตร';
  const rc = $('radarCard');
  rc.classList.toggle('alert', alert); rc.classList.toggle('idle', !alert);
  const b = $('presenceBadge'); b.textContent = alert ? 'พบคน' : 'ว่าง'; b.className = 'gauge-status ' + (alert ? 'alert' : '');
  $('distValue').textContent = S.dist != null ? S.dist.toFixed(2) : '--';
  const y = S.dist != null ? CY - R * Math.min(S.dist, MAX_M) / MAX_M : CY;
  ['rDot', 'rPing'].forEach(i => $(i).setAttribute('cy', y));
  setChip('chipOt2', 'ot2Val', S.ot2 == null ? null : S.ot2 === 1, v => v ? 'HIGH' : 'LOW');
  setChip('chipUart', 'uartVal', S.uart, v => v ? 'ON' : 'OFF');
  $('stCount').textContent = S.count;
  $('stMin').textContent = S.minDist != null ? S.minDist.toFixed(2) : '--';
  pushPoint();
}
function setChip(chip, val, on, label) {
  $(chip).classList.toggle('on', !!on); $(val).textContent = on == null ? '--' : label(on);
}
function addLog(inn) {
  const ul = $('logList'); ul.querySelector('.log-empty')?.remove();
  const li = document.createElement('li'); li.className = inn ? 'in' : 'out';
  li.innerHTML = `<i class="fa-solid ${inn ? 'fa-person-walking' : 'fa-circle-check'}"></i><span>${inn ? 'พบคน' + (S.dist != null ? ` ที่ ${S.dist.toFixed(2)} ม.` : '') : 'ไม่พบคนแล้ว'}</span><time>${clock()}</time>`;
  ul.prepend(li); while (ul.children.length > 20) ul.lastChild.remove();
}
function resetStats() {
  Object.assign(S, { count: 0, presentMs: 0, minDist: null, start: Date.now() });
  $('logList').innerHTML = '<li class="log-empty">ยังไม่มีเหตุการณ์</li>';
  $('stCount').textContent = 0; $('stMin').textContent = '--'; $('stPresent').textContent = '00:00';
}
function setMode(m) {
  S.mode = m; const on = m !== 'idle';
  $('connBadge').classList.toggle('on', on);
  $('connText').textContent = m === 'usb' || m === 'ble' ? 'เชื่อมต่อแล้ว' : m === 'demo' ? 'โหมดทดลอง' : 'ยังไม่เชื่อมต่อ';
  const li = $('liveIndicator'); li.className = 'live-indicator' + (m === 'idle' ? ' paused' : m === 'demo' ? ' demo' : '');
  $('liveText').textContent = m === 'idle' ? 'PAUSED' : m === 'demo' ? 'DEMO DATA' : 'LIVE DATA';
  const cb = $('chartBadge'); cb.className = 'chart-badge' + (m === 'idle' ? ' idle' : m === 'demo' ? ' demo' : '');
  cb.innerHTML = `<i class="fa-solid fa-signal"></i> ${m === 'idle' ? 'Idle' : m === 'demo' ? 'Demo' : 'Live'}`;
  $('btnDemo').classList.toggle('active', m === 'demo');
  $('btnConnect').innerHTML = on && m !== 'demo'
    ? '<i class="fa-solid fa-link-slash"></i> ตัดการเชื่อมต่อ'
    : '<i class="fa-solid fa-plug"></i> เชื่อมต่ออุปกรณ์ <i class="fa-solid fa-chevron-down caret"></i>';
  if (on) { S.start = Date.now(); S.lastTick = Date.now(); S.lastData = Date.now(); }
  if (!on) apply({ present: false, dist: null, ot2: null, uart: null, far: false });
}
function toast(msg, err) {
  const t = $('toast'); t.className = 'toast show' + (err ? ' err' : ''); t.querySelector('span').textContent = msg;
  t.querySelector('i').className = 'fa-solid ' + (err ? 'fa-circle-exclamation' : 'fa-circle-check');
  clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 3200);
}

// ---------- Web Serial ----------
function parseLine(l) {
  const m = l.match(/สถานะ:\s*(ไม่พบคน|พบคน).*?ระยะ:\s*(?:([\d.]+)\s*ม|--).*?OT2=(\d).*?UART=(ON|OFF)/);
  if (!m) return;
  apply({ present: m[1] === 'พบคน', dist: m[2] ? parseFloat(m[2]) : null, ot2: +m[3], uart: m[4] === 'ON', far: /ไกลเกิน/.test(l) });
}
async function connectUsb() {
  if (!('serial' in navigator)) return toast('เบราว์เซอร์นี้ไม่รองรับ Web Serial — ใช้ Chrome หรือ Edge', true);
  try {
    stopDemo();
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });
    setMode('usb'); toast('เชื่อมต่อเรดาร์แล้ว');
    const dec = new TextDecoderStream(); closed = port.readable.pipeTo(dec.writable);
    reader = dec.readable.getReader(); let buf = '';
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      buf += value; const lines = buf.split('\n'); buf = lines.pop();
      lines.forEach(l => parseLine(l.trim()));
    }
  } catch (e) { if (e.name !== 'NotFoundError') toast('เชื่อมต่อไม่ได้: ' + e.message, true); }
  finally { await disconnectUsb(true); }
}
async function disconnectUsb(silent) {
  try { await reader?.cancel(); await closed?.catch(() => {}); await port?.close(); } catch (e) {}
  reader = port = closed = null;
  if (S.mode === 'usb') { setMode('idle'); if (!silent) toast('ตัดการเชื่อมต่อแล้ว'); }
}
function toggleConnect() {
  if (S.mode === 'ble') return toast('ตัดบลูทูธก่อนเชื่อมต่อ USB', true);
  S.mode === 'usb' ? disconnectUsb() : connectUsb();
}

// ---------- Web Bluetooth ----------
// บอร์ดส่งข้อความ CSV: "พบคน,ระยะเมตร,OT2,UART,ไกลเกิน" เช่น "1,1.23,1,0,0" (ระยะ -1 = ไม่มีค่า)
const BLE_SERVICE = 'd4a20000-1000-4bbb-9000-00a1b2c3d4e5';
const BLE_CHAR = 'd4a20001-1000-4bbb-9000-00a1b2c3d4e5';
let bleDev;
async function connectBle() {
  if (!navigator.bluetooth) return toast('เบราว์เซอร์นี้ไม่รองรับ Web Bluetooth — ใช้ Chrome หรือ Edge', true);
  if (S.mode === 'usb') return toast('ตัดการเชื่อมต่อ USB ก่อน', true);
  try {
    stopDemo();
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ name: 'ESP32_RADAR' }], optionalServices: [BLE_SERVICE] });
    dev.addEventListener('gattserverdisconnected', () => { if (S.mode === 'ble') { setMode('idle'); toast('บลูทูธหลุดการเชื่อมต่อ', true); } });
    const srv = await dev.gatt.connect();
    const ch = await (await srv.getPrimaryService(BLE_SERVICE)).getCharacteristic(BLE_CHAR);
    await ch.startNotifications();
    ch.addEventListener('characteristicvaluechanged', e => {
      const [p, d, o, u, f] = new TextDecoder().decode(e.target.value).trim().split(',');
      const dist = parseFloat(d);
      apply({ present: p === '1', dist: dist >= 0 ? dist : null, ot2: +o, uart: u === '1', far: f === '1' });
    });
    bleDev = dev; setMode('ble'); toast('เชื่อมต่อบลูทูธแล้ว');
  } catch (e) { if (e.name !== 'NotFoundError') toast('เชื่อมต่อบลูทูธไม่ได้: ' + e.message, true); }
}
function disconnectBle() { if (bleDev?.gatt?.connected) bleDev.gatt.disconnect(); setMode('idle'); toast('ตัดบลูทูธแล้ว'); }
function toggleBle() { S.mode === 'ble' ? disconnectBle() : connectBle(); }

// ---------- Demo ----------
function startDemo() {
  if (S.mode === 'usb' || S.mode === 'ble') return toast('ตัดการเชื่อมต่ออุปกรณ์ก่อนใช้โหมดทดลอง', true);
  setMode('demo'); let d = 4, present = false, hold = 0;
  demoTimer = setInterval(() => {
    if (hold-- <= 0) { present = Math.random() < (present ? .75 : .45); hold = 3 + Math.random() * 5 | 0; }
    d = Math.max(.3, Math.min(7.5, d + (Math.random() - .5) * 1.1));
    apply({ present, dist: present ? d : null, ot2: present ? 1 : 0, uart: present });
  }, 1000);
}
function stopDemo() { clearInterval(demoTimer); demoTimer = null; if (S.mode === 'demo') setMode('idle'); }
function toggleDemo() { S.mode === 'demo' ? stopDemo() : startDemo(); }

// ---------- Clock ----------
setInterval(() => {
  if (S.mode === 'idle') return;
  const now = Date.now();
  if (S.mode === 'usb' || S.mode === 'ble') $('connText').textContent = now - S.lastData > 6000 ? 'ไม่มีข้อมูล' : 'เชื่อมต่อแล้ว';
  if (S.present) S.presentMs += now - S.lastTick; S.lastTick = now;
  $('stUp').textContent = dur(Math.floor((now - S.start) / 1000));
  const p = Math.floor(S.presentMs / 1000); $('stPresent').textContent = `${fmt(Math.floor(p / 60))}:${fmt(p % 60)}`;
}, 1000);

buildRadar(); buildChart(); setMode('idle');

// ---------- Connect menu ----------
function onConnectClick(e) {
  e.stopPropagation();
  if (S.mode === 'usb') return disconnectUsb();
  if (S.mode === 'ble') return disconnectBle();
  $('connectMenu').classList.toggle('open');
}
function pickConnect(t) { $('connectMenu').classList.remove('open'); t === 'ble' ? connectBle() : connectUsb(); }
document.addEventListener('click', () => $('connectMenu').classList.remove('open'));
setMode(S.mode);

// ---------- Theme & sound ----------
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('radarTheme', t); } catch (e) {}
  document.querySelectorAll('.theme-switch button').forEach(b => b.classList.toggle('active', b.dataset.t === t));
  document.querySelector('meta[name=theme-color]').content = cv('--green-800');
  if (chart) { chart.data.datasets[0].borderColor = cv('--green'); chart.update(); }
}
let actx;
function toggleSound() {
  S.sound = $('soundToggle').checked;
  if (S.sound) { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); beep(); toast('เปิดเสียงแจ้งเตือนแล้ว'); }
}
function beep() {
  if (!actx) return;
  [0, .22].forEach(t => {
    const o = actx.createOscillator(), g = actx.createGain(), at = actx.currentTime + t;
    o.frequency.value = 880; g.gain.setValueAtTime(.15, at); g.gain.exponentialRampToValueAtTime(.001, at + .15);
    o.connect(g); g.connect(actx.destination); o.start(at); o.stop(at + .16);
  });
}
setTheme(document.documentElement.dataset.theme || 'ocean');