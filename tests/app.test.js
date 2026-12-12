const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { initDatabase } = require('../src/db');
const { createApp } = require('../src/server');

async function startTestServer() {
  const db = initDatabase({ dbPath: ':memory:', seed: true });
  const server = createApp(db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    db,
    server,
    baseUrl,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}

function extractSessionCookie(res) {
  const setCookie = res.headers.get('set-cookie');
  if (!setCookie) return '';
  return setCookie.split(';')[0];
}

test('Static frontend assets are served and protected routes require auth', async () => {
  const ctx = await startTestServer();
  try {
    const htmlRes = await fetch(`${ctx.baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /EduPulse SMS/);

    const cssRes = await fetch(`${ctx.baseUrl}/styles.css`);
    assert.equal(cssRes.status, 200);

    const jsRes = await fetch(`${ctx.baseUrl}/app.js`);
    assert.equal(jsRes.status, 200);

    const meRes = await fetch(`${ctx.baseUrl}/api/auth/me`);
    assert.equal(meRes.status, 401);

    const studentsRes = await fetch(`${ctx.baseUrl}/api/students`);
    assert.equal(studentsRes.status, 401);

    const statsRes = await fetch(`${ctx.baseUrl}/api/dashboard/stats`);
    assert.equal(statsRes.status, 401);
  } finally {
    await ctx.close();
  }
});

test('Authentication flow: login, session check, staff signup, and logout', async () => {
  const ctx = await startTestServer();
  try {
    // Invalid login
    const badLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'wrongpassword' }),
    });
    assert.equal(badLogin.status, 401);

    // Valid admin login
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    assert.equal(loginData.user.username, 'admin');
    assert.equal(loginData.user.role, 'admin');

    const cookie = extractSessionCookie(loginRes);
    assert.ok(cookie.startsWith('sms_session='));

    // Session verification
    const meRes = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Cookie: cookie },
    });
    assert.equal(meRes.status, 200);
    const meData = await meRes.json();
    assert.equal(meData.user.username, 'admin');

    // Logout invalidates session
    const logoutRes = await fetch(`${ctx.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Cookie: cookie },
    });
    assert.equal(afterLogout.status, 401);

    // Staff signup
    const signupRes = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Morgan Ellis',
        username: 'mellis',
        email: 'mellis@edupulse.edu',
        password: 'password123',
      }),
    });
    assert.equal(signupRes.status, 201);
    const signupData = await signupRes.json();
    assert.equal(signupData.user.role, 'staff');

    // Duplicate username returns 409
    const dupRes = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Morgan Duplicate',
        username: 'mellis',
        email: 'other@edupulse.edu',
        password: 'password123',
      }),
    });
    assert.equal(dupRes.status, 409);
  } finally {
    await ctx.close();
  }
});

test('Student CRUD, dashboard stats, filtering, and CSV export', async () => {
  const ctx = await startTestServer();
  try {
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    });
    const cookie = extractSessionCookie(loginRes);

    // Initial dashboard stats (8 seeded students)
    const statsRes = await fetch(`${ctx.baseUrl}/api/dashboard/stats`, {
      headers: { Cookie: cookie },
    });
    assert.equal(statsRes.status, 200);
    const stats = await statsRes.json();
    assert.equal(stats.summary.total_students, 8);
    assert.equal(stats.summary.active_students, 6);
    assert.equal(stats.summary.graduated_students, 1);
    assert.equal(stats.summary.on_leave_students, 1);

    // Validation error on missing required fields
    const invalidCreate = await fetch(`${ctx.baseUrl}/api/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ first_name: '', email: 'not-an-email' }),
    });
    assert.equal(invalidCreate.status, 400);

    // Create student with auto-generated student_code
    const createRes = await fetch(`${ctx.baseUrl}/api/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        first_name: 'Aria',
        last_name: 'Thompson',
        email: 'aria.thompson@university.edu',
        phone: '+1 555 201 9988',
        program: 'Computer Science',
        year_level: 2,
        gpa: 3.91,
        enrollment_status: 'Active',
        enrolled_date: '2026-09-01',
        guardian_name: '=SUM(1,1)',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()).student;
    assert.match(created.student_code, /^STU-\d{4}-\d{4}$/);
    assert.equal(created.first_name, 'Aria');

    // Duplicate email rejected
    const dupEmailRes = await fetch(`${ctx.baseUrl}/api/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        first_name: 'Aria2',
        last_name: 'Thompson',
        email: 'aria.thompson@university.edu',
        program: 'Computer Science',
        year_level: 2,
        enrolled_date: '2026-09-01',
      }),
    });
    assert.equal(dupEmailRes.status, 409);

    // Search & filter
    const searchRes = await fetch(
      `${ctx.baseUrl}/api/students?search=Aria&program=Computer%20Science`,
      { headers: { Cookie: cookie } }
    );
    assert.equal(searchRes.status, 200);
    const searchData = await searchRes.json();
    assert.equal(searchData.total, 1);
    assert.equal(searchData.students[0].id, created.id);

    // Update student
    const updateRes = await fetch(`${ctx.baseUrl}/api/students/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        year_level: 3,
        gpa: 3.96,
        enrollment_status: 'Active',
      }),
    });
    assert.equal(updateRes.status, 200);
    const updated = (await updateRes.json()).student;
    assert.equal(updated.year_level, 3);
    assert.equal(updated.gpa, 3.96);

    // CSV export escapes formula prefixes
    const csvRes = await fetch(`${ctx.baseUrl}/api/students/export/csv?search=Aria`, {
      headers: { Cookie: cookie },
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.match(csvText, /'=SUM\(1,1\)/);

    // Delete student
    const deleteRes = await fetch(`${ctx.baseUrl}/api/students/${created.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(deleteRes.status, 200);

    // Verify deleted
    const getDeletedRes = await fetch(`${ctx.baseUrl}/api/students/${created.id}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(getDeletedRes.status, 404);
  } finally {
    await ctx.close();
  }
});
