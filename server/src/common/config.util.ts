import * as fs from 'fs';
import { makeRandomString } from './crypto.util';

export interface AppConfig {
  port: number;
  mongoUrl: string;
  adminUsernames: string[];
  adminPassword: string;
  jwtSecret: string;
  encryptionKey: string;
  publicUrl: string;
  telemetryPollIntervalMs: number;
  disablePoller: boolean;
  corsOrigin: string;
}

let cachedConfig: AppConfig | null = null;
const ephemeralSecret = makeRandomString(48);

export function getAppConfig(): AppConfig {
  if (cachedConfig) return cachedConfig;

  let fileMongo = '';
  if (!process.env.MONGO_URL && fs.existsSync('config.json')) {
    try {
      const raw = JSON.parse(fs.readFileSync('config.json', 'utf-8'));
      fileMongo = raw.mongo || '';
    } catch {
      // ignore invalid local config.json
    }
  }

  const mongoUrl = process.env.MONGO_URL || fileMongo || 'mongodb://127.0.0.1:27017/clash-server';

  // Supports comma-separated usernames; default includes 'admin'.
  // For v1 upgrades, set ADMIN_USERNAME=<legacy-username> (or admin,<legacy-username>).
  const rawUsers = process.env.ADMIN_USERNAME || 'admin';
  const adminUsernames = rawUsers
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);

  const adminPassword = process.env.ADMIN_PASSWORD || process.env.PASSWD || 'admin';

  const jwtSecret =
    process.env.JWT_SECRET ||
    (adminPassword !== 'admin' ? `pm-jwt-${adminPassword}-${ephemeralSecret}` : ephemeralSecret);

  const encryptionKey =
    process.env.ENCRYPTION_KEY || process.env.JWT_SECRET || `pm-enc-${adminPassword}`;

  cachedConfig = {
    port: Number(process.env.PORT || 3020),
    mongoUrl,
    adminUsernames,
    adminPassword,
    jwtSecret,
    encryptionKey,
    publicUrl: (process.env.PUBLIC_URL || '').replace(/\/+$/, ''),
    telemetryPollIntervalMs: Number(process.env.TELEMETRY_POLL_INTERVAL_MS || 30000),
    disablePoller: process.env.DISABLE_POLLER === 'true' || process.env.NODE_ENV === 'test',
    corsOrigin: process.env.CORS_ORIGIN || '*',
  };

  return cachedConfig;
}

export function resetAppConfigCache(): void {
  cachedConfig = null;
}
