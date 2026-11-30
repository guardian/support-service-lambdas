import type { Handler } from 'aws-lambda';

interface SpendPayload {
	rows: [];
}

export const handler: Handler<SpendPayload, SpendPayload> = (event) => {
	console.log(event);
};
