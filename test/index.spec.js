import { env, exports } from 'cloudflare:workers';
import { reset } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('POG-Cache Worker', () => {
	const fetchBls = vi.fn();

	beforeEach(() => {
		fetchBls.mockReset().mockRejectedValue(new Error('Unexpected outbound request'));
		vi.stubGlobal('fetch', fetchBls);
	});

	afterEach(async () => {
		vi.unstubAllGlobals();
		await reset();
	});

	it('returns 404 for an unknown route', async () => {
		const response = await exports.default.fetch('https://example.com/');

		expect(response.status).toBe(404);
		expect(fetchBls).not.toHaveBeenCalled();
	});

	it('rejects a manual update without a bearer token', async () => {
		const response = await exports.default.fetch('https://example.com/update', { method: 'POST' });

		expect(response.status).toBe(401);
		expect(fetchBls).not.toHaveBeenCalled();
	});

	it('stores BLS data and the goods catalog in R2 after an authorized update', async () => {
		const seriesId = 'APU0000706111';
		const data = [{ year: '2025', period: 'M12', value: '4.25' }];

		fetchBls.mockImplementation(async (_url, { body }) => {
			const series = JSON.parse(body).seriesid.includes(seriesId) ? [{ seriesID: seriesId, data }] : [];
			return Response.json({ status: 'REQUEST_SUCCEEDED', Results: { series } });
		});

		const response = await exports.default.fetch('https://example.com/update', {
			method: 'POST',
			headers: { Authorization: `Bearer ${env.UPDATE_TOKEN}` },
		});

		expect(response.status).toBe(200);
		expect(fetchBls).toHaveBeenCalledTimes(5);
		for (const [url, request] of fetchBls.mock.calls) {
			expect(url).toBe('https://api.bls.gov/publicAPI/v2/timeseries/data/');
			expect(request.method).toBe('POST');
		}
		const chicken = await env.POGCACHE_R2_BUCKET.get('national/chicken.json');
		expect(await chicken?.json()).toMatchObject({ metadata: { seriesId }, data });
		expect(await env.POGCACHE_R2_BUCKET.head('goods.json')).not.toBeNull();
	});
});
