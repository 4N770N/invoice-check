-- Money is always whole cents, so sums are exact.

CREATE TABLE customers (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE invoices (
  id               INTEGER PRIMARY KEY,
  number           INTEGER NOT NULL UNIQUE,
  customer_id      INTEGER NOT NULL REFERENCES customers(id),
  reference        TEXT NOT NULL UNIQUE,      -- what the payer should write on the payment
  amount_cents     INTEGER NOT NULL CHECK (amount_cents > 0),
  issued_on        TEXT NOT NULL,
  due_on           TEXT NOT NULL,
  installment_plan INTEGER NOT NULL DEFAULT 0 -- 1 = agreed to pay in parts
);

-- A payment is linked to an invoice only by its reference, as on a bank
-- statement. That is why a wrong reference leaves it without an invoice.
CREATE TABLE payments (
  id           INTEGER PRIMARY KEY,
  reference    TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  paid_on      TEXT NOT NULL,
  payer_name   TEXT NOT NULL,
  message      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX payments_by_reference ON payments(reference);

-- A suggested fix. It changes nothing until a person approves it.
CREATE TABLE proposals (
  id           INTEGER PRIMARY KEY,
  type         TEXT NOT NULL CHECK (type IN ('refund', 'match_payment', 'send_reminder')),
  invoice_id   INTEGER REFERENCES invoices(id),
  payment_id   INTEGER REFERENCES payments(id),
  amount_cents INTEGER,
  reason       TEXT NOT NULL,
  fingerprint  TEXT NOT NULL,                 -- what the data looked like when suggested
  status       TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected', 'applied')),
  created_at   TEXT NOT NULL,
  decided_at   TEXT,
  applied_at   TEXT
);

CREATE TABLE refunds (
  id           INTEGER PRIMARY KEY,
  payment_id   INTEGER NOT NULL REFERENCES payments(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  proposal_id  INTEGER NOT NULL UNIQUE REFERENCES proposals(id)
);

CREATE TABLE reminders (
  id          INTEGER PRIMARY KEY,
  invoice_id  INTEGER NOT NULL REFERENCES invoices(id),
  proposal_id INTEGER NOT NULL UNIQUE REFERENCES proposals(id)
);

-- Each payment with what is left of it after refunds.
CREATE VIEW net_payments AS
SELECT p.*, p.amount_cents - COALESCE((SELECT SUM(r.amount_cents) FROM refunds r WHERE r.payment_id = p.id), 0) AS net_cents
FROM payments p;

-- Wrong PINs in a row, so nobody can try them all.
CREATE TABLE pin_attempts (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  wrong        INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0     -- Unix time in seconds
);
INSERT INTO pin_attempts (id) VALUES (1);
