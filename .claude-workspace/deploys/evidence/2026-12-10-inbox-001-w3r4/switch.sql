INSERT INTO inbox_enabled_restaurants (restaurant_id, note)
  VALUES ('2e578557-e903-4b1d-877e-598b43956c39', 'INBOX-001 pilot') ON CONFLICT (restaurant_id) DO NOTHING
  RETURNING restaurant_id, enabled_at;
