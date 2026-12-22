// npm run demo: runs the full server with invented people, in a separate data folder.
import { fileURLToPath } from 'node:url';
process.env.SRV_DEMO = '1'; process.env.SRV_DATA_DIR ||= 'data-demo'; process.env.SRV_MASTER_KEY = Buffer.from('srv-plus-demo-key-not-secret-0000').subarray(0, 32).toString('base64');
process.argv[1] = fileURLToPath(new URL('./server.js', import.meta.url)); await import('./server.js');
