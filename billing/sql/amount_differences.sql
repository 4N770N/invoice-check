-- Invoices where the payments don't add up to the invoiced amount.
--
-- Same JOIN and GROUP BY as in duplicates.sql, but compared by the sum.
-- Two cases are left out: invoices paid twice (duplicates.sql has those),
-- and invoices still being paid on an agreed instalment plan.
SELECT i.id                     AS invoice_id,
       i.number                 AS invoice_number,
       c.name                   AS customer,
       GROUP_CONCAT(p.id)       AS payment_ids,
       i.amount_cents           AS invoiced_cents,
       SUM(p.net_cents)         AS paid_cents
FROM invoices i
JOIN customers c    ON c.id = i.customer_id
JOIN net_payments p ON p.reference = i.reference
WHERE p.net_cents > 0
GROUP BY i.id
HAVING SUM(p.net_cents) <> i.amount_cents
   AND SUM(p.net_cents = i.amount_cents) < 2
   AND NOT (i.installment_plan = 1 AND SUM(p.net_cents) < i.amount_cents)
ORDER BY i.number;
