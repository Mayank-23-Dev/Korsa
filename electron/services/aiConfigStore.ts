import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import type { AiProviderConfig } from '../../src/types/study';

const require = createRequire(import.meta.url);

function getElectronSafeStorage(): {
  isEncryptionAvailable?: () => boolean;
  encryptString?: (plain: string) => Buffer;
  decryptString?: (buf: Buffer) => string;
} | null {
  try {
    const mod = require('electron') as { safeStorage?: unknown };
    return (mod?.safeStorage as ReturnType<typeof getElectronSafeStorage>) ?? null;
  } catch {
    return null;
  }
}

interface PersistedAiConfigFile {
  activeEngine: AiProviderConfig['activeEngine'];
  geminiModel: string;
  openaiBaseUrl: string;
  openaiModel: string;
  shareKeysWithPhone: boolean;
  encryptedGeminiKey?: string;
  plainGeminiKey?: string;
  encryptedOpenaiKey?: string;
  plainOpenaiKey?: string;
}

const DEFAULT_CONFIG: AiProviderConfig = {
  activeEngine: 'agy',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  openaiBaseUrl: 'https://api.groq.com/openai/v1',
  openaiApiKey: '',
  openaiModel: 'llama-3.3-70b-versatile',
  shareKeysWithPhone: true,
};

function encryptSecret(secret: string): { enc?: string; plain?: string } {
  if (!secret) return {};
  try {
    const ss = getElectronSafeStorage();
    if (ss?.isEncryptionAvailable?.() && ss.encryptString) {
      return { enc: ss.encryptString(secret).toString('base64') };
    }
  } catch {
    // Fallback outside Electron DPAPI (e.g. unit tests)
  }
  return { plain: secret };
}

function decryptSecret(enc?: string, plain?: string): string {
  if (enc) {
    try {
      const ss = getElectronSafeStorage();
      if (ss?.isEncryptionAvailable?.() && ss.decryptString) {
        return ss.decryptString(Buffer.from(enc, 'base64'));
      }
    } catch {
      // Ignore corrupt/unreadable encrypted blob
    }
  }
  return plain ?? '';
}

export class AiConfigStore {
  private readonly filePath: string;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'ai-config.json');
  }

  readConfig(): AiProviderConfig {
    if (!fs.existsSync(this.filePath)) {
      return { ...DEFAULT_CONFIG };
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as PersistedAiConfigFile;
      return {
        activeEngine: raw.activeEngine || 'agy',
        geminiApiKey: decryptSecret(raw.encryptedGeminiKey, raw.plainGeminiKey),
        geminiModel: raw.geminiModel || DEFAULT_CONFIG.geminiModel,
        openaiBaseUrl: raw.openaiBaseUrl || DEFAULT_CONFIG.openaiBaseUrl,
        openaiApiKey: decryptSecret(raw.encryptedOpenaiKey, raw.plainOpenaiKey),
        openaiModel: raw.openaiModel || DEFAULT_CONFIG.openaiModel,
        shareKeysWithPhone: raw.shareKeysWithPhone !== false,
      };
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  saveConfig(next: Partial<AiProviderConfig>): AiProviderConfig {
    const merged: AiProviderConfig = {
      ...this.readConfig(),
      ...next,
    };
    const gem = encryptSecret(merged.geminiApiKey.trim());
    const oai = encryptSecret(merged.openaiApiKey.trim());

    const payload: PersistedAiConfigFile = {
      activeEngine: merged.activeEngine,
      geminiModel: merged.geminiModel.trim() || DEFAULT_CONFIG.geminiModel,
      openaiBaseUrl: merged.openaiBaseUrl.trim() || DEFAULT_CONFIG.openaiBaseUrl,
      openaiModel: merged.openaiModel.trim() || DEFAULT_CONFIG.openaiModel,
      shareKeysWithPhone: merged.shareKeysWithPhone,
      ...(gem.enc ? { encryptedGeminiKey: gem.enc } : {}),
      ...(gem.plain ? { plainGeminiKey: gem.plain } : {}),
      ...(oai.enc ? { encryptedOpenaiKey: oai.enc } : {}),
      ...(oai.plain ? { plainOpenaiKey: oai.plain } : {}),
    };

    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(tmp, this.filePath);
    return this.readConfig();
  }
}
