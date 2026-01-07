-- ==========================================
-- DATABASE SCHEMA: Sistem War Tiket
-- ==========================================

-- Users Table
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    email VARCHAR(255) UNIQUE NOT NULL,
    password VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Events Table
CREATE TABLE IF NOT EXISTS events (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    venue VARCHAR(255) NOT NULL,
    event_date TIMESTAMP NOT NULL,
    sale_start TIMESTAMP NOT NULL,
    sale_end TIMESTAMP NOT NULL,
    min_price DECIMAL(12, 2) DEFAULT 0,
    max_tickets_per_user INTEGER DEFAULT 4,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Tickets Table
CREATE TABLE IF NOT EXISTS tickets (
    id SERIAL PRIMARY KEY,
    event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
    category VARCHAR(100) NOT NULL,
    price DECIMAL(12, 2) NOT NULL,
    seat_number VARCHAR(50),
    status VARCHAR(50) DEFAULT 'available', -- available, reserved, sold
    booking_id INTEGER,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Bookings Table
CREATE TABLE IF NOT EXISTS bookings (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
    booking_code VARCHAR(100) UNIQUE NOT NULL,
    total_price DECIMAL(12, 2) NOT NULL,
    status VARCHAR(50) DEFAULT 'pending', -- pending, paid, cancelled, expired
    expires_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Add foreign key for tickets.booking_id
ALTER TABLE tickets 
ADD CONSTRAINT fk_tickets_booking 
FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL;

-- ==========================================
-- INDEXES untuk Performa Query
-- ==========================================
CREATE INDEX idx_tickets_event_status ON tickets(event_id, status);
CREATE INDEX idx_tickets_booking ON tickets(booking_id);
CREATE INDEX idx_bookings_user ON bookings(user_id);
CREATE INDEX idx_bookings_event ON bookings(event_id);
CREATE INDEX idx_bookings_status ON bookings(status);
CREATE INDEX idx_events_sale_dates ON events(sale_start, sale_end);

-- ==========================================
-- SAMPLE DATA: Event dan Tiket untuk Testing
-- ==========================================

-- Insert sample events
INSERT INTO events (name, description, venue, event_date, sale_start, sale_end, min_price) VALUES
('Konser BTS World Tour 2026', 'The biggest K-Pop concert of the year! BTS live in Jakarta!', 'Gelora Bung Karno Stadium, Jakarta', '2026-03-15 19:00:00', '2026-01-01 00:00:00', '2026-03-14 23:59:59', 500000),
('Coldplay Music of the Spheres', 'Coldplay World Tour - Jakarta Edition', 'JIS Stadium, Jakarta', '2026-04-20 19:30:00', '2026-01-01 00:00:00', '2026-04-19 23:59:59', 750000),
('Comic Con Indonesia 2026', 'The biggest pop culture event in Southeast Asia', 'ICE BSD, Tangerang', '2026-05-10 10:00:00', '2026-01-01 00:00:00', '2026-05-09 23:59:59', 150000),
('EDC Jakarta 2026', 'Electric Daisy Carnival comes to Jakarta!', 'Ancol Beach, Jakarta', '2026-06-25 18:00:00', '2026-01-01 00:00:00', '2026-06-24 23:59:59', 800000);

-- Insert tickets untuk BTS Concert (Event ID: 1)
INSERT INTO tickets (event_id, category, price, seat_number, status)
SELECT 
    1,
    CASE 
        WHEN generate_series <= 50 THEN 'VVIP'
        WHEN generate_series <= 200 THEN 'VIP'
        WHEN generate_series <= 500 THEN 'CAT 1'
        WHEN generate_series <= 1000 THEN 'CAT 2'
        ELSE 'Festival'
    END,
    CASE 
        WHEN generate_series <= 50 THEN 5000000
        WHEN generate_series <= 200 THEN 3500000
        WHEN generate_series <= 500 THEN 2000000
        WHEN generate_series <= 1000 THEN 1000000
        ELSE 500000
    END,
    'SEAT-' || generate_series,
    'available'
FROM generate_series(1, 2000);

-- Insert tickets untuk Coldplay (Event ID: 2)
INSERT INTO tickets (event_id, category, price, seat_number, status)
SELECT 
    2,
    CASE 
        WHEN generate_series <= 100 THEN 'VVIP'
        WHEN generate_series <= 400 THEN 'VIP'
        WHEN generate_series <= 800 THEN 'CAT 1'
        ELSE 'CAT 2'
    END,
    CASE 
        WHEN generate_series <= 100 THEN 7500000
        WHEN generate_series <= 400 THEN 5000000
        WHEN generate_series <= 800 THEN 2500000
        ELSE 750000
    END,
    'CP-' || generate_series,
    'available'
FROM generate_series(1, 1500);

-- Insert tickets untuk Comic Con (Event ID: 3)
INSERT INTO tickets (event_id, category, price, seat_number, status)
SELECT 
    3,
    CASE 
        WHEN generate_series <= 200 THEN 'Premium'
        WHEN generate_series <= 500 THEN 'Regular'
        ELSE 'Student'
    END,
    CASE 
        WHEN generate_series <= 200 THEN 500000
        WHEN generate_series <= 500 THEN 300000
        ELSE 150000
    END,
    'CC-' || generate_series,
    'available'
FROM generate_series(1, 1000);

-- Insert tickets untuk EDC (Event ID: 4)
INSERT INTO tickets (event_id, category, price, seat_number, status)
SELECT 
    4,
    CASE 
        WHEN generate_series <= 100 THEN 'VIP Table'
        WHEN generate_series <= 500 THEN 'VIP Standing'
        ELSE 'General Admission'
    END,
    CASE 
        WHEN generate_series <= 100 THEN 5000000
        WHEN generate_series <= 500 THEN 2500000
        ELSE 800000
    END,
    'EDC-' || generate_series,
    'available'
FROM generate_series(1, 3000);

-- Update min_price based on actual ticket prices
UPDATE events SET min_price = (
    SELECT MIN(price) FROM tickets WHERE tickets.event_id = events.id
);

-- ==========================================
-- FUNCTION: Auto-expire pending bookings
-- ==========================================
CREATE OR REPLACE FUNCTION expire_pending_bookings()
RETURNS void AS $$
BEGIN
    -- Update expired bookings
    UPDATE bookings 
    SET status = 'expired', updated_at = NOW()
    WHERE status = 'pending' AND expires_at < NOW();
    
    -- Release tickets from expired bookings
    UPDATE tickets 
    SET status = 'available', booking_id = NULL, updated_at = NOW()
    WHERE booking_id IN (
        SELECT id FROM bookings WHERE status = 'expired'
    );
END;
$$ LANGUAGE plpgsql;

-- ==========================================
-- Info
-- ==========================================
DO $$
BEGIN
    RAISE NOTICE '==========================================';
    RAISE NOTICE 'Database initialized successfully!';
    RAISE NOTICE 'Events created: 4';
    RAISE NOTICE 'Total tickets: 7500';
    RAISE NOTICE '==========================================';
END $$;
