import { test, expect } from '@playwright/test';
test('storage permits multipart preflights from both local web addresses', async ({
  request,
}) => {
  const url = `${process.env.S3_ENDPOINT ?? 'http://localhost:9000'}/cutline/cors-probe`;
  for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
    const response = await request.fetch(url, {
      method: 'OPTIONS',
      headers: {
        origin,
        'access-control-request-method': 'PUT',
        'access-control-request-headers': 'content-type,x-amz-checksum-sha256',
      },
    });
    expect(response.ok()).toBe(true);
    expect(response.headers()['access-control-allow-origin']).toBe(origin);
  }
  const forbidden = await request.fetch(url, {
    method: 'OPTIONS',
    headers: {
      origin: 'https://untrusted.example',
      'access-control-request-method': 'PUT',
    },
  });
  expect(forbidden.headers()['access-control-allow-origin']).toBeUndefined();
});
