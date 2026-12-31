import './env.ts';
import './demo.css';
import { startServer } from './server.ts';

await startServer();
document.querySelector('.demo-loading')?.remove();
await import('../web/src/main.tsx');
