import { expect, it } from 'vitest';
import { isWebOrigin } from './origin';
it('accepts configured loopback aliases while rejecting other ports and hosts', () => {
  expect(isWebOrigin('http://127.0.0.1:5173', 'http://localhost:5173')).toBe(
    true,
  );
  expect(isWebOrigin('http://localhost:5173', 'http://127.0.0.1:5173')).toBe(
    true,
  );
  for (const origin of [
    'http://127.0.0.1:5174',
    'https://localhost:5173',
    'http://localhost.evil.test:5173',
    'null',
  ])
    expect(isWebOrigin(origin, 'http://localhost:5173')).toBe(false);
  expect(isWebOrigin('https://evil.test', 'https://editor.example')).toBe(
    false,
  );
});
