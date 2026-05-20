// ============================================================
//  RFID Attendance System — Firebase JavaScript App
//  Works with ESP32 + RC522 hardware
// ============================================================

// ── Firebase config (user fills this in Settings or directly here)
let FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  databaseURL: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: ""
};

let db = null;
let auth = null;
let allStudents = [];
let allAttendance = [];
let weeklyData = [0, 0, 0, 0, 0, 0, 0];
let reportData = [];
let chartCtx = null;
let refreshInterval = null;

// ── Try loading saved config from localStorage
function loadConfig() {
  const saved = localStorage.getItem('rfid_firebase_config');
  if (saved) {
    FIREBASE_CONFIG = JSON.parse(saved);
    document.getElementById('cfg-apiKey').value = FIREBASE_CONFIG.apiKey || '';
    document.getElementById('cfg-authDomain').value = FIREBASE_CONFIG.authDomain || '';
    document.getElementById('cfg-projectId').value = FIREBASE_CONFIG.projectId || '';
    document.getElementById('cfg-databaseURL').value = FIREBASE_CONFIG.databaseURL || '';
  }
  const sysSaved = localStorage.getItem('rfid_sys_settings');
  if (sysSaved) {
    const s = JSON.parse(sysSaved);
    document.getElementById('cfg-instName').value = s.instName || '';
    document.getElementById('cfg-workDays').value = s.workDays || 5;
    document.getElementById('cfg-refresh').value = s.refresh || 5;
  }
}

// ── Initialize Firebase
function initFirebase(config) {
  try {
    if (firebase.apps.length > 0) {
      firebase.app().delete();
    }
    firebase.initializeApp(config);
    db = firebase.database();
    auth = firebase.auth();
    return true;
  } catch (e) {
    console.error('Firebase init error:', e);
    return false;
  }
}

// ── Admin Login
async function loginAdmin() {
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errEl = document.getElementById('loginError');

  if (!email || !password) {
    showError(errEl, 'Please enter email and password.');
    return;
  }
  if (!FIREBASE_CONFIG.apiKey) {
    // Demo mode without Firebase
    if (email === 'admin@rfid.com' && password === 'Admin@1234') {
      enterDemoMode();
      return;
    }
    showError(errEl, 'Firebase not configured. Use demo credentials: admin@rfid.com / Admin@1234');
    return;
  }

  try {
    await auth.signInWithEmailAndPassword(email, password);
    document.getElementById('sidebarEmail').textContent = email;
    goToDashboard();
  } catch (e) {
    showError(errEl, 'Login failed: ' + (e.message || 'Invalid credentials'));
  }
}

function enterDemoMode() {
  document.getElementById('sidebarEmail').textContent = 'admin@rfid.com (DEMO)';
  goToDashboard();
  loadDemoData();
}

function goToDashboard() {
  document.getElementById('loginPage').classList.remove('active');
  document.getElementById('dashboardPage').classList.add('active');
  startClock();
  if (db) {
    listenToAttendance();
    listenToStudents();
    listenToPendingScans();
  }
}

function logoutAdmin() {
  if (auth) { auth.signOut().catch(() => {}); }
  location.reload();
}

// ── Section Navigation
function showSection(name) {
  document.querySelectorAll('.content-section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
  document.getElementById('sec-' + name).classList.add('active');
  document.querySelectorAll('.nav-item').forEach(i => {
    if (i.textContent.toLowerCase().includes(name)) i.classList.add('active');
  });
  const titles = { dashboard: 'Dashboard', students: 'Students', attendance: 'Attendance Log', register: 'Register Card', reports: 'Reports', settings: 'Settings' };
  document.getElementById('pageTitle').textContent = titles[name] || name;

  // close sidebar on mobile
  if (window.innerWidth <= 768) {
    document.getElementById('sidebar').classList.remove('open');
  }

  if (name === 'reports') populateReportStudentSelect();
}

function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
}

// ── Clock
function startClock() {
  const update = () => {
    const now = new Date();
    document.getElementById('topTime').textContent =
      now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };
  update();
  setInterval(update, 1000);
}

// ── Firebase Realtime Listeners
function listenToAttendance() {
  const today = getTodayStr();
  db.ref('attendance').orderByChild('timestamp').on('value', snap => {
    allAttendance = [];
    snap.forEach(child => {
      allAttendance.push({ key: child.key, ...child.val() });
    });
    allAttendance.reverse(); // newest first
    renderRecentScans();
    renderAttendanceTable();
    updateStats();
    updateWeeklyChart();
  });
}

function listenToStudents() {
  db.ref('students').on('value', snap => {
    allStudents = [];
    snap.forEach(child => {
      allStudents.push({ key: child.key, ...child.val() });
    });
    renderStudentsTable();
    updateStats();
    populateReportStudentSelect();
  });
}

function listenToPendingScans() {
  db.ref('pending_scans').on('value', snap => {
    const pending = [];
    snap.forEach(child => pending.push({ key: child.key, ...child.val() }));
    renderPendingScans(pending);
  });
}

// ── Render Recent Scans
function renderRecentScans() {
  const el = document.getElementById('recentScans');
  const recent = allAttendance.slice(0, 10);
  if (!recent.length) { el.innerHTML = '<div class="empty-state">No scans yet. Waiting for RFID card...</div>'; return; }
  el.innerHTML = recent.map(r => {
    const initials = r.student_name ? r.student_name.charAt(0).toUpperCase() : '?';
    const time = r.timestamp ? new Date(r.timestamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '--';
    const status = r.status || 'IN';
    return `<div class="scan-item">
      <div class="scan-avatar">${initials}</div>
      <div>
        <div class="scan-name">${r.student_name || 'Unknown Card'}</div>
        <div class="scan-uid">${r.card_uid || ''}</div>
      </div>
      <div class="scan-time">${time}</div>
      <span class="scan-status ${status.toLowerCase()}">${status}</span>
    </div>`;
  }).join('');
}

// ── Attendance Table
function renderAttendanceTable(filtered) {
  const data = filtered || allAttendance;
  const tbody = document.getElementById('attendanceBody');
  if (!data.length) { tbody.innerHTML = '<tr><td colspan="6" class="empty-row">No attendance records found.</td></tr>'; return; }
  tbody.innerHTML = data.map((r, i) => {
    const ts = r.timestamp ? new Date(r.timestamp) : null;
    const dateStr = ts ? ts.toLocaleDateString('en-IN') : '--';
    const timeStr = ts ? ts.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '--';
    const status = r.status || 'IN';
    const cls = status === 'IN' ? 'status-present' : (status === 'OUT' ? 'status-absent' : 'status-unknown');
    return `<tr>
      <td>${i + 1}</td>
      <td>${r.student_name || '<span style="color:var(--text3)">Unknown</span>'}</td>
      <td>${r.card_uid || '--'}</td>
      <td>${dateStr}</td>
      <td>${timeStr}</td>
      <td><span class="status-pill ${cls}">${status}</span></td>
    </tr>`;
  }).join('');
}

function filterAttendance() {
  const date = document.getElementById('filterDate').value;
  if (!date) { renderAttendanceTable(); return; }
  const filtered = allAttendance.filter(r => {
    if (!r.timestamp) return false;
    return new Date(r.timestamp).toISOString().startsWith(date);
  });
  renderAttendanceTable(filtered);
}

// ── Students Table
function renderStudentsTable(filtered) {
  const data = filtered || allStudents;
  const tbody = document.getElementById('studentsBody');
  if (!data.length) { tbody.innerHTML = '<tr><td colspan="7" class="empty-row">No students registered yet.</td></tr>'; return; }
  tbody.innerHTML = data.map((s, i) => {
    const todayPresent = isTodayPresent(s.card_uid);
    const cls = todayPresent ? 'status-present' : 'status-absent';
    const label = todayPresent ? 'Present' : 'Absent';
    return `<tr>
      <td>${i + 1}</td>
      <td style="font-family:var(--font);font-weight:600">${s.name || '--'}</td>
      <td>${s.student_id || '--'}</td>
      <td style="color:var(--accent)">${s.card_uid || '--'}</td>
      <td>${s.department || '--'}</td>
      <td><span class="status-pill ${cls}">${label}</span></td>
      <td>
        <button class="action-btn" onclick="openEditModal('${s.key}')">Edit</button>
        <button class="action-btn danger" onclick="deleteStudent('${s.key}')">Delete</button>
      </td>
    </tr>`;
  }).join('');
}

function filterStudents() {
  const q = document.getElementById('studentSearch').value.toLowerCase();
  if (!q) { renderStudentsTable(); return; }
  const filtered = allStudents.filter(s =>
    (s.name || '').toLowerCase().includes(q) ||
    (s.student_id || '').toLowerCase().includes(q) ||
    (s.card_uid || '').toLowerCase().includes(q)
  );
  renderStudentsTable(filtered);
}

function isTodayPresent(cardUID) {
  if (!cardUID) return false;
  const today = getTodayStr();
  return allAttendance.some(r =>
    r.card_uid === cardUID && r.timestamp && new Date(r.timestamp).toISOString().startsWith(today)
  );
}

function getTodayStr() {
  return new Date().toISOString().split('T')[0];
}

// ── Stats
function updateStats() {
  const total = allStudents.length;
  const today = getTodayStr();
  const todayRecords = allAttendance.filter(r => r.timestamp && new Date(r.timestamp).toISOString().startsWith(today));
  const uniquePresent = new Set(todayRecords.map(r => r.card_uid)).size;
  const absent = Math.max(0, total - uniquePresent);
  const rate = total > 0 ? Math.round((uniquePresent / total) * 100) : 0;

  animateNumber('statTotal', total);
  animateNumber('statPresent', uniquePresent);
  animateNumber('statAbsent', absent);
  document.getElementById('statRate').textContent = rate + '%';
}

function animateNumber(id, target) {
  const el = document.getElementById(id);
  const start = parseInt(el.textContent) || 0;
  const diff = target - start;
  if (diff === 0) return;
  let frame = 0;
  const frames = 20;
  const timer = setInterval(() => {
    frame++;
    el.textContent = Math.round(start + (diff * frame / frames));
    if (frame >= frames) { el.textContent = target; clearInterval(timer); }
  }, 20);
}

// ── Weekly Chart (vanilla canvas)
function updateWeeklyChart() {
  const today = new Date();
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const counts = new Array(7).fill(0);
  for (let i = 0; i < 7; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() - (6 - i));
    const dateStr = d.toISOString().split('T')[0];
    const uids = new Set();
    allAttendance.forEach(r => {
      if (r.timestamp && new Date(r.timestamp).toISOString().startsWith(dateStr)) {
        uids.add(r.card_uid);
      }
    });
    counts[i] = uids.size;
  }
  const labels = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    labels.push(days[d.getDay()]);
  }
  drawBarChart('weeklyChart', labels, counts);
}

function drawBarChart(canvasId, labels, data) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const maxVal = Math.max(...data, 1);
  const barW = 28, gap = 14;
  const startX = (W - (barW + gap) * data.length) / 2;
  const bottomY = H - 30, topY = 10;
  const chartH = bottomY - topY;

  data.forEach((val, i) => {
    const x = startX + i * (barW + gap);
    const barH = (val / maxVal) * chartH;
    const y = bottomY - barH;
    const isToday = i === data.length - 1;

    // bar
    const grad = ctx.createLinearGradient(0, y, 0, bottomY);
    grad.addColorStop(0, isToday ? '#00f5a0' : '#00c3ff');
    grad.addColorStop(1, isToday ? 'rgba(0,245,160,0.2)' : 'rgba(0,195,255,0.1)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(x, y, barW, barH, [4, 4, 0, 0]);
    ctx.fill();

    // value
    if (val > 0) {
      ctx.fillStyle = '#e8edf5';
      ctx.font = '500 11px JetBrains Mono';
      ctx.textAlign = 'center';
      ctx.fillText(val, x + barW / 2, y - 4);
    }

    // label
    ctx.fillStyle = '#5a6478';
    ctx.font = '600 11px Syne';
    ctx.textAlign = 'center';
    ctx.fillText(labels[i], x + barW / 2, bottomY + 14);
  });
}

// ── Register Student
async function registerStudent() {
  const name = document.getElementById('regName').value.trim();
  const studentId = document.getElementById('regStudentId').value.trim();
  const dept = document.getElementById('regDept').value.trim();
  const email = document.getElementById('regEmail').value.trim();
  const cardUID = document.getElementById('regCardUID').value.trim().toUpperCase();
  const msgEl = document.getElementById('registerMsg');

  if (!name || !studentId || !cardUID) {
    showMsgEl(msgEl, 'error', 'Name, Student ID, and Card UID are required.');
    return;
  }

  const uidExists = allStudents.some(s => s.card_uid === cardUID);
  if (uidExists) {
    showMsgEl(msgEl, 'error', 'This Card UID is already registered to another student.');
    return;
  }

  if (!db) {
    showMsgEl(msgEl, 'error', 'Firebase not connected. Configure Firebase in Settings.');
    return;
  }

  try {
    await db.ref('students').push({
      name, student_id: studentId, department: dept, email,
      card_uid: cardUID, registered_at: Date.now()
    });
    // remove from pending if present
    await removePendingByUID(cardUID);
    showMsgEl(msgEl, 'success', `Student "${name}" registered successfully!`);
    ['regName', 'regStudentId', 'regDept', 'regEmail', 'regCardUID'].forEach(id => document.getElementById(id).value = '');
    showToast('Student registered!', 'success');
  } catch (e) {
    showMsgEl(msgEl, 'error', 'Error: ' + e.message);
  }
}

async function removePendingByUID(uid) {
  if (!db) return;
  const snap = await db.ref('pending_scans').orderByChild('card_uid').equalTo(uid).once('value');
  snap.forEach(child => child.ref.remove());
}

// ── Pending Scans
function renderPendingScans(pending) {
  const el = document.getElementById('pendingScans');
  if (!pending.length) { el.innerHTML = '<div class="empty-state">No pending scans</div>'; return; }
  el.innerHTML = pending.map(p => {
    const time = p.timestamp ? new Date(p.timestamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '--';
    return `<div class="pending-item">
      <div>
        <div class="pending-uid">${p.card_uid}</div>
        <div class="pending-time">Scanned at ${time}</div>
      </div>
      <button class="use-uid-btn" onclick="useUID('${p.card_uid}')">Use</button>
    </div>`;
  }).join('');
}

function useUID(uid) {
  document.getElementById('regCardUID').value = uid;
  showToast('UID filled: ' + uid, 'info');
}

// ── Edit Student Modal
function openEditModal(key) {
  const s = allStudents.find(x => x.key === key);
  if (!s) return;
  document.getElementById('editKey').value = key;
  document.getElementById('editName').value = s.name || '';
  document.getElementById('editStudentId').value = s.student_id || '';
  document.getElementById('editDept').value = s.department || '';
  document.getElementById('editCardUID').value = s.card_uid || '';
  document.getElementById('editModal').classList.remove('hidden');
}

async function saveEditStudent() {
  const key = document.getElementById('editKey').value;
  const name = document.getElementById('editName').value.trim();
  const studentId = document.getElementById('editStudentId').value.trim();
  const dept = document.getElementById('editDept').value.trim();
  const cardUID = document.getElementById('editCardUID').value.trim().toUpperCase();

  if (!db || !key) return;
  try {
    await db.ref('students/' + key).update({ name, student_id: studentId, department: dept, card_uid: cardUID });
    closeModal('editModal');
    showToast('Student updated!', 'success');
  } catch (e) {
    showToast('Error: ' + e.message, 'error');
  }
}

async function deleteStudent(key) {
  if (!confirm('Delete this student? Their attendance history will remain.')) return;
  if (!db) return;
  try {
    await db.ref('students/' + key).remove();
    showToast('Student deleted.', 'info');
  } catch (e) {
    showToast('Error: ' + e.message, 'error');
  }
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

// ── CSV Export
function exportCSV() {
  const rows = [['#', 'Name', 'Card UID', 'Date', 'Time', 'Status']];
  allAttendance.forEach((r, i) => {
    const ts = r.timestamp ? new Date(r.timestamp) : null;
    rows.push([
      i + 1,
      r.student_name || 'Unknown',
      r.card_uid || '',
      ts ? ts.toLocaleDateString('en-IN') : '',
      ts ? ts.toLocaleTimeString('en-IN') : '',
      r.status || 'IN'
    ]);
  });
  downloadCSV(rows, 'attendance_' + getTodayStr() + '.csv');
}

function downloadCSV(rows, filename) {
  const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  showToast('CSV downloaded!', 'success');
}

// ── Reports
function populateReportStudentSelect() {
  const sel = document.getElementById('reportStudent');
  if (!sel) return;
  const existing = sel.value;
  sel.innerHTML = '<option value="">All Students</option>';
  allStudents.forEach(s => {
    sel.innerHTML += `<option value="${s.card_uid}">${s.name} (${s.student_id})</option>`;
  });
  sel.value = existing;
}

function generateReport() {
  const from = document.getElementById('reportFrom').value;
  const to = document.getElementById('reportTo').value;
  const studentUID = document.getElementById('reportStudent').value;

  if (!from || !to) { showToast('Please select date range', 'error'); return; }

  const fromDate = new Date(from + 'T00:00:00');
  const toDate = new Date(to + 'T23:59:59');

  const filtered = allAttendance.filter(r => {
    if (!r.timestamp) return false;
    const d = new Date(r.timestamp);
    if (d < fromDate || d > toDate) return false;
    if (studentUID && r.card_uid !== studentUID) return false;
    return true;
  });

  // Calculate working days between dates
  let workingDays = 0;
  for (let d = new Date(fromDate); d <= toDate; d.setDate(d.getDate() + 1)) {
    const day = d.getDay();
    if (day !== 0 && day !== 6) workingDays++;
  }

  const studentsToReport = studentUID
    ? allStudents.filter(s => s.card_uid === studentUID)
    : allStudents;

  reportData = studentsToReport.map(s => {
    const presentDays = new Set(
      filtered
        .filter(r => r.card_uid === s.card_uid)
        .map(r => new Date(r.timestamp).toISOString().split('T')[0])
    ).size;
    const absentDays = Math.max(0, workingDays - presentDays);
    const rate = workingDays > 0 ? Math.round((presentDays / workingDays) * 100) : 0;
    return { name: s.name, student_id: s.student_id, presentDays, absentDays, rate };
  });

  const tbody = document.getElementById('reportBody');
  if (!reportData.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-row">No data found.</td></tr>';
  } else {
    tbody.innerHTML = reportData.map(r => {
      const cls = r.rate >= 75 ? 'status-present' : 'status-absent';
      return `<tr>
        <td style="font-family:var(--font);font-weight:600">${r.name}</td>
        <td>${r.student_id}</td>
        <td>${r.presentDays}</td>
        <td>${r.absentDays}</td>
        <td><span class="status-pill ${cls}">${r.rate}%</span></td>
      </tr>`;
    }).join('');
  }
  document.getElementById('reportResult').style.display = 'block';
}

function exportReportCSV() {
  const rows = [['Name', 'Student ID', 'Days Present', 'Days Absent', 'Rate']];
  reportData.forEach(r => rows.push([r.name, r.student_id, r.presentDays, r.absentDays, r.rate + '%']));
  downloadCSV(rows, 'report_' + getTodayStr() + '.csv');
}

// ── Firebase Settings
function saveFirebaseConfig() {
  const cfg = {
    apiKey: document.getElementById('cfg-apiKey').value.trim(),
    authDomain: document.getElementById('cfg-authDomain').value.trim(),
    projectId: document.getElementById('cfg-projectId').value.trim(),
    databaseURL: document.getElementById('cfg-databaseURL').value.trim(),
  };
  localStorage.setItem('rfid_firebase_config', JSON.stringify(cfg));
  FIREBASE_CONFIG = cfg;
  const ok = initFirebase(cfg);
  const msgEl = document.getElementById('configMsg');
  showMsgEl(msgEl, ok ? 'success' : 'error', ok ? 'Firebase config saved! Please login again.' : 'Failed to init Firebase.');
}

function saveSystemSettings() {
  const s = {
    instName: document.getElementById('cfg-instName').value,
    workDays: document.getElementById('cfg-workDays').value,
    refresh: document.getElementById('cfg-refresh').value
  };
  localStorage.setItem('rfid_sys_settings', JSON.stringify(s));
  showToast('Settings saved!', 'success');
}

// ── Demo Data
function loadDemoData() {
  allStudents = [
    { key: 'd1', name: 'Arjun Sharma', student_id: 'STU2024001', department: 'Computer Science', card_uid: 'A1B2C3D4' },
    { key: 'd2', name: 'Priya Patel', student_id: 'STU2024002', department: 'Electronics', card_uid: 'E5F6G7H8' },
    { key: 'd3', name: 'Rahul Verma', student_id: 'STU2024003', department: 'Mechanical', card_uid: 'I9J0K1L2' },
    { key: 'd4', name: 'Sneha Gupta', student_id: 'STU2024004', department: 'Computer Science', card_uid: 'M3N4O5P6' },
    { key: 'd5', name: 'Amit Kumar', student_id: 'STU2024005', department: 'Civil', card_uid: 'Q7R8S9T0' },
  ];
  const now = Date.now();
  allAttendance = [
    { key: 'a1', student_name: 'Arjun Sharma', card_uid: 'A1B2C3D4', timestamp: now - 600000, status: 'IN' },
    { key: 'a2', student_name: 'Priya Patel', card_uid: 'E5F6G7H8', timestamp: now - 1200000, status: 'IN' },
    { key: 'a3', student_name: 'Rahul Verma', card_uid: 'I9J0K1L2', timestamp: now - 1800000, status: 'IN' },
    { key: 'a4', student_name: 'Arjun Sharma', card_uid: 'A1B2C3D4', timestamp: now - 86400000, status: 'IN' },
    { key: 'a5', student_name: 'Priya Patel', card_uid: 'E5F6G7H8', timestamp: now - 86400000 * 2, status: 'IN' },
  ];
  renderStudentsTable();
  renderRecentScans();
  renderAttendanceTable();
  updateStats();
  updateWeeklyChart();
  showToast('Demo mode active — configure Firebase in Settings', 'info');
}

// ── Utilities
function showError(el, msg) {
  el.textContent = msg;
  el.classList.remove('hidden');
}
function showMsgEl(el, type, msg) {
  el.textContent = msg;
  el.className = type === 'success' ? 'success-msg' : 'error-msg';
}
function showToast(msg, type = 'info') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = `toast ${type}`;
  setTimeout(() => t.classList.add('hidden'), 3500);
}

// ── Init
window.addEventListener('DOMContentLoaded', () => {
  loadConfig();
  if (FIREBASE_CONFIG.apiKey) {
    initFirebase(FIREBASE_CONFIG);
  }

  // Allow Enter key on login
  document.getElementById('loginPassword').addEventListener('keydown', e => {
    if (e.key === 'Enter') loginAdmin();
  });

  // Set today's date in filter
  const today = getTodayStr();
  const filterDate = document.getElementById('filterDate');
  if (filterDate) filterDate.value = today;

  // Set default report dates
  const reportFrom = document.getElementById('reportFrom');
  const reportTo = document.getElementById('reportTo');
  if (reportFrom && reportTo) {
    const monthAgo = new Date(); monthAgo.setDate(monthAgo.getDate() - 30);
    reportFrom.value = monthAgo.toISOString().split('T')[0];
    reportTo.value = today;
  }
});
