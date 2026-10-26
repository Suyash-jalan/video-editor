// Treat the two loopback spellings as aliases only on the configured port.
// Alternate ports and non-local origins still require explicit configuration.
export function allowedWebOrigins(configured: string): string[] {
  const url = new URL(configured);
  const origins = [url.origin];
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
    url.hostname = url.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
    origins.push(url.origin);
  }
  return origins;
}
export const isWebOrigin = (received: string, configured: string) =>
  allowedWebOrigins(configured).includes(received);
