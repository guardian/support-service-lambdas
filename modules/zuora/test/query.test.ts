import { z } from 'zod';
import { doQuery, doQueryWithPageLimit, zoql, zoqlString } from '../src/query';
import { mockZuoraClient } from '../test/mocks/mockZuoraClient';

jest.mock('@modules/zuora/zuoraClient');

describe('doQuery', () => {
	const mockQuery = 'SELECT Id, Name FROM Account';
	const mockSchema = z.object({
		Id: z.string(),
		Name: z.string(),
	});

	// taken from unmerged PR #3955
	describe('zoql', () => {
		it('quotes interpolated values', () => {
			const accountNumber = 'A00123456';
			expect(
				zoql`select Id from Account where AccountNumber = ${accountNumber}`,
			).toBe("select Id from Account where AccountNumber = 'A00123456'");
		});

		it('escapes quotes and backslashes so a value cannot change the query', () => {
			const injected = `x' or Id != 'y\\`;
			expect(zoql`select Id from Account where Name = ${injected}`).toBe(
				`select Id from Account where Name = 'x\\' or Id != \\'y\\\\'`,
			);
			expect(zoqlString('say "hi"')).toBe(`'say \\"hi\\"'`);
		});

		it('rejects control characters', () => {
			expect(() => zoqlString('a\nb')).toThrow('control characters');
		});
	});

	describe('doQueryWithPageLimit', () => {
		const query = 'SELECT Id FROM Account';
		const recordSchema = z.object({ Id: z.string() });

		beforeEach(() => {
			mockZuoraClient.post.mockReset();
		});

		it('collects records across query and queryMore pages', async () => {
			mockZuoraClient.post
				.mockResolvedValueOnce({
					done: false,
					records: [{ Id: '1' }],
					queryLocator: 'page-2',
				})
				.mockResolvedValueOnce({
					done: false,
					records: [{ Id: '2' }],
					queryLocator: 'page-3',
				})
				.mockResolvedValueOnce({ done: true, records: [{ Id: '3' }] });
			await expect(
				doQueryWithPageLimit(mockZuoraClient, query, recordSchema, 3),
			).resolves.toEqual([{ Id: '1' }, { Id: '2' }, { Id: '3' }]);
			expect(mockZuoraClient.post).toHaveBeenNthCalledWith(
				1,
				'/v1/action/query',
				JSON.stringify({ queryString: query }),
				expect.anything(),
			);
			expect(mockZuoraClient.post).toHaveBeenNthCalledWith(
				2,
				'/v1/action/queryMore',
				JSON.stringify({ queryLocator: 'page-2' }),
				expect.anything(),
			);
			expect(mockZuoraClient.post).toHaveBeenNthCalledWith(
				3,
				'/v1/action/queryMore',
				JSON.stringify({ queryLocator: 'page-3' }),
				expect.anything(),
			);
		});

		it('allows completion exactly at the page limit', async () => {
			mockZuoraClient.post.mockResolvedValueOnce({
				done: true,
				records: [{ Id: '1' }],
			});
			await expect(
				doQueryWithPageLimit(mockZuoraClient, query, recordSchema, 1),
			).resolves.toEqual([{ Id: '1' }]);
			expect(mockZuoraClient.post).toHaveBeenCalledTimes(1);
		});

		it('throws instead of returning partial records at the page limit', async () => {
			mockZuoraClient.post.mockResolvedValueOnce({
				done: false,
				records: [{ Id: '1' }],
				queryLocator: 'page-2',
			});
			await expect(
				doQueryWithPageLimit(mockZuoraClient, query, recordSchema, 1),
			).rejects.toThrow('page limit');
			expect(mockZuoraClient.post).toHaveBeenCalledTimes(1);
		});

		it('rejects an incomplete page without a query locator', async () => {
			mockZuoraClient.post.mockResolvedValueOnce({ done: false, records: [] });
			await expect(
				doQueryWithPageLimit(mockZuoraClient, query, recordSchema, 2),
			).rejects.toThrow('query locator');
		});

		it('propagates a later page failure without returning earlier records', async () => {
			mockZuoraClient.post
				.mockResolvedValueOnce({
					done: false,
					records: [{ Id: '1' }],
					queryLocator: 'page-2',
				})
				.mockRejectedValueOnce(new Error('Page failed validation'));
			await expect(
				doQueryWithPageLimit(mockZuoraClient, query, recordSchema, 2),
			).rejects.toThrow('Page failed validation');
		});

		it('requires an explicit limit and rejects omission before querying', async () => {
			await expect(
				// @ts-expect-error maxPages must be explicitly provided.
				doQueryWithPageLimit(mockZuoraClient, query, recordSchema),
			).rejects.toThrow();
			expect(mockZuoraClient.post).not.toHaveBeenCalled();
		});

		it.each([0, -1, 1.5, Infinity, NaN])(
			'rejects invalid page limit %s before querying',
			async (limit) => {
				await expect(
					doQueryWithPageLimit(mockZuoraClient, query, recordSchema, limit),
				).rejects.toThrow();
				expect(mockZuoraClient.post).not.toHaveBeenCalled();
			},
		);
	});

	const mockSuccessfulResponse = {
		Id: '001',
		Name: 'Mock Account',
	};

	it('should execute query successfully and return parsed response', async () => {
		mockZuoraClient.post = jest.fn().mockResolvedValue(mockSuccessfulResponse);

		const response = await doQuery(mockZuoraClient, mockQuery, mockSchema);

		expect(response).toEqual(mockSuccessfulResponse);
		expect(mockZuoraClient.post).toHaveBeenCalledWith(
			'/v1/action/query',
			JSON.stringify({ queryString: mockQuery }),
			mockSchema,
		);
	});

	it('should handle different schema types', async () => {
		const complexSchema = z.object({
			Id: z.string(),
			Amount: z.number(),
			CreatedDate: z.string(),
			IsActive: z.boolean(),
		});
		const complexResponse = {
			Id: 'inv123',
			Amount: 99.99,
			CreatedDate: '2023-01-01',
			IsActive: true,
		};

		mockZuoraClient.post.mockResolvedValueOnce(complexResponse);

		const response = await doQuery(mockZuoraClient, mockQuery, complexSchema);

		expect(response).toEqual(complexResponse);
	});

	it('should throw an error if the zuora client throws an error', async () => {
		const errorMessage = 'Zuora API error';
		mockZuoraClient.post.mockRejectedValueOnce(new Error(errorMessage));

		await expect(
			doQuery(mockZuoraClient, mockQuery, mockSchema),
		).rejects.toThrow(errorMessage);
	});

	it('should pass through schema validation errors from zuora client', async () => {
		const validationError = new Error('Schema validation failed');
		mockZuoraClient.post.mockRejectedValueOnce(validationError);

		await expect(
			doQuery(mockZuoraClient, mockQuery, mockSchema),
		).rejects.toThrow('Schema validation failed');
	});
});
