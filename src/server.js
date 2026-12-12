const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const { initDatabase, generateNextStudentCode } = require('./db');
const {
  hashPassword,
  verifyPassword,
  createSessionToken,
  hashToken,
  parseCookies,
} = require('./auth');
const {
  validateStaffSignup,
  validateStudentPayload,
  escapeCsvCell,
} = require('./validators');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const SESSION_COOKIE_NAME = 'sms_session';
const SESSION_TTL_HOURS = 24;
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const ALLOWED_SORT_COLUMNS = {
  student_code: 'student_code',
  first_name: 'first_name',
  last_name: 'last_name',
  program: 'program',
  year_level: 'year_level',
  gpa: 'gpa',
  enrollment_status: 'enrollment_status',
  enrolled_date: 'enrolled_date',
  created_at: 'created_at',
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        const err = new Error('Payload too large');
        err.statusCode = 413;
        req.destroy(err);
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Invalid JSON payload');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function buildCookieHeader(value, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  return parts.join('; ');
}

function getAuthenticatedUser(req, db) {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.email, u.role, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash);

  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }

  return {
    id: row.id,
    username: row.username,
    full_name: row.full_name,
    email: row.email,
    role: row.role,
    tokenHash,
  };
}

function createSessionForUser(db, userId) {
  db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run();
  const { token, tokenHash } = createSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    tokenHash,
    userId,
    expiresAt
  );
  return { token, maxAgeSeconds: SESSION_TTL_HOURS * 3600 };
}

function buildStudentFilterQuery(searchParams) {
  const conditions = [];
  const params = [];

  const search = (searchParams.get('search') || '').trim();
  if (search) {
    const like = `%${search}%`;
    conditions.push(
      '(student_code LIKE ? OR first_name LIKE ? OR last_name LIKE ? OR (first_name || \' \' || last_name) LIKE ? OR email LIKE ? OR program LIKE ?)'
    );
    params.push(like, like, like, like, like, like);
  }

  const program = (searchParams.get('program') || '').trim();
  if (program) {
    conditions.push('program = ?');
    params.push(program);
  }

  const status = (searchParams.get('status') || '').trim();
  if (status) {
    conditions.push('enrollment_status = ?');
    params.push(status);
  }

  const yearLevelRaw = (searchParams.get('year_level') || '').trim();
  if (yearLevelRaw) {
    const yearLevel = Number.parseInt(yearLevelRaw, 10);
    if (Number.isInteger(yearLevel)) {
      conditions.push('year_level = ?');
      params.push(yearLevel);
    }
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereClause, params };
}

function handleSqliteConstraintError(err, res) {
  const msg = String(err?.message || '');
  if (msg.includes('UNIQUE constraint failed')) {
    if (msg.includes('students.email')) {
      return sendJson(res, 409, {
        error: 'A student with this email address is already registered.',
        errors: { email: 'Email address already exists.' },
      });
    }
    if (msg.includes('students.student_code')) {
      return sendJson(res, 409, {
        error: 'This Student ID is already assigned.',
        errors: { student_code: 'Student ID already exists.' },
      });
    }
    if (msg.includes('users.username')) {
      return sendJson(res, 409, {
        error: 'Username is already taken.',
        errors: { username: 'Username already exists.' },
      });
    }
    if (msg.includes('users.email')) {
      return sendJson(res, 409, {
        error: 'An account with this email already exists.',
        errors: { email: 'Email already exists.' },
      });
    }
    return sendJson(res, 409, { error: 'Duplicate record conflict.' });
  }
  return false;
}

function serveStaticFile(reqPath, res) {
  let relativePath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  if (!path.extname(relativePath) && !relativePath.startsWith('api/')) {
    relativePath = 'index.html';
  }
  const safePath = path.normalize(relativePath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.resolve(PUBLIC_DIR, safePath);

  if (!fullPath.startsWith(path.resolve(PUBLIC_DIR))) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    res.end(content);
  });
}

/**
 * Create the HTTP server wired to the provided SQLite database instance.
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {http.Server}
 */
function createApp(db) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method || 'GET';

    try {
      // Health check
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { status: 'ok' });
      }

      // Auth: Login
      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const identifier = typeof body.username === 'string' ? body.username.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';

        if (!identifier || !password) {
          return sendJson(res, 400, { error: 'Username/email and password are required.' });
        }

        const user = db
          .prepare('SELECT * FROM users WHERE username = ? OR email = ? LIMIT 1')
          .get(identifier, identifier.toLowerCase());

        if (!user || !verifyPassword(password, user.password_hash)) {
          return sendJson(res, 401, { error: 'Invalid username or password.' });
        }

        const { token, maxAgeSeconds } = createSessionForUser(db, user.id);
        return sendJson(
          res,
          200,
          {
            user: {
              id: user.id,
              username: user.username,
              full_name: user.full_name,
              email: user.email,
              role: user.role,
            },
          },
          { 'Set-Cookie': buildCookieHeader(token, maxAgeSeconds) }
        );
      }

      // Auth: Staff signup
      if (method === 'POST' && pathname === '/api/auth/register') {
        const body = await readJsonBody(req);
        const validation = validateStaffSignup(body);
        if (!validation.valid) {
          return sendJson(res, 400, {
            error: 'Please check the highlighted fields.',
            errors: validation.errors,
          });
        }

        const { username, full_name, email, password } = validation.data;
        const passwordHash = hashPassword(password);

        try {
          const result = db
            .prepare(
              `INSERT INTO users (username, full_name, email, role, password_hash)
               VALUES (?, ?, ?, 'staff', ?)`
            )
            .run(username, full_name, email, passwordHash);

          const userId = Number(result.lastInsertRowid);
          const { token, maxAgeSeconds } = createSessionForUser(db, userId);

          return sendJson(
            res,
            201,
            {
              user: { id: userId, username, full_name, email, role: 'staff' },
            },
            { 'Set-Cookie': buildCookieHeader(token, maxAgeSeconds) }
          );
        } catch (err) {
          if (handleSqliteConstraintError(err, res) !== false) return;
          throw err;
        }
      }

      // Auth: Logout
      if (method === 'POST' && pathname === '/api/auth/logout') {
        const cookies = parseCookies(req.headers.cookie);
        const rawToken = cookies[SESSION_COOKIE_NAME];
        if (rawToken) {
          db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
        }
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': buildCookieHeader('', 0) }
        );
      }

      // Auth: Current session user
      if (method === 'GET' && pathname === '/api/auth/me') {
        const user = getAuthenticatedUser(req, db);
        if (!user) {
          return sendJson(res, 401, { error: 'Authentication required.' });
        }
        return sendJson(res, 200, {
          user: {
            id: user.id,
            username: user.username,
            full_name: user.full_name,
            email: user.email,
            role: user.role,
          },
        });
      }

      // Protected API routes
      if (pathname.startsWith('/api/')) {
        const user = getAuthenticatedUser(req, db);
        if (!user) {
          return sendJson(res, 401, { error: 'Authentication required.' });
        }

        // Dashboard statistics
        if (method === 'GET' && pathname === '/api/dashboard/stats') {
          const summary = db
            .prepare(
              `SELECT
                COUNT(*) AS total_students,
                SUM(CASE WHEN enrollment_status = 'Active' THEN 1 ELSE 0 END) AS active_students,
                SUM(CASE WHEN enrollment_status = 'On Leave' THEN 1 ELSE 0 END) AS on_leave_students,
                SUM(CASE WHEN enrollment_status = 'Graduated' THEN 1 ELSE 0 END) AS graduated_students,
                SUM(CASE WHEN enrollment_status = 'Inactive' THEN 1 ELSE 0 END) AS inactive_students,
                ROUND(AVG(gpa), 2) AS average_gpa
              FROM students`
            )
            .get();

          const byProgram = db
            .prepare(
              `SELECT program, COUNT(*) AS count
               FROM students
               GROUP BY program
               ORDER BY count DESC, program ASC`
            )
            .all();

          const byYear = db
            .prepare(
              `SELECT year_level, COUNT(*) AS count
               FROM students
               GROUP BY year_level
               ORDER BY year_level ASC`
            )
            .all();

          const recentStudents = db
            .prepare(
              `SELECT id, student_code, first_name, last_name, email, program, year_level, gpa, enrollment_status, enrolled_date, created_at
               FROM students
               ORDER BY id DESC
               LIMIT 6`
            )
            .all();

          const programsList = db
            .prepare('SELECT DISTINCT program FROM students ORDER BY program ASC')
            .all()
            .map((r) => r.program);

          return sendJson(res, 200, {
            summary: {
              total_students: summary.total_students || 0,
              active_students: summary.active_students || 0,
              on_leave_students: summary.on_leave_students || 0,
              graduated_students: summary.graduated_students || 0,
              inactive_students: summary.inactive_students || 0,
              average_gpa: summary.average_gpa ?? 0,
            },
            byProgram,
            byYear,
            recentStudents,
            programs: programsList,
          });
        }

        // CSV Export
        if (method === 'GET' && pathname === '/api/students/export/csv') {
          const { whereClause, params } = buildStudentFilterQuery(url.searchParams);
          const rows = db
            .prepare(
              `SELECT student_code, first_name, last_name, email, phone, date_of_birth, gender,
                      program, year_level, gpa, enrollment_status, enrolled_date, address, guardian_name, guardian_phone
               FROM students ${whereClause}
               ORDER BY id DESC`
            )
            .all(...params);

          const headers = [
            'Student ID',
            'First Name',
            'Last Name',
            'Email',
            'Phone',
            'Date of Birth',
            'Gender',
            'Program',
            'Year Level',
            'GPA',
            'Status',
            'Enrolled Date',
            'Address',
            'Guardian Name',
            'Guardian Phone',
          ];

          const lines = [headers.map(escapeCsvCell).join(',')];
          for (const r of rows) {
            lines.push(
              [
                r.student_code,
                r.first_name,
                r.last_name,
                r.email,
                r.phone,
                r.date_of_birth,
                r.gender,
                r.program,
                r.year_level,
                r.gpa ?? '',
                r.enrollment_status,
                r.enrolled_date,
                r.address,
                r.guardian_name,
                r.guardian_phone,
              ]
                .map(escapeCsvCell)
                .join(',')
            );
          }

          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="students.csv"',
            'Cache-Control': 'no-store',
          });
          res.end(lines.join('\r\n'));
          return;
        }

        // List students with filtering, sorting, and pagination
        if (method === 'GET' && pathname === '/api/students') {
          const { whereClause, params } = buildStudentFilterQuery(url.searchParams);
          const sortKey = ALLOWED_SORT_COLUMNS[url.searchParams.get('sort')] || 'id';
          const order = url.searchParams.get('order') === 'asc' ? 'ASC' : 'DESC';

          const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
          const limit = Math.min(
            100,
            Math.max(1, Number.parseInt(url.searchParams.get('limit') || '10', 10) || 10)
          );
          const offset = (page - 1) * limit;

          const totalRow = db
            .prepare(`SELECT COUNT(*) AS count FROM students ${whereClause}`)
            .get(...params);
          const total = totalRow ? totalRow.count : 0;

          const students = db
            .prepare(
              `SELECT * FROM students ${whereClause}
               ORDER BY ${sortKey} ${order}, id DESC
               LIMIT ? OFFSET ?`
            )
            .all(...params, limit, offset);

          return sendJson(res, 200, {
            students,
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
          });
        }

        // Create student
        if (method === 'POST' && pathname === '/api/students') {
          const body = await readJsonBody(req);
          const validation = validateStudentPayload(body, { isUpdate: false });
          if (!validation.valid) {
            return sendJson(res, 400, {
              error: 'Please correct the highlighted student fields.',
              errors: validation.errors,
            });
          }

          const d = validation.data;
          const studentCode = d.student_code || generateNextStudentCode(db);

          try {
            const result = db
              .prepare(
                `INSERT INTO students (
                  student_code, first_name, last_name, email, phone,
                  date_of_birth, gender, program, year_level, gpa,
                  enrollment_status, address, guardian_name, guardian_phone,
                  enrolled_date, created_by
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                studentCode,
                d.first_name,
                d.last_name,
                d.email,
                d.phone,
                d.date_of_birth,
                d.gender,
                d.program,
                d.year_level,
                d.gpa,
                d.enrollment_status,
                d.address,
                d.guardian_name,
                d.guardian_phone,
                d.enrolled_date,
                user.id
              );

            const created = db
              .prepare('SELECT * FROM students WHERE id = ?')
              .get(Number(result.lastInsertRowid));

            return sendJson(res, 201, { student: created });
          } catch (err) {
            if (handleSqliteConstraintError(err, res) !== false) return;
            throw err;
          }
        }

        // Single student routes (/api/students/:id)
        const studentMatch = pathname.match(/^\/api\/students\/(\d+)$/);
        if (studentMatch) {
          const studentId = Number.parseInt(studentMatch[1], 10);

          if (method === 'GET') {
            const student = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
            if (!student) {
              return sendJson(res, 404, { error: 'Student record not found.' });
            }
            return sendJson(res, 200, { student });
          }

          if (method === 'PUT') {
            const existing = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
            if (!existing) {
              return sendJson(res, 404, { error: 'Student record not found.' });
            }

            const body = await readJsonBody(req);
            const validation = validateStudentPayload(
              { ...existing, ...body },
              { isUpdate: true }
            );
            if (!validation.valid) {
              return sendJson(res, 400, {
                error: 'Please correct the highlighted student fields.',
                errors: validation.errors,
              });
            }

            const d = validation.data;
            try {
              db.prepare(
                `UPDATE students SET
                  student_code = ?,
                  first_name = ?,
                  last_name = ?,
                  email = ?,
                  phone = ?,
                  date_of_birth = ?,
                  gender = ?,
                  program = ?,
                  year_level = ?,
                  gpa = ?,
                  enrollment_status = ?,
                  address = ?,
                  guardian_name = ?,
                  guardian_phone = ?,
                  enrolled_date = ?,
                  updated_at = datetime('now')
                 WHERE id = ?`
              ).run(
                d.student_code,
                d.first_name,
                d.last_name,
                d.email,
                d.phone,
                d.date_of_birth,
                d.gender,
                d.program,
                d.year_level,
                d.gpa,
                d.enrollment_status,
                d.address,
                d.guardian_name,
                d.guardian_phone,
                d.enrolled_date,
                studentId
              );

              const updated = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
              return sendJson(res, 200, { student: updated });
            } catch (err) {
              if (handleSqliteConstraintError(err, res) !== false) return;
              throw err;
            }
          }

          if (method === 'DELETE') {
            const result = db.prepare('DELETE FROM students WHERE id = ?').run(studentId);
            if (result.changes === 0) {
              return sendJson(res, 404, { error: 'Student record not found.' });
            }
            return sendJson(res, 200, { deleted: true, id: studentId });
          }
        }

        return sendJson(res, 404, { error: 'API endpoint not found.' });
      }

      // Static frontend files
      if (method === 'GET' || method === 'HEAD') {
        return serveStaticFile(pathname, res);
      }

      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method not allowed');
    } catch (err) {
      if (err && err.statusCode) {
        return sendJson(res, err.statusCode, { error: err.message });
      }
      console.error('Unhandled server error:', err);
      return sendJson(res, 500, { error: 'Internal server error.' });
    }
  });
}

if (require.main === module) {
  const port = Number.parseInt(process.env.PORT || '3000', 10);
  const host = process.env.HOST || '127.0.0.1';
  const db = initDatabase();
  const server = createApp(db);

  server.listen(port, host, () => {
    console.log(`EduPulse Student Management System running at http://${host}:${port}`);
  });
}

module.exports = { createApp };
