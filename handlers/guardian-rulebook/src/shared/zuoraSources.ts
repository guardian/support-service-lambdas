const tables = {
	sub: ['subscription', 'id, name, status, is_latest_version'],
	plan: ['rate_plan', 'subscription_id, product_id, amendment_type'],
	product: ['product', 'id, name'],
	invoice: ['invoice', 'id, due_date, balance, status, amount'],
	item: ['invoice_item', 'invoice_id, subscription_id'],
	payment_attempt: ['invoice_payment', 'invoice_id, payment_id, created_date'],
	payment: ['payment', 'id, status, gateway_state, payment_method_id'],
	payment_method: ['payment_method', 'id, type'],
} as const;

export const zuoraSources = Object.entries(tables)
	.map(
		([alias, [table, columns]]) => `${alias} AS (
  SELECT ${columns}
  FROM \`datatech-fivetran.zuora.${table}\`
  WHERE NOT _fivetran_deleted
)`,
	)
	.join(',\n');
