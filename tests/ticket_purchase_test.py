#!/usr/bin/env python3
"""
==========================================
TICKET PURCHASE LOAD TEST
Simulasi 50.000 Users Membeli Tiket Bersamaan
==========================================

Script ini mensimulasikan skenario "war tiket" dimana
50.000 user mencoba membeli tiket pada saat yang sama.
"""

import requests
import random
import time
import uuid
import threading
import concurrent.futures
from collections import defaultdict
from datetime import datetime
import sys
import json

# ==========================================
# CONFIGURATION
# ==========================================
BASE_URL = "http://localhost"
REGISTER_URL = f"{BASE_URL}/api/auth/register"
LOGIN_URL = f"{BASE_URL}/api/auth/login"
EVENTS_URL = f"{BASE_URL}/api/events"
BOOKING_URL = f"{BASE_URL}/api/bookings"

# Test Configuration
TOTAL_USERS = 50000          # Total users yang akan mencoba beli tiket
CONCURRENT_WORKERS = 500      # Jumlah concurrent workers (threads)
MAX_RETRIES = 3              # Maksimal retry per request

# ==========================================
# STATISTICS
# ==========================================
stats = {
    "total_requests": 0,
    "successful_bookings": 0,
    "failed_bookings": 0,
    "sold_out": 0,
    "rate_limited": 0,
    "server_errors": 0,
    "already_booked": 0,
    "timeout_errors": 0,
    "response_times": [],
    "server_distribution": defaultdict(int),
    "errors": defaultdict(int)
}
stats_lock = threading.Lock()

# ==========================================
# HELPER FUNCTIONS
# ==========================================

def generate_email():
    """Generate unique email untuk user baru"""
    return f"user_{uuid.uuid4().hex[:12]}@wartiket.com"

def generate_password():
    """Generate password random"""
    return f"Pass_{uuid.uuid4().hex[:8]}!"

def register_user(email, password, name):
    """Register user baru"""
    try:
        payload = {
            "email": email,
            "password": password,
            "name": name
        }
        response = requests.post(REGISTER_URL, json=payload, timeout=10)
        if response.status_code == 201:
            data = response.json()
            return data.get('token')
        elif response.status_code == 400:
            # Email sudah terdaftar, coba login
            return None
        return None
    except Exception as e:
        return None

def login_user(email, password):
    """Login user dan dapatkan token"""
    try:
        payload = {
            "email": email,
            "password": password
        }
        response = requests.post(LOGIN_URL, json=payload, timeout=10)
        if response.status_code == 200:
            data = response.json()
            return data.get('token')
        return None
    except Exception as e:
        return None

def get_events():
    """Dapatkan daftar event yang tersedia"""
    try:
        response = requests.get(EVENTS_URL, timeout=10)
        if response.status_code == 200:
            data = response.json()
            return data.get('events', [])
        return []
    except Exception as e:
        print(f"Error getting events: {e}")
        return []

def get_event_details(event_id):
    """Dapatkan detail event dan tiket tersedia"""
    try:
        response = requests.get(f"{EVENTS_URL}/{event_id}", timeout=10)
        if response.status_code == 200:
            return response.json()
        return None
    except Exception as e:
        return None

def book_ticket(token, event_id, category, quantity):
    """Booking tiket dengan authentication"""
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json"
    }
    payload = {
        "eventId": event_id,
        "category": category,
        "quantity": quantity
    }
    
    start_time = time.time()
    
    try:
        response = requests.post(BOOKING_URL, json=payload, headers=headers, timeout=30)
        elapsed_time = time.time() - start_time
        
        return {
            "status_code": response.status_code,
            "response": response.json() if response.text else {},
            "elapsed_time": elapsed_time
        }
    except requests.exceptions.Timeout:
        return {
            "status_code": 0,
            "response": {"error": "Timeout"},
            "elapsed_time": time.time() - start_time
        }
    except Exception as e:
        return {
            "status_code": 0,
            "response": {"error": str(e)},
            "elapsed_time": time.time() - start_time
        }

# ==========================================
# WORKER FUNCTION
# ==========================================

def simulate_user_purchase(user_id, event_id, categories):
    """Simulasi satu user mencoba membeli tiket"""
    global stats
    
    # Generate user credentials
    email = generate_email()
    password = generate_password()
    name = f"User_{user_id}"
    
    # Register user
    token = register_user(email, password, name)
    if not token:
        # Jika register gagal, coba login
        token = login_user(email, password)
    
    if not token:
        with stats_lock:
            stats["failed_bookings"] += 1
            stats["errors"]["Auth failed"] += 1
        return None
    
    # Pilih kategori random
    category = random.choice(categories) if categories else "Regular"
    quantity = random.randint(1, 4)  # 1-4 tiket
    
    # Attempt booking dengan retry
    for attempt in range(MAX_RETRIES):
        result = book_ticket(token, event_id, category, quantity)
        
        with stats_lock:
            stats["total_requests"] += 1
            stats["response_times"].append(result["elapsed_time"])
            
            # Track server yang menangani request
            if "server" in result.get("response", {}):
                stats["server_distribution"][result["response"]["server"]] += 1
        
        status_code = result["status_code"]
        response = result.get("response", {})
        
        if status_code == 201:
            # Booking berhasil!
            with stats_lock:
                stats["successful_bookings"] += 1
            return {
                "user_id": user_id,
                "email": email,
                "booking_code": response.get("booking", {}).get("bookingCode"),
                "total_price": response.get("booking", {}).get("totalPrice"),
                "status": "SUCCESS"
            }
        
        elif status_code == 400:
            error_msg = response.get("error", "")
            with stats_lock:
                if "tidak cukup" in error_msg.lower() or "sold out" in error_msg.lower():
                    stats["sold_out"] += 1
                elif "sudah memiliki" in error_msg.lower():
                    stats["already_booked"] += 1
                else:
                    stats["failed_bookings"] += 1
                    stats["errors"][error_msg[:50]] += 1
            return None
        
        elif status_code == 429:
            # Rate limited - retry dengan delay
            with stats_lock:
                stats["rate_limited"] += 1
            time.sleep(random.uniform(0.5, 2.0))
            continue
        
        elif status_code == 503:
            # Server busy - retry
            time.sleep(random.uniform(0.1, 0.5))
            continue
        
        elif status_code == 0:
            with stats_lock:
                stats["timeout_errors"] += 1
            time.sleep(random.uniform(0.5, 1.0))
            continue
        
        else:
            with stats_lock:
                stats["server_errors"] += 1
                stats["errors"][f"HTTP {status_code}"] += 1
            break
    
    with stats_lock:
        stats["failed_bookings"] += 1
    return None

# ==========================================
# MAIN TEST FUNCTION
# ==========================================

def run_load_test():
    """Jalankan load test untuk 50.000 users"""
    
    print("🎫 " + "=" * 50)
    print("   TICKET PURCHASE LOAD TEST - 50.000 Users")
    print("=" * 50 + " 🎫")
    print()
    
    # Check server
    print("📡 Memeriksa status server...")
    try:
        response = requests.get(f"{BASE_URL}/health", timeout=5)
        if response.status_code != 200:
            print("❌ Server tidak aktif!")
            return
        print("✅ Server aktif!")
    except Exception as e:
        print(f"❌ Server tidak dapat dijangkau: {e}")
        print("   Jalankan: docker-compose up -d")
        return
    
    # Get available events
    print("\n📋 Mengambil daftar event...")
    events = get_events()
    
    if not events:
        print("❌ Tidak ada event tersedia!")
        print("   Pastikan ada event di database")
        return
    
    print(f"✅ Ditemukan {len(events)} event")
    
    # Pilih event pertama untuk test
    event = events[0]
    event_id = event['id']
    print(f"\n🎪 Event yang akan ditest:")
    print(f"   - Nama: {event.get('name', 'Unknown')}")
    print(f"   - ID: {event_id}")
    print(f"   - Tiket tersedia: {event.get('available_tickets', 'N/A')}")
    
    # Get ticket categories
    event_details = get_event_details(event_id)
    categories = []
    if event_details and 'tickets' in event_details:
        categories = [t['category'] for t in event_details['tickets']]
        print(f"   - Kategori: {', '.join(categories)}")
    
    if not categories:
        categories = ["Regular", "VIP", "VVIP"]  # Default categories
    
    print()
    print("=" * 52)
    print(f"🚀 MEMULAI TEST: {TOTAL_USERS} users, {CONCURRENT_WORKERS} concurrent")
    print("=" * 52)
    print()
    
    start_time = time.time()
    successful_purchases = []
    
    # Progress tracking
    completed = [0]
    progress_lock = threading.Lock()
    
    def update_progress():
        with progress_lock:
            completed[0] += 1
            if completed[0] % 1000 == 0:
                elapsed = time.time() - start_time
                rate = completed[0] / elapsed if elapsed > 0 else 0
                print(f"   Progress: {completed[0]:,}/{TOTAL_USERS:,} ({completed[0]*100/TOTAL_USERS:.1f}%) - Rate: {rate:.1f} users/sec")
    
    def worker(user_id):
        result = simulate_user_purchase(user_id, event_id, categories)
        update_progress()
        return result
    
    # Run concurrent test using ThreadPoolExecutor
    print(f"⏳ Menjalankan simulasi pembelian tiket...")
    print()
    
    with concurrent.futures.ThreadPoolExecutor(max_workers=CONCURRENT_WORKERS) as executor:
        futures = [executor.submit(worker, i) for i in range(1, TOTAL_USERS + 1)]
        
        for future in concurrent.futures.as_completed(futures):
            try:
                result = future.result()
                if result:
                    successful_purchases.append(result)
            except Exception as e:
                with stats_lock:
                    stats["errors"][str(e)[:50]] += 1
    
    end_time = time.time()
    total_time = end_time - start_time
    
    # ==========================================
    # PRINT RESULTS
    # ==========================================
    print()
    print("=" * 52)
    print("📊 HASIL TEST - WAR TIKET SIMULATION")
    print("=" * 52)
    print()
    
    print(f"⏱️  Waktu Total: {total_time:.2f} detik")
    print(f"👥 Total Users: {TOTAL_USERS:,}")
    print(f"📨 Total Requests: {stats['total_requests']:,}")
    print(f"⚡ Throughput: {stats['total_requests']/total_time:.2f} requests/detik")
    print()
    
    print("📈 STATISTIK BOOKING:")
    print(f"   ✅ Berhasil        : {stats['successful_bookings']:,}")
    print(f"   ❌ Gagal           : {stats['failed_bookings']:,}")
    print(f"   🎫 Tiket Habis     : {stats['sold_out']:,}")
    print(f"   ⚠️  Sudah Punya    : {stats['already_booked']:,}")
    print(f"   🚫 Rate Limited    : {stats['rate_limited']:,}")
    print(f"   💥 Server Error    : {stats['server_errors']:,}")
    print(f"   ⏰ Timeout         : {stats['timeout_errors']:,}")
    print()
    
    # Success rate
    success_rate = (stats['successful_bookings'] / TOTAL_USERS * 100) if TOTAL_USERS > 0 else 0
    print(f"📊 Success Rate: {success_rate:.2f}%")
    print()
    
    # Response time stats
    if stats['response_times']:
        avg_time = sum(stats['response_times']) / len(stats['response_times'])
        min_time = min(stats['response_times'])
        max_time = max(stats['response_times'])
        sorted_times = sorted(stats['response_times'])
        p50 = sorted_times[int(len(sorted_times) * 0.50)]
        p95 = sorted_times[int(len(sorted_times) * 0.95)]
        p99 = sorted_times[int(len(sorted_times) * 0.99)]
        
        print("⏱️  RESPONSE TIME:")
        print(f"   Avg   : {avg_time*1000:.2f} ms")
        print(f"   Min   : {min_time*1000:.2f} ms")
        print(f"   Max   : {max_time*1000:.2f} ms")
        print(f"   P50   : {p50*1000:.2f} ms")
        print(f"   P95   : {p95*1000:.2f} ms")
        print(f"   P99   : {p99*1000:.2f} ms")
        print()
    
    # Server distribution (load balancing check)
    if stats['server_distribution']:
        print("🔄 DISTRIBUSI SERVER (Load Balancing):")
        total_server_requests = sum(stats['server_distribution'].values())
        for server, count in sorted(stats['server_distribution'].items()):
            percentage = (count / total_server_requests * 100) if total_server_requests > 0 else 0
            print(f"   {server}: {count:,} ({percentage:.1f}%)")
        print()
    
    # Top errors
    if stats['errors']:
        print("❌ TOP ERRORS:")
        sorted_errors = sorted(stats['errors'].items(), key=lambda x: x[1], reverse=True)[:5]
        for error, count in sorted_errors:
            print(f"   [{count:,}x] {error}")
        print()
    
    # Sample successful bookings
    if successful_purchases[:5]:
        print("🎫 SAMPLE BOOKING BERHASIL:")
        for purchase in successful_purchases[:5]:
            total_price = purchase.get('total_price', 0) or 0
            print(f"   - {purchase['booking_code']}: {purchase['email'][:30]}... (Rp {total_price:,.0f})")
        print()
    
    print("=" * 52)
    print("✅ LOAD TEST SELESAI!")
    print("=" * 52)
    
    # Save results to file
    results = {
        "timestamp": datetime.now().isoformat(),
        "config": {
            "total_users": TOTAL_USERS,
            "concurrent_workers": CONCURRENT_WORKERS,
            "event_id": event_id
        },
        "results": {
            "total_time_seconds": total_time,
            "total_requests": stats['total_requests'],
            "throughput_rps": stats['total_requests']/total_time,
            "successful_bookings": stats['successful_bookings'],
            "failed_bookings": stats['failed_bookings'],
            "sold_out": stats['sold_out'],
            "rate_limited": stats['rate_limited'],
            "success_rate": success_rate
        }
    }
    
    with open("load_test_results.json", "w") as f:
        json.dump(results, f, indent=2)
    print(f"\n📄 Hasil disimpan ke: load_test_results.json")

# ==========================================
# ENTRY POINT
# ==========================================

if __name__ == "__main__":
    # Check if custom user count is provided
    if len(sys.argv) > 1:
        try:
            TOTAL_USERS = int(sys.argv[1])
            print(f"📝 Custom user count: {TOTAL_USERS:,}")
        except ValueError:
            pass
    
    if len(sys.argv) > 2:
        try:
            CONCURRENT_WORKERS = int(sys.argv[2])
            print(f"📝 Custom concurrent workers: {CONCURRENT_WORKERS}")
        except ValueError:
            pass
    
    run_load_test()
