import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PairManager } from '../pairManager';

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'korsa-pair-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('PairManager', () => {
  it('issues QR pairing info, redeems token once, verifies bearer token, and revokes cleanly', async () => {
    const pm = new PairManager(makeTmpDir());
    const info = await pm.issuePairingInfo({
      enabled: true,
      port: 4789,
      projectId: 'proj-os',
      projectName: 'CS303 - Operating System',
    });

    expect(info.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(info.code).toMatch(/^\d{3}-\d{3}$/);

    // First redemption succeeds
    const redeemed = pm.redeemPairingSecret({
      token: info.token,
      deviceLabel: 'Pixel Android',
    });
    expect(redeemed).not.toBeNull();
    expect(redeemed?.projectId).toBe('proj-os');
    expect(redeemed?.device.label).toBe('Pixel Android');

    // Second redemption with same single-use token must fail
    expect(pm.redeemPairingSecret({ token: info.token })).toBeNull();

    // Bearer token verifies
    const verified = pm.verifyBearerToken(redeemed!.deviceToken);
    expect(verified?.id).toBe(redeemed!.device.id);
    expect(pm.listDevices()).toHaveLength(1);

    // Revoking device invalidates bearer token immediately
    pm.revokeDevice(redeemed!.device.id);
    expect(pm.verifyBearerToken(redeemed!.deviceToken)).toBeNull();
    expect(pm.listDevices()).toHaveLength(0);
  });

  it('supports manual 6-digit pair code redemption', async () => {
    const pm = new PairManager(makeTmpDir());
    const info = await pm.issuePairingInfo({ enabled: true, port: 4789 });

    const redeemed = pm.redeemPairingSecret({
      code: info.code,
      deviceLabel: 'OnePlus Phone',
    });
    expect(redeemed).not.toBeNull();
    expect(pm.verifyBearerToken(redeemed!.deviceToken)?.label).toBe('OnePlus Phone');
  });
});
