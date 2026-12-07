import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CheckCircle2,
  CloudOff,
  Copy,
  Check,
  HardDriveDownload,
  Laptop,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import type { CompanionPairInfo, StudyProject } from '@/types/study';
import {
  getMobilePairConnection,
  getMobileSyncStats,
  saveMobileAiConfig,
  saveMobilePairConnection,
  syncCourseFromLaptop,
  type CourseSyncProgress,
  type MobilePairConnection,
} from '@/lib/mobileVault';
import { getStudyAPI, isElectronDesktop, resolveReachableLaptopUrl } from '@/lib/studyApiClient';

interface ConnectPhoneModalProps {
  isOpen: boolean;
  initialProject?: StudyProject | null;
  allProjects?: StudyProject[];
  onClose: () => void;
  onSyncComplete?: (projectId?: string) => void;
}

interface ParsedQrPayload {
  urls: string[];
  token?: string;
  code?: string;
  projectId?: string;
  projectName?: string;
}

export function parseKorsaQrInput(rawText: string): ParsedQrPayload | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  try {
    let jsonStr = trimmed;
    const hashMarker = '#korsa-pair=';
    const markerIdx = trimmed.indexOf(hashMarker);
    if (markerIdx >= 0) {
      jsonStr = decodeURIComponent(trimmed.slice(markerIdx + hashMarker.length));
    }
    const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
    if (parsed && Array.isArray(parsed.urls) && (parsed.token || parsed.code)) {
      return {
        urls: parsed.urls.map(String),
        token: typeof parsed.token === 'string' ? parsed.token : undefined,
        code: typeof parsed.code === 'string' ? parsed.code : undefined,
        projectId: typeof parsed.projectId === 'string' ? parsed.projectId : undefined,
        projectName: typeof parsed.projectName === 'string' ? parsed.projectName : undefined,
      };
    }
  } catch {
    // Fall through to URL or IP:Code checks
  }
  return null;
}

export const ConnectPhoneModal: React.FC<ConnectPhoneModalProps> = ({
  isOpen,
  initialProject,
  allProjects = [],
  onClose,
  onSyncComplete,
}) => {
  const isDesktop = isElectronDesktop();
  const [selectedProjId, setSelectedProjId] = useState<string>(initialProject?.id ?? '');
  const [pairInfo, setPairInfo] = useState<CompanionPairInfo | null>(null);
  const [loadingQr, setLoadingQr] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Mobile scanner & sync states
  const [conn, setConn] = useState<MobilePairConnection | null>(null);
  const [onlineUrl, setOnlineUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [manualHost, setManualHost] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [syncProgress, setSyncProgress] = useState<CourseSyncProgress | null>(null);
  const [offlineStats, setOfflineStats] = useState<{ fileCount: number; totalBytes: number; dirty: boolean } | null>(
    null,
  );
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    setScanning(false);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setSelectedProjId(initialProject?.id ?? '');
      setStatusError(null);
      setStatusNotice(null);
    } else {
      stopCamera();
    }
  }, [isOpen, initialProject?.id, stopCamera]);

  // Desktop: fetch QR for selected course (or All Courses)
  const loadDesktopPairInfo = useCallback(async (projId: string) => {
    setLoadingQr(true);
    setStatusError(null);
    try {
      const proj = allProjects.find((p) => p.id === projId);
      const info = await getStudyAPI().companion.getPairInfo(proj?.id, proj?.name);
      setPairInfo(info);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to start companion server.');
    } finally {
      setLoadingQr(false);
    }
  }, [allProjects]);

  useEffect(() => {
    if (!isOpen) return;
    if (isDesktop) {
      void loadDesktopPairInfo(selectedProjId);
    } else {
      void (async () => {
        const curConn = await getMobilePairConnection();
        setConn(curConn);
        if (curConn?.activeUrl) setManualHost(curConn.activeUrl);
        if (initialProject?.id) {
          setOfflineStats(await getMobileSyncStats(initialProject.id));
        }
        const live = await resolveReachableLaptopUrl(curConn);
        setOnlineUrl(live);
      })();
    }
  }, [isOpen, isDesktop, selectedProjId, initialProject?.id, loadDesktopPairInfo]);

  const redeemAndSync = useCallback(
    async (payload: ParsedQrPayload) => {
      setStatusError(null);
      setStatusNotice('Connecting to laptop Korsa...');
      let activeUrl: string | null = null;
      type RedeemResponsePayload = {
        deviceToken: string;
        projectId?: string;
        projects?: StudyProject[];
        aiConfig?: Parameters<typeof saveMobileAiConfig>[0];
      };
      let redeemData: RedeemResponsePayload | null = null;

      for (const candidateUrl of payload.urls) {
        const cleanUrl = candidateUrl.replace(/\/+$/, '');
        try {
          const res = await fetch(`${cleanUrl}/api/pair/redeem`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              token: payload.token,
              code: payload.code,
              deviceLabel: navigator.userAgent.includes('Android') ? 'Android Phone' : 'Mobile Device',
            }),
          });
          if (res.ok) {
            activeUrl = cleanUrl;
            redeemData = (await res.json()) as RedeemResponsePayload;
            break;
          }
          if (res.status === 401) {
            throw new Error('QR code or 6-digit code expired/already used. Click Refresh QR on laptop.');
          }
        } catch (err) {
          if (err instanceof Error && err.message.includes('expired')) throw err;
        }
      }

      if (!activeUrl || !redeemData) {
        throw new Error(
          'Could not reach Korsa Desktop. Ensure phone and laptop are on the same Wi-Fi or hotspot.',
        );
      }

      const newConn: MobilePairConnection = {
        urls: payload.urls,
        activeUrl,
        deviceToken: redeemData.deviceToken,
        pairedAt: new Date().toISOString(),
      };
      await saveMobilePairConnection(newConn);
      setConn(newConn);
      setOnlineUrl(activeUrl);

      if (redeemData.aiConfig) {
        await saveMobileAiConfig(redeemData.aiConfig);
      }

      const targetsToSync = redeemData.projectId
        ? [redeemData.projectId]
        : (redeemData.projects ?? []).map((p) => p.id);

      for (const pid of targetsToSync) {
        setStatusNotice('Downloading course PDFs, notes & chats for offline use...');
        await syncCourseFromLaptop(newConn, pid, setSyncProgress);
      }

      if (targetsToSync[0]) {
        setOfflineStats(await getMobileSyncStats(targetsToSync[0]));
      }
      setStatusNotice('Synced! All PDFs, notes, flashcards & chats are stored offline on your phone.');
      onSyncComplete?.(targetsToSync[0]);
    },
    [onSyncComplete],
  );

  // Mobile live camera QR scan loop
  const startCameraScan = async () => {
    setStatusError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatusError('Camera access unavailable here. Enter IP address & 6-digit code below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setScanning(true);

      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });
    } catch (err) {
      setStatusError(
        `Camera permission denied (${err instanceof Error ? err.message : 'blocked'}). Use 6-digit code below.`,
      );
    }
  };

  useEffect(() => {
    if (!scanning) return;
    let timerId = 0;
    let stopped = false;

    const tick = () => {
      if (stopped) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
        const scale = Math.min(1, 480 / video.videoWidth);
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imgData.data, imgData.width, imgData.height);
          if (code?.data) {
            const parsed = parseKorsaQrInput(code.data);
            if (parsed) {
              stopCamera();
              void redeemAndSync(parsed).catch((err) =>
                setStatusError(err instanceof Error ? err.message : 'Sync failed.'),
              );
              return;
            }
          }
        }
      }
      timerId = window.setTimeout(tick, 120);
    };

    timerId = window.setTimeout(tick, 120);
    return () => {
      stopped = true;
      window.clearTimeout(timerId);
    };
  }, [scanning, stopCamera, redeemAndSync]);

  const handleManualConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawHost = manualHost.trim().replace(/\/+$/, '');
    const hostUrl = /^https?:\/\//i.test(rawHost) ? rawHost : `http://${rawHost}:4789`;
    try {
      await redeemAndSync({
        urls: [hostUrl],
        code: manualCode.trim(),
        projectId: initialProject?.id,
      });
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to connect.');
    }
  };

  const handleResyncCourse = async () => {
    if (!conn || !initialProject?.id) return;
    setStatusError(null);
    try {
      const liveUrl = await resolveReachableLaptopUrl(conn);
      if (!liveUrl) {
        setStatusError('Laptop is currently unreachable on Wi-Fi. Offline vault stays intact.');
        return;
      }
      const nextConn = { ...conn, activeUrl: liveUrl };
      await syncCourseFromLaptop(nextConn, initialProject.id, setSyncProgress);
      setOfflineStats(await getMobileSyncStats(initialProject.id));
      setStatusNotice('Two-way sync complete!');
      onSyncComplete?.(initialProject.id);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Sync failed.');
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="titlebar-no-drag animate-fade-in fixed inset-x-0 bottom-0 top-[52px] z-50 flex items-center justify-center bg-black/80 p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="animate-scale-in flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121317] shadow-[0_24px_64px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.06)]"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#14161b] px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04]">
              {isDesktop ? (
                <QrCode className="h-3.5 w-3.5 text-[#6094ff]" />
              ) : (
                <Smartphone className="h-3.5 w-3.5 text-[#6094ff]" />
              )}
            </div>
            <h3 className="font-display text-[15px] font-semibold tracking-tight text-white">
              {isDesktop ? 'Connect Android Phone (QR Sync)' : 'Phone Sync & Offline Vault'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/[0.18] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {statusError && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
              {statusError}
            </div>
          )}
          {statusNotice && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-[#34d399]">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{statusNotice}</span>
            </div>
          )}

          {isDesktop ? (
            <>
              {/* Course Workspace Selector */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] p-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-white">QR Sync Target</div>
                  <div className="text-[11px] text-[#71717a]">
                    Pick a single Course Workspace or sync all courses at once
                  </div>
                </div>
                <select
                  value={selectedProjId}
                  onChange={(e) => setSelectedProjId(e.target.value)}
                  className="h-8 rounded-xl border border-white/[0.1] bg-[#16181f] px-3 text-xs font-medium text-white focus:border-[#4f7cff] focus:outline-none"
                >
                  <option value="">All Course Workspaces ({allProjects.length})</option>
                  {allProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {pairInfo && (
                <div className="grid gap-5 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5 sm:grid-cols-[220px_1fr]">
                  <div className="flex flex-col items-center justify-center rounded-2xl bg-white p-3 shadow-lg">
                    {loadingQr ? (
                      <div className="flex h-[196px] w-[196px] items-center justify-center text-xs text-stone-600">
                        Generating QR...
                      </div>
                    ) : (
                      <img src={pairInfo.qrDataUrl} alt="Korsa QR Code" className="h-[196px] w-[196px]" />
                    )}
                  </div>

                  <div className="flex flex-col justify-between space-y-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-[#34d399]">
                          <Wifi className="h-3 w-3" />
                          <span>Ready on Port {pairInfo.port}</span>
                        </span>
                        {pairInfo.projectName && (
                          <span className="truncate rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium text-[#7aa8ff]">
                            {pairInfo.projectName}
                          </span>
                        )}
                      </div>

                      <h4 className="mt-2.5 font-display text-sm font-semibold text-white">
                        Scan in Korsa Android App (No Login)
                      </h4>
                      <p className="mt-1 text-xs leading-relaxed text-[#9ca3af]">
                        Downloads all course PDFs, notes, Study Notebook, Flashcards, diagrams, and AI settings directly onto your phone so you can study offline even when this laptop is powered off.
                      </p>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <div className="rounded-xl border border-white/[0.1] bg-[#0e1015] px-3 py-1.5">
                          <div className="text-[10px] uppercase tracking-wider text-[#71717a]">Pair Code</div>
                          <div className="font-mono text-base font-bold tracking-widest text-white">
                            {pairInfo.code}
                          </div>
                        </div>
                        {pairInfo.urls[0] && (
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(pairInfo.urls[0]).catch(() => {});
                              setCopiedUrl(true);
                              setTimeout(() => setCopiedUrl(false), 1500);
                            }}
                            className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 text-xs text-stone-200 hover:bg-white/[0.08]"
                          >
                            {copiedUrl ? (
                              <Check className="h-3.5 w-3.5 text-[#34d399]" />
                            ) : (
                              <Copy className="h-3.5 w-3.5 text-[#8b94a5]" />
                            )}
                            <span className="font-mono text-[11px]">{pairInfo.urls[0]}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-white/[0.07] pt-3">
                      <span className="text-[11px] text-[#71717a]">Single-use QR expires in 5 min</span>
                      <button
                        type="button"
                        onClick={() => void loadDesktopPairInfo(selectedProjId)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 text-xs font-medium text-white hover:bg-white/[0.08]"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Refresh QR</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Paired Devices List */}
              <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">
                    Paired Phones ({pairInfo?.devices.length ?? 0})
                  </span>
                  {pairInfo && pairInfo.devices.length > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        const next = await getStudyAPI().companion.revokeAll();
                        setPairInfo((p) => (p ? { ...p, devices: next } : p));
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-red-400 hover:text-red-300"
                    >
                      <ShieldAlert className="h-3 w-3" />
                      <span>Revoke All</span>
                    </button>
                  )}
                </div>
                {!pairInfo || pairInfo.devices.length === 0 ? (
                  <p className="text-xs text-[#71717a]">
                    No phones paired yet. Open Korsa APK on your phone and scan this QR code.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {pairInfo.devices.map((dev) => (
                      <div
                        key={dev.id}
                        className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2 text-xs"
                      >
                        <div>
                          <div className="font-medium text-white">{dev.label}</div>
                          <div className="text-[11px] text-[#71717a]">
                            Last seen: {new Date(dev.lastSeenAt).toLocaleString()}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            const next = await getStudyAPI().companion.revokeDevice(dev.id);
                            setPairInfo((p) => (p ? { ...p, devices: next } : p));
                          }}
                          className="rounded-lg p-1.5 text-[#71717a] hover:bg-red-500/15 hover:text-red-400"
                          title="Revoke device access"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Android / Mobile View: Camera QR Scanner + Offline Vault Stats */
            <div className="space-y-4">
              {initialProject && offlineStats && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.05]">
                      <HardDriveDownload className="h-4 w-4 text-[#34d399]" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-white">{initialProject.name}</div>
                      <div className="text-[11px] tabular-nums text-[#9ca3af]">
                        {offlineStats.fileCount} files cached ({(offlineStats.totalBytes / (1024 * 1024)).toFixed(1)} MB)
                        {offlineStats.dirty ? ' • Unsynced mobile edits' : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium ${
                        onlineUrl
                          ? 'bg-emerald-500/15 text-[#34d399]'
                          : 'bg-white/[0.06] text-[#9ca3af]'
                      }`}
                    >
                      {onlineUrl ? <Laptop className="h-3 w-3" /> : <CloudOff className="h-3 w-3" />}
                      <span>{onlineUrl ? 'Laptop Online' : 'Offline Mode'}</span>
                    </span>
                    {conn && (
                      <button
                        type="button"
                        onClick={handleResyncCourse}
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-3 text-xs font-semibold text-white"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Sync Now</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {syncProgress && syncProgress.phase !== 'done' && (
                <div className="space-y-1.5 rounded-xl border border-[#4f7cff]/30 bg-[#4f7cff]/10 p-3">
                  <div className="flex justify-between text-xs font-medium text-white">
                    <span>
                      {syncProgress.phase === 'merging'
                        ? 'Pushing phone changes...'
                        : `Downloading ${syncProgress.currentFile ?? 'course files'}...`}
                    </span>
                    <span className="tabular-nums">
                      {syncProgress.completed}/{syncProgress.total}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-[#4f7cff] transition-[width]"
                      style={{
                        width: `${Math.round((syncProgress.completed / Math.max(1, syncProgress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {scanning ? (
                <div className="space-y-2 rounded-2xl border border-white/[0.1] bg-black p-3">
                  <video ref={videoRef} playsInline muted className="h-64 w-full rounded-xl object-cover" />
                  <canvas ref={canvasRef} className="hidden" />
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="h-9 w-full rounded-xl border border-white/[0.1] bg-white/[0.06] text-xs font-medium text-white"
                  >
                    Stop Camera
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={startCameraScan}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
                >
                  <Camera className="h-4 w-4" />
                  <span>Scan Course QR Code with Camera</span>
                </button>
              )}

              <form
                onSubmit={handleManualConnect}
                className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4"
              >
                <div className="text-xs font-medium text-stone-200">Or Enter Laptop IP &amp; Pair Code</div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    value={manualHost}
                    onChange={(e) => setManualHost(e.target.value)}
                    placeholder="e.g. http://192.168.1.12:4789"
                    className="h-9 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 text-xs text-white placeholder-[#71717a] focus:border-[#4f7cff] focus:outline-none"
                  />
                  <input
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    placeholder="6-digit code (e.g. 482-910)"
                    className="h-9 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 font-mono text-xs text-white placeholder-[#71717a] focus:border-[#4f7cff] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="h-9 w-full rounded-xl border border-white/[0.1] bg-white/[0.06] text-xs font-medium text-white hover:bg-white/[0.1]"
                >
                  Connect &amp; Download Full Course Offline
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
