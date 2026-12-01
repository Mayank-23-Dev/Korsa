import base64
import json
import math
import os
import sys
import time
import numpy as np

# Disable hf_xet on Windows networks where Xet hangs at 0 bytes; use clean HTTPS caching
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

# Ensure stdout handles UTF-8 cleanly on Windows
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

SAMPLE_RATE = 16000
PRE_ROLL_SAMPLES = int(0.25 * SAMPLE_RATE)
MIN_INTERIM_SAMPLES = int(0.45 * SAMPLE_RATE)
SILENCE_FINALIZE_SAMPLES = int(0.75 * SAMPLE_RATE)
MAX_UTTERANCE_SAMPLES = int(12.0 * SAMPLE_RATE)
INTERIM_INTERVAL_SEC = 0.65
SPEECH_RMS_THRESHOLD = 0.011

DOMAIN_PROMPT = (
    "Operating systems, computer science, CPU scheduling, threads, mutex, semaphore, "
    "deadlock, paging, virtual memory, file systems, derivation, definition, 5 marks, 10 marks."
)

HALLUCINATION_EXACT = {
    "",
    "you",
    "you.",
    "thank you",
    "thank you.",
    "thanks for watching.",
    "thanks for watching",
    "bye.",
    "bye",
    "hmm",
    "uh",
    ".",
}


def emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def resample_linear(samples: np.ndarray, src_rate: int, dst_rate: int = SAMPLE_RATE) -> np.ndarray:
    if src_rate == dst_rate or len(samples) == 0:
        return samples
    out_len = max(1, int(round(len(samples) * dst_rate / src_rate)))
    x_old = np.linspace(0.0, 1.0, num=len(samples), endpoint=False)
    x_new = np.linspace(0.0, 1.0, num=out_len, endpoint=False)
    return np.interp(x_new, x_old, samples).astype(np.float32)


def transcribe_buffer(model, audio: np.ndarray, initial_prompt: str, beam_size: int = 1) -> str:
    if len(audio) < int(0.25 * SAMPLE_RATE):
        return ""
    segments, _ = model.transcribe(
        audio,
        language="en",
        beam_size=beam_size,
        best_of=1,
        temperature=0.0,
        condition_on_previous_text=False,
        no_speech_threshold=0.65,
        log_prob_threshold=-1.2,
        vad_filter=False,
        initial_prompt=initial_prompt,
    )
    parts = []
    for seg in segments:
        if getattr(seg, "no_speech_prob", 0.0) > 0.72:
            continue
        txt = (seg.text or "").strip()
        if txt:
            parts.append(txt)
    joined = " ".join(parts).strip()
    if joined.lower() in HALLUCINATION_EXACT:
        return ""
    return joined


def load_whisper_model():
    emit({"type": "status", "text": "Loading Whisper speech model..."})
    from faster_whisper import WhisperModel

    # Try base.en quantized int8 on CPU (fast ~150ms/chunk, zero CUDA DLL dependency issues)
    try:
        model = WhisperModel("base.en", device="cpu", compute_type="int8")
        return model, "whisper-base.en"
    except Exception:
        model = WhisperModel("tiny.en", device="cpu", compute_type="int8")
        return model, "whisper-tiny.en"


def main() -> int:
    try:
        model, model_name = load_whisper_model()
    except Exception as exc:
        emit({"type": "error", "error": f"Failed to initialize Whisper model: {exc}"})
        return 1

    emit({"type": "ready", "recognizer": model_name})

    active_chunks: list[np.ndarray] = []
    active_samples = 0
    has_speech = False
    silence_samples = 0
    last_interim_at = 0.0
    last_interim_text = ""
    recent_prompt_tail = ""

    def reset_utterance():
        nonlocal active_chunks, active_samples, has_speech, silence_samples, last_interim_text
        active_chunks = []
        active_samples = 0
        has_speech = False
        silence_samples = 0
        last_interim_text = ""

    def finalize_utterance():
        nonlocal recent_prompt_tail
        if not has_speech or active_samples < int(0.30 * SAMPLE_RATE):
            reset_utterance()
            return
        audio = np.concatenate(active_chunks)
        prompt = f"{DOMAIN_PROMPT} {recent_prompt_tail}".strip()
        text = transcribe_buffer(model, audio, prompt, beam_size=2)
        if text:
            emit({"type": "final", "text": text})
            words = text.split()
            recent_prompt_tail = " ".join(words[-16:])
        reset_utterance()

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception:
            continue

        cmd = msg.get("cmd")
        if cmd == "quit":
            finalize_utterance()
            emit({"type": "stopped"})
            break

        if cmd == "flush":
            finalize_utterance()
            continue

        if cmd == "pcm":
            b64 = msg.get("b64") or ""
            src_rate = int(msg.get("sampleRate") or SAMPLE_RATE)
            if not b64:
                continue
            raw_bytes = base64.b64decode(b64)
            chunk = np.frombuffer(raw_bytes, dtype=np.int16).astype(np.float32) / 32768.0
            if len(chunk) == 0:
                continue
            if src_rate != SAMPLE_RATE:
                chunk = resample_linear(chunk, src_rate, SAMPLE_RATE)

            rms = float(math.sqrt(float(np.mean(chunk * chunk))))
            active_chunks.append(chunk)
            active_samples += len(chunk)

            if rms >= SPEECH_RMS_THRESHOLD:
                has_speech = True
                silence_samples = 0
            else:
                if not has_speech:
                    # Keep only tiny pre-roll when waiting for user to start speaking
                    if active_samples > PRE_ROLL_SAMPLES:
                        joined = np.concatenate(active_chunks)[-PRE_ROLL_SAMPLES:]
                        active_chunks = [joined]
                        active_samples = len(joined)
                    continue
                silence_samples += len(chunk)

            now = time.monotonic()
            if active_samples >= MAX_UTTERANCE_SAMPLES or (
                has_speech and silence_samples >= SILENCE_FINALIZE_SAMPLES
            ):
                finalize_utterance()
                last_interim_at = now
                continue

            if (
                has_speech
                and active_samples >= MIN_INTERIM_SAMPLES
                and (now - last_interim_at) >= INTERIM_INTERVAL_SEC
            ):
                last_interim_at = now
                audio = np.concatenate(active_chunks)
                prompt = f"{DOMAIN_PROMPT} {recent_prompt_tail}".strip()
                interim_text = transcribe_buffer(model, audio, prompt, beam_size=1)
                if interim_text and interim_text != last_interim_text:
                    last_interim_text = interim_text
                    emit({"type": "interim", "text": interim_text})

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
