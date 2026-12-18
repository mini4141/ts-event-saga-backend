import { createServer } from 'node:http';

/**
 * Mock card network. Rules by the card's last four digits:
 *   0001 -> declined at authorisation (nothing is held)
 *   0002 -> authorised, then declined at capture (the saga must release the hold)
 *   anything else -> approved
 */
const log = (msg: string, ctx: Record<string, unknown>) =>
  process.stdout.write(JSON.stringify({ level: 'info', time: new Date().toISOString(), service: 'card-mock', msg, ...ctx }) + '\n');

const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
    return;
  }
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const op = req.url?.slice(1);
    if (req.method !== 'POST' || (op !== 'authorize' && op !== 'capture')) {
      res.writeHead(404).end();
      return;
    }
    const { cardLast4, amountMinor } = JSON.parse(raw || '{}') as { cardLast4?: string; amountMinor?: number };
    const declined = (op === 'authorize' && cardLast4 === '0001') || (op === 'capture' && cardLast4 === '0002');
    const body = declined ? { approved: false, reason: op === 'capture' ? 'capture_declined' : 'insufficient_funds' } : { approved: true };
    log('card network decision', { op, cardLast4, amountMinor, approved: body.approved });
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
});

server.listen(Number(process.env.PORT ?? 3005), () => log('card mock listening', { port: process.env.PORT ?? 3005 }));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
