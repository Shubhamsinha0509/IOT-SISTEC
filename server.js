import express from 'express';
import session from 'express-session';
import bcrypt from 'bcryptjs';
import bodyParser from 'body-parser';
import sqlite3pkg from 'sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const sqlite3 = sqlite3pkg.verbose();

const app = express();
const PORT = process.env.PORT || 3000;

// ─── Database Setup ───────────────────────────────────────────────────────────
const db = new sqlite3.Database(path.join(__dirname, 'sistec.db'));

// Helper: run INSERT / DELETE / UPDATE
function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

// Helper: get one row
function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

// Helper: get all rows
function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

// Create tables on startup
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS sensor_data (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    temperature REAL NOT NULL,
    humidity REAL NOT NULL,
    recorded_at TEXT NOT NULL
  )`);
});

// ─── LCD File Setup ───────────────────────────────────────────────────────────
const LCD_FILE = path.join(__dirname, 'lcd.txt');
if (!fs.existsSync(LCD_FILE)) {
  fs.writeFileSync(LCD_FILE, 'Hello SISTec!');
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function getISTTimestamp() {
  return new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
}

function requireLogin(req, res, next) {
  if (!req.session.user) return res.redirect('/');
  next();
}

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({
  secret: 'sistec-iot-secret-2026',
  resave: false,
  saveUninitialized: false
}));

// ─── Page Routes ─────────────────────────────────────────────────────────────
app.get('/', (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/register', (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  res.sendFile(path.join(__dirname, 'public', 'register.html'));
});

app.get('/dashboard', requireLogin, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

// ─── Auth Routes ─────────────────────────────────────────────────────────────
app.post('/auth/register', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password)
    return res.json({ success: false, message: 'All fields are required.' });

  const existing = await dbGet('SELECT id FROM users WHERE email = ?', [email]);
  if (existing)
    return res.json({ success: false, message: 'Email already registered.' });

  const hashed = bcrypt.hashSync(password, 10);
  await dbRun('INSERT INTO users (name, email, password) VALUES (?, ?, ?)', [name, email, hashed]);
  res.json({ success: true, message: 'Registered successfully!' });
});

app.post('/auth/login', async (req, res) => {
  const { email, password } = req.body;
  const user = await dbGet('SELECT * FROM users WHERE email = ?', [email]);
  if (!user || !bcrypt.compareSync(password, user.password))
    return res.json({ success: false, message: 'Invalid email or password.' });

  req.session.user = { id: user.id, name: user.name, email: user.email };
  res.json({ success: true, message: 'Login successful!' });
});

app.get('/auth/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/');
});

app.get('/auth/me', requireLogin, (req, res) => {
  res.json({ success: true, user: req.session.user });
});

// ─── Sensor API (Called by ESP8266) ──────────────────────────────────────────
app.get('/api/sensor', async (req, res) => {
  const temp     = parseFloat(req.query.temp || req.query.temperature);
  const humidity = parseFloat(req.query.humidity || req.query.hum);

  if (isNaN(temp) || isNaN(humidity))
    return res.status(400).json({ success: false, message: 'Invalid values.' });

  const timestamp = getISTTimestamp();
  await dbRun(
    'INSERT INTO sensor_data (temperature, humidity, recorded_at) VALUES (?, ?, ?)',
    [temp, humidity, timestamp]
  );
  console.log(`[SENSOR GET] Temp: ${temp}C | Humidity: ${humidity}% | ${timestamp}`);
  res.json({ success: true, message: 'Data saved!', temperature: temp, humidity, time: timestamp });
});

app.post('/api/sensor', async (req, res) => {
  const temp     = parseFloat(req.body.temp || req.body.temperature);
  const humidity = parseFloat(req.body.humidity || req.body.hum);

  if (isNaN(temp) || isNaN(humidity))
    return res.status(400).json({ success: false, message: 'Invalid values.' });

  const timestamp = getISTTimestamp();
  await dbRun(
    'INSERT INTO sensor_data (temperature, humidity, recorded_at) VALUES (?, ?, ?)',
    [temp, humidity, timestamp]
  );
  console.log(`[SENSOR POST] Temp: ${temp}C | Humidity: ${humidity}% | ${timestamp}`);
  res.json({ success: true, message: 'Data saved!', temperature: temp, humidity, time: timestamp });
});

// ─── LCD API ──────────────────────────────────────────────────────────────────
app.get('/api/lcd', (req, res) => {
  try {
    const text = fs.readFileSync(LCD_FILE, 'utf8').trim();
    res.send(text);
  } catch {
    res.send('Hello SISTec!');
  }
});

app.post('/api/lcd', requireLogin, (req, res) => {
  let text = (req.body.text || '').trim().substring(0, 16);
  if (!text) return res.json({ success: false, message: 'Text cannot be empty.' });
  fs.writeFileSync(LCD_FILE, text, 'utf8');
  res.json({ success: true, message: 'LCD text saved!', text });
});

// ─── Dashboard Data APIs ──────────────────────────────────────────────────────
app.get('/api/latest', requireLogin, async (req, res) => {
  const latest = await dbGet('SELECT * FROM sensor_data ORDER BY id DESC LIMIT 1');
  res.json({ success: true, data: latest || null });
});

app.get('/api/records', requireLogin, async (req, res) => {
  const records = await dbAll('SELECT * FROM sensor_data ORDER BY id DESC');
  res.json({ success: true, data: records });
});

app.delete('/api/records/:id', requireLogin, async (req, res) => {
  const id = parseInt(req.params.id);
  await dbRun('DELETE FROM sensor_data WHERE id = ?', [id]);
  res.json({ success: true, message: 'Record deleted.' });
});

app.get('/api/lcd/current', requireLogin, (req, res) => {
  try {
    const text = fs.readFileSync(LCD_FILE, 'utf8').trim();
    res.json({ success: true, text });
  } catch {
    res.json({ success: true, text: '' });
  }
});

// ─── Start Server ─────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`SISTec IoT Server running on port ${PORT}`);
});