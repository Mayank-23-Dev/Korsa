import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import type { CompanionPairInfo, PairedDeviceInfo } from '../../src/types/study';

interface StoredDeviceRecord extends PairedDeviceInfo {
  tokenHash: string;
}

interface PendingPairingSession {
  token: string;
  code: string;
  projectId?: string;
  projectName?: string;
  expiresAtMs: number;
}

const PAIR_TTL_MS = 5 * 60 * 1000;

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function normalizeCode(input: string): string {
  return input.replace(/[^0-9]/g, '');
}

/**
 * Collect non-internal IPv4 LAN addresses sorted by practical likelihood
 * (physical Wi-Fi / hotspot adapters first, virtual Docker/WSL adapters last).
 */
export function getLanUrls(port: number): string[] {
  const nets = os.networkInterfaces();
  const preferred: string[] = [];
  const secondary: string[] = [];

  for (const [ifaceName, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    const lowerName = ifaceName.toLowerCase();
    const isVirtual =
      lowerName.includes('vethernet') ||
      lowerName.includes('wsl') ||
      lowerName.includes('docker') ||
      lowerName.includes('vmware') ||
      lowerName.includes('virtualbox') ||
      lowerName.includes('loopback');

    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (addr.address.startsWith('169.254.')) continue; // link-local APIPA
      const url = `http://${addr.address}:${port}`;
      if (isVirtual) secondary.push(url);
      else preferred.push(url);
    }
  }

  return Array.from(new Set([...preferred, ...secondary]));
}

export class PairManager {
  private readonly storePath: string;
  private pendingSessions = new Map<string, PendingPairingSession>();

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.storePath = path.join(dataDir, 'paired-devices.json');
  }

  private readDevices(): StoredDeviceRecord[] {
    if (!fs.existsSync(this.storePath)) return [];
    try {
      return JSON.parse(fs.readFileSync(this.storePath, 'utf-8')) as StoredDeviceRecord[];
    } catch {
      return [];
    }
  }

  private writeDevices(list: StoredDeviceRecord[]): void {
    const tmp = `${this.storePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf-8');
    fs.renameSync(tmp, this.storePath);
  }

  listDevices(): PairedDeviceInfo[] {
    return this.readDevices().map(({ tokenHash: _hash, ...rest }) => rest);
  }

  revokeDevice(deviceId: string): void {
    const next = this.readDevices().filter((d) => d.id !== deviceId);
    this.writeDevices(next);
  }

  revokeAll(): void {
    this.writeDevices([]);
  }

  verifyBearerToken(rawToken: string | undefined): StoredDeviceRecord | null {
    if (!rawToken || rawToken.length < 16) return null;
    const hash = sha256Hex(rawToken);
    const list = this.readDevices();
    const hit = list.find((d) => d.tokenHash === hash);
    if (!hit) return null;

    // Touch lastSeenAt at most once per 30 seconds to minimize disk churn
    const nowMs = Date.now();
    const prevMs = new Date(hit.lastSeenAt).getTime();
    if (Number.isNaN(prevMs) || nowMs - prevMs > 30000) {
      hit.lastSeenAt = new Date(nowMs).toISOString();
      this.writeDevices(list);
    }
    return hit;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [k, s] of this.pendingSessions.entries()) {
      if (s.expiresAtMs <= now) {
        this.pendingSessions.delete(k);
      }
    }
  }

  async issuePairingInfo(opts: {
    enabled: boolean;
    port: number;
    projectId?: string;
    projectName?: string;
  }): Promise<CompanionPairInfo> {
    this.pruneExpired();

    const token = crypto.randomBytes(24).toString('base64url');
    const digits = String(crypto.randomInt(100000, 999999));
    const code = `${digits.slice(0, 3)}-${digits.slice(3)}`;
    const expiresAtMs = Date.now() + PAIR_TTL_MS;

    const session: PendingPairingSession = {
      token,
      code: digits,
      projectId: opts.projectId,
      projectName: opts.projectName,
      expiresAtMs,
    };
    this.pendingSessions.set(token, session);

    const urls = getLanUrls(opts.port);
    const primaryUrl = urls[0] ?? `http://127.0.0.1:${opts.port}`;
    const payloadObj = {
      v: 1,
      app: 'korsa',
      urls,
      token,
      code,
      ...(opts.projectId ? { projectId: opts.projectId } : {}),
      ...(opts.projectName ? { projectName: opts.projectName } : {}),
    };
    const qrPayload = JSON.stringify(payloadObj);
    const qrDataUrl = await QRCode.toDataURL(qrPayload, {
      width: 260,
      margin: 2,
      color: {
        dark: '#0a0b0e',
        light: '#ffffff',
      },
    });

    return {
      enabled: opts.enabled,
      port: opts.port,
      urls,
      token,
      code,
      projectId: opts.projectId,
      projectName: opts.projectName,
      expiresAt: new Date(expiresAtMs).toISOString(),
      qrPayload: `${primaryUrl}/#korsa-pair=${encodeURIComponent(qrPayload)}`,
      qrDataUrl,
      devices: this.listDevices(),
    };
  }

  redeemPairingSecret(input: {
    token?: string;
    code?: string;
    deviceLabel?: string;
  }): {
    device: PairedDeviceInfo;
    deviceToken: string;
    projectId?: string;
    projectName?: string;
  } | null {
    this.pruneExpired();

    let matched: PendingPairingSession | undefined;
    if (input.token) {
      matched = this.pendingSessions.get(input.token.trim());
    } else if (input.code) {
      const clean = normalizeCode(input.code);
      matched = Array.from(this.pendingSessions.values()).find((s) => s.code === clean);
    }

    if (!matched || matched.expiresAtMs <= Date.now()) {
      return null;
    }

    // Consume single-use session token immediately
    this.pendingSessions.delete(matched.token);

    const deviceToken = crypto.randomBytes(32).toString('base64url');
    const nowIso = new Date().toISOString();
    const record: StoredDeviceRecord = {
      id: `dev-${crypto.randomUUID().slice(0, 8)}`,
      label: (input.deviceLabel || 'Android Phone').slice(0, 60),
      createdAt: nowIso,
      lastSeenAt: nowIso,
      tokenHash: sha256Hex(deviceToken),
    };

    const existing = this.readDevices();
    this.writeDevices([record, ...existing]);

    const { tokenHash: _hash, ...publicDevice } = record;
    return {
      device: publicDevice,
      deviceToken,
      projectId: matched.projectId,
      projectName: matched.projectName,
    };
  }
}
