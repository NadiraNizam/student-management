const VALID_STATUSES = new Set(['Active', 'On Leave', 'Graduated', 'Inactive']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;

function cleanStr(val) {
  return typeof val === 'string' ? val.trim() : '';
}

/**
 * Validate staff account signup payload.
 */
function validateStaffSignup(body) {
  const errors = {};
  const username = cleanStr(body?.username);
  const full_name = cleanStr(body?.full_name);
  const email = cleanStr(body?.email).toLowerCase();
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!USERNAME_RE.test(username)) {
    errors.username = 'Username must be 3-32 characters (letters, numbers, ., _, -).';
  }
  if (full_name.length < 2 || full_name.length > 100) {
    errors.full_name = 'Full name must be between 2 and 100 characters.';
  }
  if (!EMAIL_RE.test(email)) {
    errors.email = 'Please enter a valid email address.';
  }
  if (password.length < 6 || password.length > 128) {
    errors.password = 'Password must be at least 6 characters.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    data: { username, full_name, email, password },
  };
}

/**
 * Validate student create/update payload.
 * @param {object} body
 * @param {{ isUpdate?: boolean }} [options]
 */
function validateStudentPayload(body, options = {}) {
  const errors = {};
  const first_name = cleanStr(body?.first_name);
  const last_name = cleanStr(body?.last_name);
  const email = cleanStr(body?.email).toLowerCase();
  const student_code = cleanStr(body?.student_code).toUpperCase();
  const phone = cleanStr(body?.phone);
  const date_of_birth = cleanStr(body?.date_of_birth);
  const gender = cleanStr(body?.gender);
  const program = cleanStr(body?.program);
  const address = cleanStr(body?.address);
  const guardian_name = cleanStr(body?.guardian_name);
  const guardian_phone = cleanStr(body?.guardian_phone);
  const enrollment_status = cleanStr(body?.enrollment_status) || 'Active';
  const enrolled_date = cleanStr(body?.enrolled_date) || new Date().toISOString().slice(0, 10);

  if (first_name.length < 1 || first_name.length > 80) {
    errors.first_name = 'First name is required (max 80 characters).';
  }
  if (last_name.length < 1 || last_name.length > 80) {
    errors.last_name = 'Last name is required (max 80 characters).';
  }
  if (!EMAIL_RE.test(email)) {
    errors.email = 'A valid student email address is required.';
  }
  if (student_code && !/^[A-Z0-9-]{3,32}$/.test(student_code)) {
    errors.student_code = 'Student ID must be 3-32 characters (letters, numbers, hyphens).';
  }
  if (options.isUpdate && !student_code) {
    errors.student_code = 'Student ID is required.';
  }
  if (program.length < 2 || program.length > 100) {
    errors.program = 'Academic program is required.';
  }

  const year_level = Number.parseInt(body?.year_level, 10);
  if (!Number.isInteger(year_level) || year_level < 1 || year_level > 6) {
    errors.year_level = 'Year level must be an integer between 1 and 6.';
  }

  let gpa = null;
  if (body?.gpa !== '' && body?.gpa !== null && body?.gpa !== undefined) {
    const parsedGpa = Number(body.gpa);
    if (!Number.isFinite(parsedGpa) || parsedGpa < 0 || parsedGpa > 4.0) {
      errors.gpa = 'GPA must be a number between 0.00 and 4.00.';
    } else {
      gpa = Math.round(parsedGpa * 100) / 100;
    }
  }

  if (!VALID_STATUSES.has(enrollment_status)) {
    errors.enrollment_status = 'Invalid enrollment status.';
  }

  if (date_of_birth && !DATE_RE.test(date_of_birth)) {
    errors.date_of_birth = 'Date of birth must be YYYY-MM-DD.';
  }

  if (!DATE_RE.test(enrolled_date)) {
    errors.enrolled_date = 'Enrolled date must be YYYY-MM-DD.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    data: {
      student_code,
      first_name,
      last_name,
      email,
      phone,
      date_of_birth,
      gender,
      program,
      year_level,
      gpa,
      enrollment_status,
      address,
      guardian_name,
      guardian_phone,
      enrolled_date,
    },
  };
}

/**
 * Escape a single CSV cell safely, neutralizing spreadsheet formula prefixes.
 */
function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

module.exports = {
  VALID_STATUSES,
  validateStaffSignup,
  validateStudentPayload,
  escapeCsvCell,
};
