export interface Log {
  log(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

/** Structured JSON logs to stdout, one line per entry (used where Nest's JSON logger is not available). */
export function jsonLogger(service: string): Log {
  const write = (level: string, msg: string, ctx?: Record<string, unknown>) =>
    process.stdout.write(JSON.stringify({ level, time: new Date().toISOString(), service, msg, ...ctx }) + '\n');
  return {
    log: (m, c) => write('info', m, c),
    warn: (m, c) => write('warn', m, c),
    error: (m, c) => write('error', m, c),
  };
}
