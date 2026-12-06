/**
 * PM2 — produção Pharma BI
 * Uso: pm2 start ecosystem.config.cjs
 */
module.exports = {
  apps: [
    {
      name: "pharma-bi",
      cwd: "/var/www/pharma-bi",
      script: "server/_core/index.ts",
      interpreter: "node",
      interpreter_args: "--import tsx --max-old-space-size=768",
      instances: 1,
      exec_mode: "fork",
      max_memory_restart: "900M",
      kill_timeout: 10_000,
      time: true,
      env: {
        NODE_ENV: "production",
        PORT: "3002",
      },
    },
  ],
};
