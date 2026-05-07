import { startServer } from '../web/server.js';

export function runUI(port = 7890): void {
  startServer(port);
}
