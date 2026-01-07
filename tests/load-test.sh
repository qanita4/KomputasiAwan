#!/bin/bash

# ==========================================
# LOAD TEST SCRIPT - War Tiket Simulation
# 50000 Users Concurrent Test
# ==========================================

echo "🔥 =========================================="
echo "   WAR TIKET LOAD TEST - 50000 Users"
echo "========================================== 🔥"
echo ""

BASE_URL="http://localhost"

# Check if server is running
echo "📡 Checking server status..."
if ! curl -s "$BASE_URL/health" > /dev/null; then
    echo "❌ Server tidak aktif! Jalankan docker-compose up -d terlebih dahulu"
    exit 1
fi
echo "✅ Server aktif!"
echo ""

# Check if ab (Apache Benchmark) is installed
if ! command -v ab &> /dev/null; then
    echo "⚠️  Apache Benchmark (ab) tidak terinstall"
    echo "   Install dengan: brew install httpd"
    echo ""
    echo "🔄 Menggunakan curl untuk testing..."
    USE_CURL=true
else
    USE_CURL=false
fi

echo "=========================================="
echo "TEST 1: GET /api/events (Read Operations)"
echo "=========================================="
echo "Simulasi 50000 request dengan 500 concurrent users..."
echo ""

if [ "$USE_CURL" = false ]; then
    ab -n 50000 -c 500 -k "$BASE_URL/api/events" 2>/dev/null | grep -E "(Requests per second|Time taken|Failed requests|Complete requests|Percentage)"
else
    echo "Running with parallel curl requests..."
    START=$(date +%s.%N)
    for i in $(seq 1 1000); do
        curl -s "$BASE_URL/api/events" > /dev/null &
    done
    wait
    END=$(date +%s.%N)
    echo "1000 requests completed in $(echo "$END - $START" | bc) seconds"
fi

echo ""
echo "=========================================="
echo "TEST 2: GET /health (Health Check)"  
echo "=========================================="
echo "Simulasi 50000 request dengan 1000 concurrent users..."
echo ""

if [ "$USE_CURL" = false ]; then
    ab -n 50000 -c 1000 -k "$BASE_URL/health" 2>/dev/null | grep -E "(Requests per second|Time taken|Failed requests|Complete requests|Percentage)"
fi

echo ""
echo "=========================================="
echo "TEST 3: Load Balancing Distribution"
echo "=========================================="
echo "Testing distribusi request ke 3 API servers..."
echo ""

API1_COUNT=0
API2_COUNT=0
API3_COUNT=0

for i in $(seq 1 100); do
    SERVER=$(curl -s "$BASE_URL/api/server-info" | grep -o '"server":"[^"]*"' | cut -d'"' -f4)
    case $SERVER in
        *api1*|*API1*|*1*) ((API1_COUNT++)) ;;
        *api2*|*API2*|*2*) ((API2_COUNT++)) ;;
        *api3*|*API3*|*3*) ((API3_COUNT++)) ;;
    esac
done

echo "Distribusi request (dari 100 request):"
echo "  API Server 1: $API1_COUNT requests"
echo "  API Server 2: $API2_COUNT requests"
echo "  API Server 3: $API3_COUNT requests"

echo ""
echo "=========================================="
echo "TEST 4: Rate Limiting Test"
echo "=========================================="
echo "Testing rate limiting (burst requests)..."
echo ""

SUCCESS=0
RATE_LIMITED=0
for i in $(seq 1 50); do
    RESPONSE=$(curl -s -o /dev/null -w "%{http_code}" "$BASE_URL/api/events")
    if [ "$RESPONSE" = "200" ]; then
        ((SUCCESS++))
    elif [ "$RESPONSE" = "429" ]; then
        ((RATE_LIMITED++))
    fi
done
echo "Successful: $SUCCESS"
echo "Rate Limited (429): $RATE_LIMITED"

echo ""
echo "=========================================="
echo "📊 SYSTEM STATS"
echo "=========================================="
curl -s "$BASE_URL/api/admin/stats" | python3 -m json.tool 2>/dev/null || curl -s "$BASE_URL/api/admin/stats"

echo ""
echo "✅ Load test completed!"
echo ""
