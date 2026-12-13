import { useCallback, useEffect, useRef, useState } from "react";

export interface RecordingResult {
  blob: Blob;
  url: string;
  mimeType: string;
  durationMs: number;
}

function pickMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm"
  ];
  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return "";
}

export function useRecorder() {
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [result, setResult] = useState<RecordingResult | null>(null);
  const [supported, setSupported] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const timerRef = useRef(0);
  const mimeRef = useRef<string>("video/mp4");
  const stopResolveRef = useRef<((value: RecordingResult | null) => void) | null>(
    null
  );

  useEffect(() => {
    setSupported(pickMimeType() !== null);
  }, []);

  const start = useCallback((stream: MediaStream | null): boolean => {
    if (!stream) return false;
    const mimeType = pickMimeType();
    if (mimeType === null) {
      setSupported(false);
      return false;
    }

    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    chunksRef.current = [];
    setResult((previous) => {
      if (previous?.url) URL.revokeObjectURL(previous.url);
      return null;
    });
    setElapsedMs(0);
    mimeRef.current = mimeType || "video/mp4";

    let recorder: MediaRecorder | null = null;
    const attempts: (MediaRecorderOptions | undefined)[] = mimeType
      ? [
          { mimeType, videoBitsPerSecond: 4_000_000 },
          { mimeType },
          undefined
        ]
      : [undefined];
    for (const attempt of attempts) {
      try {
        recorder = attempt
          ? new MediaRecorder(stream, attempt)
          : new MediaRecorder(stream);
        break;
      } catch {
        // Some Safari versions reject bitrate or explicit codec options.
      }
    }
    if (!recorder) {
      setSupported(false);
      return false;
    }

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const durationMs = Date.now() - startedAtRef.current;
      window.clearInterval(timerRef.current);
      setRecording(false);
      setElapsedMs(durationMs);
      const blob = new Blob(chunksRef.current, {
        type: recorder.mimeType || mimeRef.current
      });
      if (blob.size < 1000) {
        stopResolveRef.current?.(null);
        stopResolveRef.current = null;
        return;
      }
      const next: RecordingResult = {
        blob,
        url: URL.createObjectURL(blob),
        mimeType: blob.type || mimeRef.current,
        durationMs
      };
      setResult((previous) => {
        if (previous?.url) URL.revokeObjectURL(previous.url);
        return next;
      });
      stopResolveRef.current?.(next);
      stopResolveRef.current = null;
    };
    recorder.onerror = () => {
      window.clearInterval(timerRef.current);
      setRecording(false);
      stopResolveRef.current?.(null);
      stopResolveRef.current = null;
    };

    recorderRef.current = recorder;
    startedAtRef.current = Date.now();
    try {
      recorder.start(1000);
    } catch (error) {
      console.error("录像启动失败", error);
      return false;
    }
    setRecording(true);
    timerRef.current = window.setInterval(() => {
      setElapsedMs(Date.now() - startedAtRef.current);
    }, 500);
    return true;
  }, []);

  const stop = useCallback((): Promise<RecordingResult | null> => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      return Promise.resolve(result);
    }
    return new Promise((resolve) => {
      stopResolveRef.current = resolve;
      // MediaRecorder.onstop can be swallowed if the OS interrupts capture.
      window.setTimeout(() => {
        if (stopResolveRef.current === resolve) {
          stopResolveRef.current = null;
          resolve(null);
        }
      }, 5000);
      try {
        recorder.stop();
      } catch {
        resolve(null);
      }
    });
  }, [result]);

  const clear = useCallback(() => {
    setResult((previous) => {
      if (previous?.url) URL.revokeObjectURL(previous.url);
      return null;
    });
    setElapsedMs(0);
  }, []);

  useEffect(() => {
    return () => {
      window.clearInterval(timerRef.current);
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore cleanup failures.
        }
      }
      if (result?.url) URL.revokeObjectURL(result.url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { recording, elapsedMs, result, supported, start, stop, clear };
}
