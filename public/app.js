const state = {
  user: null,
  currentView: 'dashboard',
  directory: {
    search: '',
    program: '',
    status: '',
    year_level: '',
    sort: 'id',
    order: 'desc',
    page: 1,
    limit: 8,
    total: 0,
    totalPages: 1,
  },
  programs: [],
};

const VIEW_META = {
  dashboard: {
    title: 'Dashboard',
    subtitle: 'Real-time overview of student enrollment and academic standing.',
  },
  register: {
    title: 'Student Registration',
    subtitle: 'Enroll a new student into the academic registry database.',
  },
  directory: {
    title: 'Student Directory',
    subtitle: 'Search, filter, update, and export enrolled student records.',
  },
};

function $(selector) {
  return document.querySelector(selector);
}

function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'success') {
  const container = $('#toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3500);
}

function setAlert(el, message, type = 'error') {
  if (!message) {
    el.className = 'form-alert hidden';
    el.textContent = '';
    return;
  }
  el.className = `form-alert ${type}`;
  el.textContent = message;
}

function clearFieldErrors(prefix) {
  document.querySelectorAll(`[data-error-for^="${prefix}-"]`).forEach((el) => {
    el.textContent = '';
  });
}

function showFieldErrors(prefix, errors) {
  clearFieldErrors(prefix);
  if (!errors) return;
  for (const [field, msg] of Object.entries(errors)) {
    const target = document.querySelector(`[data-error-for="${prefix}-${field}"]`);
    if (target) target.textContent = msg;
  }
}

async function apiFetch(url, options = {}) {
  const config = {
    credentials: 'same-origin',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    ...options,
  };

  const res = await fetch(url, config);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && state.user) {
      handleSignedOut();
    }
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.errors = data.errors || null;
    throw err;
  }
  return data;
}

function statusBadgeHtml(status) {
  const map = {
    Active: 'status-active',
    'On Leave': 'status-leave',
    Graduated: 'status-graduated',
    Inactive: 'status-inactive',
  };
  const cls = map[status] || 'status-inactive';
  return `<span class="status-badge ${cls}">${escapeHtml(status)}</span>`;
}

function formatGpa(gpa) {
  if (gpa === null || gpa === undefined || gpa === '') return '—';
  return Number(gpa).toFixed(2);
}

/* -------------------- AUTHENTICATION -------------------- */

function handleSignedIn(user) {
  state.user = user;
  $('#auth-screen').classList.add('hidden');
  $('#app-shell').classList.remove('hidden');

  $('#user-fullname').textContent = user.full_name || user.username;
  $('#user-role').textContent = user.role || 'staff';
  $('#user-avatar').textContent = (user.full_name || user.username || 'U')[0].toUpperCase();

  setDefaultDates();
  switchView('dashboard');
}

function handleSignedOut() {
  state.user = null;
  $('#app-shell').classList.add('hidden');
  $('#auth-screen').classList.remove('hidden');
  $('#login-password').value = '';
  setAlert($('#login-alert'), '');
  setAlert($('#signup-alert'), '');
}

async function checkSession() {
  try {
    const data = await apiFetch('/api/auth/me');
    handleSignedIn(data.user);
  } catch {
    handleSignedOut();
  }
}

function setupAuthHandlers() {
  // Auth tabs (Sign In / Staff Sign Up)
  document.querySelectorAll('.auth-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.authTab;
      document.querySelectorAll('.auth-tab').forEach((t) => {
        t.classList.toggle('active', t === tab);
        t.setAttribute('aria-selected', t === tab ? 'true' : 'false');
      });
      $('#login-form').classList.toggle('hidden', target !== 'login');
      $('#signup-form').classList.toggle('hidden', target !== 'signup');
      setAlert($('#login-alert'), '');
      setAlert($('#signup-alert'), '');
    });
  });

  // Demo credential chips
  document.querySelectorAll('.demo-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const loginTab = document.querySelector('.auth-tab[data-auth-tab="login"]');
      if (loginTab) loginTab.click();
      $('#login-username').value = chip.dataset.demoUser;
      $('#login-password').value = chip.dataset.demoPass;
      $('#login-username').focus();
    });
  });

  // Password show/hide toggles
  document.querySelectorAll('.toggle-password').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target);
      if (!input) return;
      const isPassword = input.type === 'password';
      input.type = isPassword ? 'text' : 'password';
      btn.textContent = isPassword ? 'Hide' : 'Show';
    });
  });

  // Login submit
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    setAlert($('#login-alert'), '');
    const btn = $('#login-submit');
    const username = $('#login-username').value.trim();
    const password = $('#login-password').value;

    if (!username || !password) {
      setAlert($('#login-alert'), 'Please enter both username/email and password.');
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Signing in...';
    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      showToast(`Signed in as ${data.user.full_name}`);
      handleSignedIn(data.user);
    } catch (err) {
      setAlert($('#login-alert'), err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In to Dashboard';
    }
  });

  // Staff signup submit
  $('#signup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    setAlert($('#signup-alert'), '');
    clearFieldErrors('signup');

    const btn = $('#signup-submit');
    const payload = {
      full_name: $('#signup-fullname').value.trim(),
      username: $('#signup-username').value.trim(),
      email: $('#signup-email').value.trim(),
      password: $('#signup-password').value,
    };

    btn.disabled = true;
    btn.textContent = 'Creating account...';
    try {
      const data = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast('Staff account created successfully.');
      handleSignedIn(data.user);
    } catch (err) {
      setAlert($('#signup-alert'), err.message);
      showFieldErrors('signup', err.errors);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create Account & Continue';
    }
  });

  // Logout
  $('#logout-btn').addEventListener('click', async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    handleSignedOut();
    showToast('You have been signed out.');
  });
}

/* -------------------- NAVIGATION -------------------- */

function switchView(viewName) {
  state.currentView = viewName;
  const meta = VIEW_META[viewName] || VIEW_META.dashboard;
  $('#page-title').textContent = meta.title;
  $('#page-subtitle').textContent = meta.subtitle;

  document.querySelectorAll('.nav-item').forEach((item) => {
    item.classList.toggle('active', item.dataset.view === viewName);
  });

  document.querySelectorAll('.view-section').forEach((sec) => {
    sec.classList.toggle('hidden', sec.id !== `view-${viewName}`);
  });

  if (viewName === 'dashboard') {
    loadDashboard();
  } else if (viewName === 'directory') {
    loadDirectory();
  } else if (viewName === 'register') {
    setAlert($('#register-alert'), '');
    clearFieldErrors('reg');
  }
}

function setupNavigation() {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  $('#topbar-register-btn').addEventListener('click', () => switchView('register'));

  document.querySelectorAll('[data-nav-shortcut]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.navShortcut));
  });
}

/* -------------------- DASHBOARD -------------------- */

async function loadDashboard() {
  try {
    const data = await apiFetch('/api/dashboard/stats');
    const s = data.summary;

    $('#kpi-total').textContent = s.total_students;
    $('#kpi-active').textContent = s.active_students;
    $('#kpi-gpa').textContent = Number(s.average_gpa || 0).toFixed(2);
    $('#kpi-other').textContent = (s.graduated_students || 0) + (s.on_leave_students || 0);
    $('#kpi-other-detail').textContent = `${s.graduated_students || 0} graduated, ${s.on_leave_students || 0} on leave`;

    updateProgramFilterOptions(data.programs || []);
    renderProgramChart(data.byProgram || [], s.total_students || 0);
    renderYearChart(data.byYear || []);
    renderRecentStudents(data.recentStudents || []);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderProgramChart(items, total) {
  const container = $('#program-chart');
  if (items.length === 0) {
    container.innerHTML = '<div class="empty-state">No program enrollment data yet.</div>';
    return;
  }

  container.innerHTML = items
    .map((item) => {
      const pct = total > 0 ? Math.round((item.count / total) * 100) : 0;
      return `
        <div class="bar-row">
          <div class="bar-meta">
            <span class="bar-label">${escapeHtml(item.program)}</span>
            <span class="bar-count">${item.count} (${pct}%)</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width: ${pct}%"></div>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderYearChart(items) {
  const container = $('#year-chart');
  const counts = new Map(items.map((i) => [Number(i.year_level), Number(i.count)]));
  const years = [1, 2, 3, 4];
  if (counts.has(5)) years.push(5);
  if (counts.has(6)) years.push(6);

  const maxCount = Math.max(1, ...years.map((y) => counts.get(y) || 0));

  container.innerHTML = years
    .map((year) => {
      const count = counts.get(year) || 0;
      const heightPct = Math.round((count / maxCount) * 100);
      return `
        <div class="year-col">
          <span class="year-count">${count}</span>
          <div class="year-bar-wrap">
            <div class="year-bar" style="height: ${heightPct}%"></div>
          </div>
          <span class="year-label">Yr ${year}</span>
        </div>
      `;
    })
    .join('');
}

function renderRecentStudents(students) {
  const tbody = $('#recent-students-body');
  if (students.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-state">No students registered yet.</td></tr>';
    return;
  }

  tbody.innerHTML = students
    .map(
      (s) => `
      <tr>
        <td><span class="code-pill">${escapeHtml(s.student_code)}</span></td>
        <td>
          <div class="student-cell">
            <span class="student-name">${escapeHtml(s.first_name)} ${escapeHtml(s.last_name)}</span>
            <span class="student-email">${escapeHtml(s.email)}</span>
          </div>
        </td>
        <td>${escapeHtml(s.program)}</td>
        <td>Year ${escapeHtml(s.year_level)}</td>
        <td>${formatGpa(s.gpa)}</td>
        <td>${statusBadgeHtml(s.enrollment_status)}</td>
        <td class="text-right">
          <button type="button" class="btn btn-secondary btn-sm" data-open-student="${s.id}">Manage</button>
        </td>
      </tr>
    `
    )
    .join('');
}

/* -------------------- REGISTRATION FORM -------------------- */

function setDefaultDates() {
  const enrolledInput = $('#reg-enrolled-date');
  if (enrolledInput && !enrolledInput.value) {
    enrolledInput.value = new Date().toISOString().slice(0, 10);
  }
}

function setupRegistrationForm() {
  const form = $('#student-register-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    setAlert($('#register-alert'), '');
    clearFieldErrors('reg');

    const formData = new FormData(form);
    const payload = Object.fromEntries(formData.entries());
    const btn = $('#register-submit-btn');

    btn.disabled = true;
    btn.textContent = 'Registering...';
    try {
      const data = await apiFetch('/api/students', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const st = data.student;
      form.reset();
      setDefaultDates();
      setAlert(
        $('#register-alert'),
        `Registered ${st.first_name} ${st.last_name} (${st.student_code}) in ${st.program}.`,
        'success'
      );
      showToast(`Student ${st.student_code} registered.`);
    } catch (err) {
      setAlert($('#register-alert'), err.message, 'error');
      showFieldErrors('reg', err.errors);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Register Student';
    }
  });
}

/* -------------------- DIRECTORY -------------------- */

function updateProgramFilterOptions(programs) {
  const select = $('#dir-program');
  const current = select.value;
  const merged = Array.from(new Set([...state.programs, ...programs])).sort();
  state.programs = merged;

  select.innerHTML = '<option value="">All Programs</option>';
  for (const prog of merged) {
    const opt = document.createElement('option');
    opt.value = prog;
    opt.textContent = prog;
    select.appendChild(opt);
  }
  if (merged.includes(current)) {
    select.value = current;
  }
}

function buildDirectoryParams(includePaging = true) {
  const d = state.directory;
  const params = new URLSearchParams();
  if (d.search) params.set('search', d.search);
  if (d.program) params.set('program', d.program);
  if (d.status) params.set('status', d.status);
  if (d.year_level) params.set('year_level', d.year_level);
  if (includePaging) {
    params.set('sort', d.sort);
    params.set('order', d.order);
    params.set('page', String(d.page));
    params.set('limit', String(d.limit));
  }
  return params.toString();
}

async function loadDirectory() {
  try {
    const query = buildDirectoryParams(true);
    const data = await apiFetch(`/api/students?${query}`);
    state.directory.total = data.total;
    state.directory.totalPages = data.totalPages;
    state.directory.page = data.page;

    const programsOnPage = data.students.map((s) => s.program);
    if (programsOnPage.length > 0) {
      updateProgramFilterOptions(programsOnPage);
    }

    renderDirectoryTable(data.students);
    $('#dir-summary').textContent = `Showing ${data.students.length} of ${data.total} student${data.total === 1 ? '' : 's'}`;
    $('#page-indicator').textContent = `Page ${data.page} of ${data.totalPages}`;
    $('#prev-page-btn').disabled = data.page <= 1;
    $('#next-page-btn').disabled = data.page >= data.totalPages;
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderDirectoryTable(students) {
  const tbody = $('#directory-body');
  if (students.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty-state">No matching students found. Try adjusting your search or filters.</td></tr>';
    return;
  }

  tbody.innerHTML = students
    .map(
      (s) => `
      <tr>
        <td><span class="code-pill">${escapeHtml(s.student_code)}</span></td>
        <td>
          <div class="student-cell">
            <span class="student-name">${escapeHtml(s.first_name)} ${escapeHtml(s.last_name)}</span>
            <span class="student-email">${escapeHtml(s.email)}</span>
          </div>
        </td>
        <td>${escapeHtml(s.program)}</td>
        <td>Year ${escapeHtml(s.year_level)}</td>
        <td>${formatGpa(s.gpa)}</td>
        <td>${statusBadgeHtml(s.enrollment_status)}</td>
        <td>${escapeHtml(s.enrolled_date)}</td>
        <td class="text-right">
          <button type="button" class="btn btn-secondary btn-sm" data-open-student="${s.id}">Edit</button>
        </td>
      </tr>
    `
    )
    .join('');
}

function setupDirectoryHandlers() {
  let searchTimer = null;
  $('#dir-search').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.directory.search = e.target.value.trim();
      state.directory.page = 1;
      loadDirectory();
    }, 220);
  });

  $('#dir-program').addEventListener('change', (e) => {
    state.directory.program = e.target.value;
    state.directory.page = 1;
    loadDirectory();
  });

  $('#dir-status').addEventListener('change', (e) => {
    state.directory.status = e.target.value;
    state.directory.page = 1;
    loadDirectory();
  });

  $('#dir-year').addEventListener('change', (e) => {
    state.directory.year_level = e.target.value;
    state.directory.page = 1;
    loadDirectory();
  });

  document.querySelectorAll('th.sortable').forEach((th) => {
    th.addEventListener('click', () => {
      const col = th.dataset.sort;
      if (state.directory.sort === col) {
        state.directory.order = state.directory.order === 'asc' ? 'desc' : 'asc';
      } else {
        state.directory.sort = col;
        state.directory.order = 'asc';
      }
      state.directory.page = 1;
      loadDirectory();
    });
  });

  $('#prev-page-btn').addEventListener('click', () => {
    if (state.directory.page > 1) {
      state.directory.page -= 1;
      loadDirectory();
    }
  });

  $('#next-page-btn').addEventListener('click', () => {
    if (state.directory.page < state.directory.totalPages) {
      state.directory.page += 1;
      loadDirectory();
    }
  });

  $('#export-csv-btn').addEventListener('click', () => {
    const query = buildDirectoryParams(false);
    window.location.href = `/api/students/export/csv${query ? `?${query}` : ''}`;
  });

  // Event delegation for opening student modal from both Dashboard and Directory
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open-student]');
    if (btn) {
      openStudentModal(btn.dataset.openStudent);
    }
  });
}

/* -------------------- STUDENT DETAIL / EDIT MODAL -------------------- */

async function openStudentModal(studentId) {
  setAlert($('#modal-alert'), '');
  try {
    const data = await apiFetch(`/api/students/${studentId}`);
    const s = data.student;

    $('#edit-id').value = s.id;
    $('#modal-title').textContent = `${s.first_name} ${s.last_name}`;
    $('#modal-subtitle').textContent = `Student ID: ${s.student_code} • Enrolled ${s.enrolled_date}`;

    $('#edit-student-code').value = s.student_code || '';
    $('#edit-status').value = s.enrollment_status || 'Active';
    $('#edit-first-name').value = s.first_name || '';
    $('#edit-last-name').value = s.last_name || '';
    $('#edit-email').value = s.email || '';
    $('#edit-phone').value = s.phone || '';
    $('#edit-program').value = s.program || '';
    $('#edit-year').value = String(s.year_level || 1);
    $('#edit-gpa').value = s.gpa !== null && s.gpa !== undefined ? s.gpa : '';
    $('#edit-enrolled-date').value = s.enrolled_date || '';
    $('#edit-dob').value = s.date_of_birth || '';
    $('#edit-gender').value = s.gender || '';
    $('#edit-address').value = s.address || '';
    $('#edit-guardian-name').value = s.guardian_name || '';
    $('#edit-guardian-phone').value = s.guardian_phone || '';

    $('#student-modal').classList.remove('hidden');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function closeStudentModal() {
  $('#student-modal').classList.add('hidden');
}

function setupModalHandlers() {
  $('#modal-close-btn').addEventListener('click', closeStudentModal);
  $('#modal-cancel-btn').addEventListener('click', closeStudentModal);

  $('#student-modal').addEventListener('click', (e) => {
    if (e.target === $('#student-modal')) {
      closeStudentModal();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#student-modal').classList.contains('hidden')) {
      closeStudentModal();
    }
  });

  $('#student-edit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    setAlert($('#modal-alert'), '');
    const id = $('#edit-id').value;
    const formData = new FormData(e.target);
    const payload = Object.fromEntries(formData.entries());
    const saveBtn = $('#modal-save-btn');

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';
    try {
      const data = await apiFetch(`/api/students/${id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      closeStudentModal();
      showToast(`Updated ${data.student.first_name} ${data.student.last_name}.`);
      if (state.currentView === 'dashboard') loadDashboard();
      if (state.currentView === 'directory') loadDirectory();
    } catch (err) {
      setAlert($('#modal-alert'), err.message, 'error');
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Changes';
    }
  });

  $('#modal-delete-btn').addEventListener('click', async () => {
    const id = $('#edit-id').value;
    const name = $('#modal-title').textContent;
    if (!window.confirm(`Permanently delete student record for ${name}?`)) {
      return;
    }

    try {
      await apiFetch(`/api/students/${id}`, { method: 'DELETE' });
      closeStudentModal();
      showToast(`Deleted student record for ${name}.`);
      if (state.currentView === 'dashboard') loadDashboard();
      if (state.currentView === 'directory') loadDirectory();
    } catch (err) {
      setAlert($('#modal-alert'), err.message, 'error');
    }
  });
}

/* -------------------- BOOTSTRAP -------------------- */

document.addEventListener('DOMContentLoaded', () => {
  setupAuthHandlers();
  setupNavigation();
  setupRegistrationForm();
  setupDirectoryHandlers();
  setupModalHandlers();
  checkSession();
});
