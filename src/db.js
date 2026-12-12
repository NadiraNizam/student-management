const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('./auth');

const DEFAULT_DB_PATH = path.join(__dirname, '..', 'data', 'students.db');

const SCHEMA_SQL = `
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'staff')),
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_code TEXT NOT NULL UNIQUE COLLATE NOCASE,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    phone TEXT DEFAULT '',
    date_of_birth TEXT DEFAULT '',
    gender TEXT DEFAULT '',
    program TEXT NOT NULL,
    year_level INTEGER NOT NULL CHECK (year_level BETWEEN 1 AND 6),
    gpa REAL CHECK (gpa IS NULL OR (gpa >= 0.0 AND gpa <= 4.0)),
    enrollment_status TEXT NOT NULL DEFAULT 'Active' CHECK (enrollment_status IN ('Active', 'On Leave', 'Graduated', 'Inactive')),
    address TEXT DEFAULT '',
    guardian_name TEXT DEFAULT '',
    guardian_phone TEXT DEFAULT '',
    enrolled_date TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_students_program ON students(program);
  CREATE INDEX IF NOT EXISTS idx_students_status ON students(enrollment_status);
  CREATE INDEX IF NOT EXISTS idx_students_name ON students(last_name, first_name);
`;

const SAMPLE_STUDENTS = [
  {
    student_code: 'STU-2026-0001',
    first_name: 'Elena',
    last_name: 'Vance',
    email: 'elena.vance@university.edu',
    phone: '+1 (555) 234-8910',
    date_of_birth: '2004-03-14',
    gender: 'Female',
    program: 'Computer Science',
    year_level: 3,
    gpa: 3.88,
    enrollment_status: 'Active',
    address: '412 Oakridge Ave, Portland, OR',
    guardian_name: 'Marcus Vance',
    guardian_phone: '+1 (555) 234-1102',
    enrolled_date: '2024-09-02',
  },
  {
    student_code: 'STU-2026-0002',
    first_name: 'Liam',
    last_name: 'Patel',
    email: 'liam.patel@university.edu',
    phone: '+1 (555) 318-4421',
    date_of_birth: '2005-07-22',
    gender: 'Male',
    program: 'Data Science',
    year_level: 2,
    gpa: 3.74,
    enrollment_status: 'Active',
    address: '89 Cedar Lane, Seattle, WA',
    guardian_name: 'Priya Patel',
    guardian_phone: '+1 (555) 318-9901',
    enrolled_date: '2025-09-01',
  },
  {
    student_code: 'STU-2026-0003',
    first_name: 'Sofia',
    last_name: 'Martinez',
    email: 'sofia.martinez@university.edu',
    phone: '+1 (555) 482-7730',
    date_of_birth: '2003-11-05',
    gender: 'Female',
    program: 'Business Administration',
    year_level: 4,
    gpa: 3.92,
    enrollment_status: 'Active',
    address: '1205 Maple Dr, Austin, TX',
    guardian_name: 'Carlos Martinez',
    guardian_phone: '+1 (555) 482-0041',
    enrolled_date: '2023-09-04',
  },
  {
    student_code: 'STU-2026-0004',
    first_name: 'Noah',
    last_name: 'Kim',
    email: 'noah.kim@university.edu',
    phone: '+1 (555) 609-1284',
    date_of_birth: '2006-01-19',
    gender: 'Male',
    program: 'Electrical Engineering',
    year_level: 1,
    gpa: 3.55,
    enrollment_status: 'Active',
    address: '74 Pinehurst Blvd, San Jose, CA',
    guardian_name: 'Hannah Kim',
    guardian_phone: '+1 (555) 609-5502',
    enrolled_date: '2026-09-01',
  },
  {
    student_code: 'STU-2026-0005',
    first_name: 'Amara',
    last_name: 'Okafor',
    email: 'amara.okafor@university.edu',
    phone: '+1 (555) 741-3390',
    date_of_birth: '2002-09-28',
    gender: 'Female',
    program: 'Psychology',
    year_level: 4,
    gpa: 3.81,
    enrollment_status: 'Graduated',
    address: '301 Birch St, Chicago, IL',
    guardian_name: 'Chidi Okafor',
    guardian_phone: '+1 (555) 741-8832',
    enrolled_date: '2022-09-05',
  },
  {
    student_code: 'STU-2026-0006',
    first_name: 'Ethan',
    last_name: 'Brooks',
    email: 'ethan.brooks@university.edu',
    phone: '+1 (555) 892-6511',
    date_of_birth: '2004-06-11',
    gender: 'Male',
    program: 'Computer Science',
    year_level: 3,
    gpa: 3.18,
    enrollment_status: 'On Leave',
    address: '55 Summit Way, Denver, CO',
    guardian_name: 'Claire Brooks',
    guardian_phone: '+1 (555) 892-1190',
    enrolled_date: '2024-09-02',
  },
  {
    student_code: 'STU-2026-0007',
    first_name: 'Maya',
    last_name: 'Chen',
    email: 'maya.chen@university.edu',
    phone: '+1 (555) 915-2048',
    date_of_birth: '2005-04-30',
    gender: 'Female',
    program: 'Biology',
    year_level: 2,
    gpa: 3.95,
    enrollment_status: 'Active',
    address: '218 Willow Creek, Boston, MA',
    guardian_name: 'David Chen',
    guardian_phone: '+1 (555) 915-4410',
    enrolled_date: '2025-09-01',
  },
  {
    student_code: 'STU-2026-0008',
    first_name: 'Lucas',
    last_name: 'Silva',
    email: 'lucas.silva@university.edu',
    phone: '+1 (555) 374-9023',
    date_of_birth: '2003-12-08',
    gender: 'Male',
    program: 'Data Science',
    year_level: 4,
    gpa: 3.62,
    enrollment_status: 'Active',
    address: '940 Harbor View, Miami, FL',
    guardian_name: 'Helena Silva',
    guardian_phone: '+1 (555) 374-1029',
    enrolled_date: '2023-09-04',
  },
];

/**
 * Initialize and return a SQLite DatabaseSync connection.
 * @param {{ dbPath?: string, seed?: boolean }} [options]
 * @returns {DatabaseSync}
 */
function initDatabase(options = {}) {
  const dbPath = options.dbPath || process.env.DB_PATH || DEFAULT_DB_PATH;
  const shouldSeed = options.seed !== false;

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA_SQL);

  if (shouldSeed) {
    seedDatabase(db);
  }

  return db;
}

/**
 * Populate initial staff accounts and sample student records when tables are empty.
 * @param {DatabaseSync} db
 */
function seedDatabase(db) {
  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  let adminId = null;

  if (userCount === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (username, full_name, email, role, password_hash)
      VALUES (?, ?, ?, ?, ?)
    `);
    const adminRes = insertUser.run(
      'admin',
      'Dr. Clara Sterling',
      'admin@edupulse.edu',
      'admin',
      hashPassword('admin123')
    );
    adminId = Number(adminRes.lastInsertRowid);

    insertUser.run(
      'registrar',
      'Jordan Reyes',
      'registrar@edupulse.edu',
      'staff',
      hashPassword('staff123')
    );
  } else {
    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
    adminId = admin ? admin.id : null;
  }

  const studentCount = db.prepare('SELECT COUNT(*) AS count FROM students').get().count;
  if (studentCount === 0) {
    const insertStudent = db.prepare(`
      INSERT INTO students (
        student_code, first_name, last_name, email, phone,
        date_of_birth, gender, program, year_level, gpa,
        enrollment_status, address, guardian_name, guardian_phone,
        enrolled_date, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const s of SAMPLE_STUDENTS) {
      insertStudent.run(
        s.student_code,
        s.first_name,
        s.last_name,
        s.email,
        s.phone,
        s.date_of_birth,
        s.gender,
        s.program,
        s.year_level,
        s.gpa,
        s.enrollment_status,
        s.address,
        s.guardian_name,
        s.guardian_phone,
        s.enrolled_date,
        adminId
      );
    }
  }
}

/**
 * Generate the next unique student code in format STU-YYYY-XXXX.
 * @param {DatabaseSync} db
 * @param {number} [year]
 * @returns {string}
 */
function generateNextStudentCode(db, year = new Date().getFullYear()) {
  const prefix = `STU-${year}-`;
  const rows = db
    .prepare('SELECT student_code FROM students WHERE student_code LIKE ?')
    .all(`${prefix}%`);

  let maxSeq = 0;
  for (const row of rows) {
    const suffix = row.student_code.slice(prefix.length);
    const num = Number.parseInt(suffix, 10);
    if (Number.isFinite(num) && num > maxSeq) {
      maxSeq = num;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

module.exports = {
  initDatabase,
  seedDatabase,
  generateNextStudentCode,
  DEFAULT_DB_PATH,
};
