import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from './server.mjs';

try { loadEnvFile(fileURLToPath(new URL('./.env', import.meta.url))); }
catch (error) { if (error.code !== 'ENOENT') { console.error('本地 .env 配置无法读取，请检查文件格式。'); process.exit(1); } }
const demo = process.argv.includes('--demo');
const server = createStudioServer(demo ? { demo: true, dataDir: fileURLToPath(new URL('./data-demo', import.meta.url)) } : {});
const port = Number(process.env.PORT) || 54230;
server.once('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `本地端口 ${port} 已被占用，请先关闭已有服务后重启；保持地址不变才能继续访问此浏览器的草稿。` : '本地服务无法启动。');
  process.exitCode = 1;
});
server.on('listening', () => console.log(JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, pid: process.pid, project: fileURLToPath(new URL('.', import.meta.url)) })));
server.listen(port, '127.0.0.1');
