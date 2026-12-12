# EduPulse — Student Management System

A full-stack Student Management System built with Node.js, built-in SQLite (`node:sqlite`), and a responsive HTML/CSS/JavaScript frontend.

## Features

- **Login & Staff Sign Up Page**: Session-based authentication using `scrypt` password hashing, `HttpOnly` cookies, and SQLite-persisted sessions. Includes quick demo access buttons.
- **Dashboard**: Real-time enrollment KPIs (total students, active enrollment, average GPA, graduated/on-leave counts), enrollment distribution by program, year-level cohort chart, and recently registered students.
- **Student Registration Form**: Structured intake form covering personal information, academic enrollment (with auto-generated Student IDs like `STU-2026-0009`), and guardian/emergency contact details.
- **Student Directory & Database**: Persistent SQLite database (`data/students.db`) with live search, program/status/year filtering, sortable columns, pagination, edit/delete modal, and CSV export.

## Default Demo Accounts

- **Admin**: `admin` / `admin123`
- **Staff**: `registrar` / `staff123`

## Running Locally

```bash
npm start
```

Then open `http://127.0.0.1:3000` in your browser.

## Running Tests

```bash
npm test
```
