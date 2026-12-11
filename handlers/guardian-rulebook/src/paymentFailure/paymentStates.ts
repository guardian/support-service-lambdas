export const observedZuoraPaymentStates = `
ranked_invoice_payment_attempts AS (
  SELECT ip.invoice_id, ip.payment_id,
    ROW_NUMBER() OVER (
      PARTITION BY ip.invoice_id ORDER BY ip.created_date DESC, ip.payment_id DESC
    ) AS attempt_rank
  FROM payment_attempt ip
  JOIN report_invoices inv ON inv.invoice_id = ip.invoice_id
),
observed_zuora_payment_states AS (
  SELECT
    ip.invoice_id,
    CASE
      WHEN pm.type = 'BankTransfer' THEN 'Direct Debit'
      WHEN pm.type IN ('CreditCard', 'CreditCardReferenceTransaction') THEN 'Card'
      WHEN pm.type = 'PayPal' THEN 'PayPal'
      ELSE 'Unknown payment method'
    END AS payment_method,
    CASE
      WHEN p.status = 'Error' THEN 'failed'
      WHEN p.status = 'Processing' THEN 'pending'
      WHEN p.status = 'Processed' AND pm.type = 'BankTransfer' THEN
        CASE p.gateway_state
          WHEN 'Submitted' THEN 'pending'
          WHEN 'Settled' THEN 'settled'
          WHEN 'FailedToSettle' THEN 'failed'
          ELSE 'unknown'
        END
      WHEN p.status = 'Processed'
        AND pm.type IN ('CreditCard', 'CreditCardReferenceTransaction', 'PayPal') THEN 'settled'
      ELSE 'unknown'
    END AS payment_state
  FROM ranked_invoice_payment_attempts ip
  LEFT JOIN payment p ON p.id = ip.payment_id
  LEFT JOIN payment_method pm ON pm.id = p.payment_method_id
  WHERE ip.attempt_rank = 1
)`;
