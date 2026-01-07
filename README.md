# Sistem War Tiket - Scalable & Reliable

Sistem pemesanan tiket yang dirancang untuk menangani traffic tinggi saat "war tiket" dengan arsitektur yang **scalable**, **reliable**, dan **aman**.

## 🏗️ Arsitektur Sistem

```
                                    ┌─────────────────────────────────────────────────────────────┐
                                    │                      ARSITEKTUR SISTEM                       │
                                    │                   WAR TIKET (Scalable & Reliable)            │
                                    └─────────────────────────────────────────────────────────────┘

                                                         ┌──────────────┐
                                                         │    USERS     │
                                                         │   (Browser)  │
                                                         └──────┬───────┘
                                                                │
                                                                ▼
                                    ┌─────────────────────────────────────────────────────────────┐
                                    │                      NGINX LOAD BALANCER                     │
                                    │           (Rate Limiting, SSL, Static Files)                 │
                                    │                        Port: 80                              │
                                    └─────────────────────────────┬───────────────────────────────┘
                                                                  │
                         ┌────────────────────────────────────────┼────────────────────────────────┐
                         │                                        │                                │
                         ▼                                        ▼                                ▼
              ┌──────────────────┐                    ┌──────────────────┐              ┌──────────────────┐
              │   API SERVER 1   │                    │   API SERVER 2   │              │   API SERVER 3   │
              │   (Node.js)      │                    │   (Node.js)      │              │   (Node.js)      │
              └────────┬─────────┘                    └────────┬─────────┘              └────────┬─────────┘
                       │                                       │                                 │
                       └───────────────────────────────────────┼─────────────────────────────────┘
                                                               │
                         ┌─────────────────────────────────────┼─────────────────────────────────┐
                         │                                     │                                 │
                         ▼                                     ▼                                 ▼
              ┌──────────────────┐                  ┌──────────────────┐               ┌──────────────────┐
              │      REDIS       │                  │   POSTGRESQL     │               │    REDIS QUEUE   │
              │     (Cache)      │                  │   (Database)     │               │   (Dist. Lock)   │
              └──────────────────┘                  └──────────────────┘               └──────────────────┘
```

## 🚀 Fitur Utama

### Scalability
- ✅ **Multiple API Servers** (3 replicas) dengan load balancing
- ✅ **Nginx Load Balancer** dengan algoritma least_conn
- ✅ **Horizontal Scaling** - mudah menambah instance API
- ✅ **Connection Pooling** untuk database

### Reliability
- ✅ **Health Checks** untuk semua services
- ✅ **Auto-restart** jika container crash
- ✅ **Database Transactions** untuk atomic operations
- ✅ **Distributed Locking** mencegah overselling

### Security
- ✅ **Rate Limiting** di Nginx dan API level
- ✅ **JWT Authentication** untuk user
- ✅ **Helmet.js** security headers
- ✅ **SQL Injection Prevention** dengan parameterized queries
- ✅ **Password Hashing** dengan bcrypt
- ✅ **Non-root Docker containers**

### Monitoring & Observability
- ✅ **Prometheus** untuk metrics collection
- ✅ **Grafana** untuk visualization dashboard
- ✅ **Custom Metrics** (HTTP requests, response time, bookings)
- ✅ **Database Metrics** via PostgreSQL Exporter
- ✅ **Redis Metrics** via Redis Exporter
- ✅ **Nginx Metrics** via Nginx Exporter

## 📁 Struktur Project

```
Project-Container/
├── docker-compose.yml      # Orchestrator semua services
├── README.md               # Dokumentasi
├── backend/
│   ├── Dockerfile          # Docker config untuk API
│   ├── package.json        # Dependencies
│   └── src/
│       └── index.js        # API Server
├── frontend/
│   └── index.html          # Web Interface
├── nginx/
│   └── nginx.conf          # Load Balancer config
├── database/
│   └── init.sql            # Database schema & seed data
├── monitoring/
│   ├── prometheus/
│   │   └── prometheus.yml  # Prometheus configuration
│   └── grafana/
│       └── provisioning/   # Grafana dashboards & datasources
└── tests/
    ├── load-test.sh        # Load testing script
    └── ticket_purchase_test.py  # Python concurrent test
```

## 🛠️ Cara Menjalankan

### Prerequisites
- Docker & Docker Compose terinstall

### Quick Start

```bash
# 1. Clone atau masuk ke folder project
cd "Project-Container"

# 2. Build dan jalankan semua containers
docker-compose up --build -d

# 3. Cek status containers
docker-compose ps

# 4. Lihat logs
docker-compose logs -f
```

### Akses Aplikasi

- **Web Interface**: http://localhost
- **API Health Check**: http://localhost/health
- **Grafana Dashboard**: http://localhost:3001 (admin/admin123)
- **Prometheus**: http://localhost:9090
- **Database**: localhost:5433 (user: postgres, password: postgres123)
- **Redis**: localhost:6379

## 📊 Monitoring

### Grafana Dashboard
Akses Grafana di http://localhost:3001
- Username: `admin`
- Password: `admin123`

Dashboard "War Tiket - System Monitoring" sudah tersedia otomatis dengan panel:
- 📊 Total Requests per Second
- 💻 CPU Usage
- 🔄 Requests per Server (Load Balancing visualization)
- ⏱️ Response Time (P50 & P95)
- 📈 HTTP Status Codes
- 🟢 API Server Health
- 🧠 Total Memory Usage
- 🎫 Total Bookings

### Prometheus Metrics
Akses Prometheus di http://localhost:9090

Metrics yang tersedia:
- `http_requests_total` - Total HTTP requests
- `http_request_duration_seconds` - Request latency
- `bookings_total` - Total bookings (success/failed)
- `active_connections` - Active connections per server
- Default Node.js metrics (memory, CPU, event loop)

## 🧪 Testing

### Test Load Balancing
Refresh halaman beberapa kali dan perhatikan badge "Server" di pojok kanan atas. Akan berganti antara api-1, api-2, dan api-3.

### Test High Concurrency (War Tiket Simulation)
```bash
# Install Apache Benchmark (jika belum ada)
# macOS: brew install httpd

# Test 1000 requests dengan 100 concurrent users
ab -n 1000 -c 100 http://localhost/api/events

# Test booking endpoint (perlu auth token)
curl -X POST http://localhost/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"test@test.com","password":"123456","name":"Test User"}'
```

### Test Rate Limiting
```bash
# Kirim banyak request berturut-turut
for i in {1..50}; do curl -s http://localhost/api/events | jq '.server'; done
```

## 📊 Monitoring

### Check Container Stats
```bash
docker stats
```

### Check Logs
```bash
# Semua services
docker-compose logs -f

# Specific service
docker-compose logs -f api1
docker-compose logs -f nginx
```

### Database Stats
```bash
docker exec -it ticket-postgres psql -U postgres -d ticketdb -c "SELECT * FROM pg_stat_activity;"
```

## 🔧 Konfigurasi

### Scaling API Servers
Untuk menambah instance API, edit `docker-compose.yml`:
```yaml
api4:
  build:
    context: ./backend
    dockerfile: Dockerfile
  container_name: ticket-api-4
  environment:
    - SERVER_ID=api-4
    # ... same as other apis
```

Dan update `nginx/nginx.conf`:
```nginx
upstream api_servers {
    least_conn;
    server api1:3000;
    server api2:3000;
    server api3:3000;
    server api4:3000;  # tambahkan
}
```

### Rate Limiting
Edit `nginx/nginx.conf`:
```nginx
# Untuk API general
limit_req_zone $binary_remote_addr zone=api_limit:10m rate=10r/s;

# Untuk booking (lebih ketat)
limit_req_zone $binary_remote_addr zone=booking_limit:10m rate=2r/s;
```

## 🛑 Stop Services

```bash
# Stop semua containers
docker-compose down

# Stop dan hapus volumes (termasuk data database)
docker-compose down -v
```

## 📝 API Endpoints

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| GET | /health | Health check | No |
| GET | /api/server-info | Server info (load balancing test) | No |
| POST | /api/auth/register | Register user baru | No |
| POST | /api/auth/login | Login user | No |
| GET | /api/events | List semua events | No |
| GET | /api/events/:id | Detail event | No |
| POST | /api/bookings | Booking tiket | Yes |
| GET | /api/bookings | List booking user | Yes |
| POST | /api/bookings/:id/pay | Konfirmasi pembayaran | Yes |
| GET | /api/admin/stats | System statistics | No |

## 🔐 Mekanisme Anti-Overselling

1. **Distributed Lock** - Redis lock per event+category
2. **Database Row Lock** - `SELECT ... FOR UPDATE SKIP LOCKED`
3. **Transaction** - Atomic operation
4. **Retry Mechanism** - Max 50 retries dengan random delay

```javascript
// Flow booking:
1. Acquire distributed lock (Redis)
2. BEGIN TRANSACTION
3. SELECT tickets FOR UPDATE SKIP LOCKED
4. UPDATE ticket status
5. CREATE booking record
6. COMMIT
7. Release lock
```

## 👨‍💻 Author
Sistem ini dirancang untuk menangani skenario war tiket dengan ribuan user secara bersamaan.
