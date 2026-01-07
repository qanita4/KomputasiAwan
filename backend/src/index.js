const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Pool } = require('pg');
const Redis = require('ioredis');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const promClient = require('prom-client');

const app = express();

// ==========================================
// PROMETHEUS METRICS SETUP
// ==========================================
const register = new promClient.Registry();
promClient.collectDefaultMetrics({ register });

// Custom Metrics
const httpRequestsTotal = new promClient.Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status', 'server'],
  registers: [register]
});

const httpRequestDuration = new promClient.Histogram({
  name: 'http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route', 'status', 'server'],
  buckets: [0.001, 0.005, 0.015, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 1, 2, 5],
  registers: [register]
});

const activeConnections = new promClient.Gauge({
  name: 'active_connections',
  help: 'Number of active connections',
  labelNames: ['server'],
  registers: [register]
});

const bookingsTotal = new promClient.Counter({
  name: 'bookings_total',
  help: 'Total number of bookings',
  labelNames: ['status', 'server'],
  registers: [register]
});

const dbQueryDuration = new promClient.Histogram({
  name: 'db_query_duration_seconds',
  help: 'Duration of database queries in seconds',
  labelNames: ['query_type', 'server'],
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
  registers: [register]
});

// ==========================================
// CONFIGURATION
// ==========================================
const PORT = process.env.PORT || 3000;
const SERVER_ID = process.env.SERVER_ID || 'api-unknown';
const JWT_SECRET = process.env.JWT_SECRET || 'default-secret';

// ==========================================
// DATABASE CONNECTION
// ==========================================
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

// ==========================================
// REDIS CONNECTION (Cache & Distributed Lock)
// ==========================================
const redis = new Redis(process.env.REDIS_URL);

redis.on('error', (err) => console.error('Redis Error:', err));
redis.on('connect', () => console.log(`[${SERVER_ID}] Connected to Redis`));

// ==========================================
// MIDDLEWARE
// ==========================================
app.use(helmet());
app.use(cors());
app.use(express.json());

// Prometheus Metrics Middleware
app.use((req, res, next) => {
  const start = Date.now();
  activeConnections.inc({ server: SERVER_ID });
  
  res.on('finish', () => {
    const duration = (Date.now() - start) / 1000;
    const route = req.route ? req.route.path : req.path;
    
    httpRequestsTotal.inc({
      method: req.method,
      route: route,
      status: res.statusCode,
      server: SERVER_ID
    });
    
    httpRequestDuration.observe({
      method: req.method,
      route: route,
      status: res.statusCode,
      server: SERVER_ID
    }, duration);
    
    activeConnections.dec({ server: SERVER_ID });
  });
  
  next();
});

// Metrics endpoint for Prometheus
app.get('/metrics', async (req, res) => {
  try {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  } catch (error) {
    res.status(500).end(error);
  }
});

// Rate Limiting - Mencegah DDoS dan bot saat war tiket
const generalLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 menit
  max: 100, // max 100 request per IP per menit
  message: { error: 'Terlalu banyak request, coba lagi nanti' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limit khusus untuk booking - lebih ketat
const bookingLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 menit
  max: 10, // max 10 booking attempt per IP per menit
  message: { error: 'Terlalu banyak percobaan booking, tunggu sebentar' },
});

app.use(generalLimiter);

// ==========================================
// AUTHENTICATION MIDDLEWARE
// ==========================================
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Token diperlukan' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Token tidak valid' });
    }
    req.user = user;
    next();
  });
};

// ==========================================
// DISTRIBUTED LOCK (Mencegah Race Condition)
// ==========================================
async function acquireLock(lockKey, ttlMs = 5000) {
  const lockValue = uuidv4();
  const result = await redis.set(lockKey, lockValue, 'PX', ttlMs, 'NX');
  if (result === 'OK') {
    return lockValue;
  }
  return null;
}

async function releaseLock(lockKey, lockValue) {
  const script = `
    if redis.call("get", KEYS[1]) == ARGV[1] then
      return redis.call("del", KEYS[1])
    else
      return 0
    end
  `;
  await redis.eval(script, 1, lockKey, lockValue);
}

// ==========================================
// ROUTES
// ==========================================

// Health Check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    server: SERVER_ID,
    timestamp: new Date().toISOString() 
  });
});

// Get server info (untuk testing load balancing)
app.get('/api/server-info', (req, res) => {
  res.json({
    server: SERVER_ID,
    message: `Request ditangani oleh ${SERVER_ID}`
  });
});

// ==========================================
// AUTH ROUTES
// ==========================================

// Register
app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password, name } = req.body;

    if (!email || !password || !name) {
      return res.status(400).json({ error: 'Email, password, dan nama diperlukan' });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    const result = await pool.query(
      'INSERT INTO users (email, password, name) VALUES ($1, $2, $3) RETURNING id, email, name',
      [email, hashedPassword, name]
    );

    const token = jwt.sign({ id: result.rows[0].id, email }, JWT_SECRET, { expiresIn: '24h' });

    res.status(201).json({
      message: 'Registrasi berhasil',
      user: result.rows[0],
      token
    });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(400).json({ error: 'Email sudah terdaftar' });
    }
    console.error('Register error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
});

// Login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    const result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Email atau password salah' });
    }

    const user = result.rows[0];
    const validPassword = await bcrypt.compare(password, user.password);

    if (!validPassword) {
      return res.status(401).json({ error: 'Email atau password salah' });
    }

    const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '24h' });

    res.json({
      message: 'Login berhasil',
      user: { id: user.id, email: user.email, name: user.name },
      token
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
});

// ==========================================
// EVENT ROUTES
// ==========================================

// Get all events
app.get('/api/events', async (req, res) => {
  try {
    // Try cache first
    const cached = await redis.get('events:all');
    if (cached) {
      return res.json({ events: JSON.parse(cached), cached: true, server: SERVER_ID });
    }

    const result = await pool.query(`
      SELECT e.*, 
        (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status = 'available') as available_tickets
      FROM events e 
      WHERE e.sale_start <= NOW() AND e.sale_end >= NOW()
      ORDER BY e.event_date ASC
    `);

    // Cache for 10 seconds (short cache karena tiket bisa cepat habis)
    await redis.setex('events:all', 10, JSON.stringify(result.rows));

    res.json({ events: result.rows, cached: false, server: SERVER_ID });
  } catch (error) {
    console.error('Get events error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
});

// Get event detail with available tickets
app.get('/api/events/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const eventResult = await pool.query('SELECT * FROM events WHERE id = $1', [id]);
    if (eventResult.rows.length === 0) {
      return res.status(404).json({ error: 'Event tidak ditemukan' });
    }

    const ticketsResult = await pool.query(`
      SELECT category, price, COUNT(*) as available 
      FROM tickets 
      WHERE event_id = $1 AND status = 'available' 
      GROUP BY category, price
    `, [id]);

    res.json({
      event: eventResult.rows[0],
      tickets: ticketsResult.rows,
      server: SERVER_ID
    });
  } catch (error) {
    console.error('Get event detail error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
});

// ==========================================
// BOOKING ROUTES (CRITICAL - War Tiket!)
// ==========================================

// Book ticket - dengan distributed lock untuk mencegah overselling
app.post('/api/bookings', bookingLimiter, authenticateToken, async (req, res) => {
  const { eventId, category, quantity } = req.body;
  const userId = req.user.id;
  const lockKey = `lock:booking:${eventId}:${category}`;
  let lockValue = null;

  try {
    // Validasi input
    if (!eventId || !category || !quantity || quantity < 1 || quantity > 4) {
      return res.status(400).json({ error: 'Data tidak valid. Max 4 tiket per transaksi' });
    }

    // Cek apakah user sudah punya booking untuk event ini
    const existingBooking = await pool.query(
      'SELECT COUNT(*) FROM bookings WHERE user_id = $1 AND event_id = $2 AND status != $3',
      [userId, eventId, 'cancelled']
    );

    if (parseInt(existingBooking.rows[0].count) > 0) {
      return res.status(400).json({ error: 'Anda sudah memiliki booking untuk event ini' });
    }

    // DISTRIBUTED LOCK - Mencegah race condition saat war tiket
    // Maksimal 50 retry dengan delay random untuk menghindari thundering herd
    let retries = 0;
    const maxRetries = 50;

    while (retries < maxRetries) {
      lockValue = await acquireLock(lockKey, 10000); // 10 detik lock timeout
      if (lockValue) break;
      
      // Random delay antara 50-150ms
      await new Promise(resolve => setTimeout(resolve, 50 + Math.random() * 100));
      retries++;
    }

    if (!lockValue) {
      return res.status(503).json({ 
        error: 'Server sedang sibuk, silakan coba lagi',
        retry: true 
      });
    }

    // TRANSACTION - Atomic operation untuk booking
    const client = await pool.connect();
    
    try {
      await client.query('BEGIN');

      // Select available tickets dengan row lock (FOR UPDATE)
      const ticketsResult = await client.query(`
        SELECT id FROM tickets 
        WHERE event_id = $1 AND category = $2 AND status = 'available'
        ORDER BY id
        LIMIT $3
        FOR UPDATE SKIP LOCKED
      `, [eventId, category, quantity]);

      if (ticketsResult.rows.length < quantity) {
        await client.query('ROLLBACK');
        return res.status(400).json({ 
          error: 'Tiket tidak cukup tersedia',
          available: ticketsResult.rows.length 
        });
      }

      const ticketIds = ticketsResult.rows.map(t => t.id);

      // Update ticket status
      await client.query(`
        UPDATE tickets SET status = 'reserved', updated_at = NOW() 
        WHERE id = ANY($1)
      `, [ticketIds]);

      // Get ticket price
      const priceResult = await client.query(
        'SELECT price FROM tickets WHERE id = $1',
        [ticketIds[0]]
      );
      const totalPrice = priceResult.rows[0].price * quantity;

      // Create booking
      const bookingResult = await client.query(`
        INSERT INTO bookings (user_id, event_id, total_price, status, booking_code, expires_at)
        VALUES ($1, $2, $3, 'pending', $4, NOW() + INTERVAL '15 minutes')
        RETURNING *
      `, [userId, eventId, totalPrice, `TKT-${Date.now()}-${uuidv4().slice(0, 8).toUpperCase()}`]);

      const booking = bookingResult.rows[0];

      // Link tickets to booking
      await client.query(`
        UPDATE tickets SET booking_id = $1 WHERE id = ANY($2)
      `, [booking.id, ticketIds]);

      await client.query('COMMIT');

      // Invalidate cache
      await redis.del('events:all');

      // Record successful booking metric
      bookingsTotal.inc({ status: 'success', server: SERVER_ID });

      console.log(`[${SERVER_ID}] Booking berhasil: ${booking.booking_code} oleh user ${userId}`);

      res.status(201).json({
        message: 'Booking berhasil! Segera lakukan pembayaran',
        booking: {
          id: booking.id,
          bookingCode: booking.booking_code,
          totalPrice: booking.total_price,
          expiresAt: booking.expires_at,
          ticketCount: quantity
        },
        server: SERVER_ID
      });

    } catch (error) {
      await client.query('ROLLBACK');
      // Record failed booking metric
      bookingsTotal.inc({ status: 'failed', server: SERVER_ID });
      throw error;
    } finally {
      client.release();
    }

  } catch (error) {
    console.error(`[${SERVER_ID}] Booking error:`, error);
    res.status(500).json({ error: 'Terjadi kesalahan saat booking' });
  } finally {
    // Release lock
    if (lockValue) {
      await releaseLock(lockKey, lockValue);
    }
  }
});

// Get user bookings
app.get('/api/bookings', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT b.*, e.name as event_name, e.event_date, e.venue,
        (SELECT COUNT(*) FROM tickets t WHERE t.booking_id = b.id) as ticket_count
      FROM bookings b
      JOIN events e ON b.event_id = e.id
      WHERE b.user_id = $1
      ORDER BY b.created_at DESC
    `, [req.user.id]);

    res.json({ bookings: result.rows, server: SERVER_ID });
  } catch (error) {
    console.error('Get bookings error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan server' });
  }
});

// Confirm payment (simulasi)
app.post('/api/bookings/:id/pay', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const client = await pool.connect();
    
    try {
      await client.query('BEGIN');

      // Get and lock booking
      const bookingResult = await client.query(`
        SELECT * FROM bookings WHERE id = $1 AND user_id = $2 FOR UPDATE
      `, [id, req.user.id]);

      if (bookingResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Booking tidak ditemukan' });
      }

      const booking = bookingResult.rows[0];

      if (booking.status !== 'pending') {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Booking tidak dalam status pending' });
      }

      if (new Date(booking.expires_at) < new Date()) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Booking sudah expired' });
      }

      // Update booking status
      await client.query(`
        UPDATE bookings SET status = 'paid', updated_at = NOW() WHERE id = $1
      `, [id]);

      // Update ticket status
      await client.query(`
        UPDATE tickets SET status = 'sold', updated_at = NOW() WHERE booking_id = $1
      `, [id]);

      await client.query('COMMIT');

      res.json({ 
        message: 'Pembayaran berhasil! Tiket Anda sudah dikonfirmasi',
        bookingCode: booking.booking_code,
        server: SERVER_ID
      });

    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

  } catch (error) {
    console.error('Payment error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan saat pembayaran' });
  }
});

// ==========================================
// ADMIN ROUTES (untuk testing)
// ==========================================

// Get system stats
app.get('/api/admin/stats', async (req, res) => {
  try {
    const stats = await pool.query(`
      SELECT 
        (SELECT COUNT(*) FROM users) as total_users,
        (SELECT COUNT(*) FROM events) as total_events,
        (SELECT COUNT(*) FROM bookings) as total_bookings,
        (SELECT COUNT(*) FROM tickets WHERE status = 'available') as available_tickets,
        (SELECT COUNT(*) FROM tickets WHERE status = 'sold') as sold_tickets
    `);

    res.json({ stats: stats.rows[0], server: SERVER_ID });
  } catch (error) {
    console.error('Stats error:', error);
    res.status(500).json({ error: 'Error getting stats' });
  }
});

// ==========================================
// ERROR HANDLING
// ==========================================
app.use((err, req, res, next) => {
  console.error(`[${SERVER_ID}] Error:`, err);
  res.status(500).json({ error: 'Internal server error' });
});

// ==========================================
// START SERVER
// ==========================================
app.listen(PORT, () => {
  console.log(`🚀 [${SERVER_ID}] Server running on port ${PORT}`);
});
