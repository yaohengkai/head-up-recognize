import { useCallback, useEffect, useRef, useState } from "react";

export type CameraFacing = "environment" | "user";

export interface CameraDevice {
  deviceId: string;
  label: string;
}

export interface CameraError {
  title: string;
  detail: string;
  canRetry: boolean;
}

interface CameraState {
  active: boolean;
  starting: boolean;
  facing: CameraFacing;
  devices: CameraDevice[];
  error: CameraError | null;
  resolution: string | null;
}

const INITIAL_STATE: CameraState = {
  active: false,
  starting: false,
  facing: "environment",
  devices: [],
  error: null,
  resolution: null
};

export function describeCameraError(error: unknown): CameraError {
  const name = error instanceof DOMException ? error.name : "";
  if (!window.isSecureContext) {
    return {
      title: "需要 HTTPS 才能调用摄像头",
      detail:
        "iPhone 只允许安全网页访问相机。请通过 HTTPS 域名打开，或使用本机 localhost 预览。",
      canRetry: false
    };
  }
  if (name === "NotAllowedError" || name === "SecurityError") {
    return {
      title: "相机权限被拒绝",
      detail:
        "请到 iPhone 设置 → Safari 浏览器（从主屏幕打开则为对应 App）→ 相机中改为「允许」，然后重试；也可以在 Safari 地址栏左侧的「ᴀA」→ 网站设置中允许相机。",
      canRetry: true
    };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return {
      title: "没有找到可用的摄像头",
      detail: "请确认 iPhone 相机没有被其他 App 占用，然后重试。",
      canRetry: true
    };
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return {
      title: "摄像头暂时不可用",
      detail: "相机可能正被其他 App 使用。关闭其他相机应用后重试。",
      canRetry: true
    };
  }
  return {
    title: "无法打开摄像头",
    detail: error instanceof Error ? error.message : "发生未知错误，请重试。",
    canRetry: true
  };
}

export function useCamera(videoRef: React.RefObject<HTMLVideoElement | null>) {
  const [state, setState] = useState<CameraState>(INITIAL_STATE);
  const streamRef = useRef<MediaStream | null>(null);
  const facingRef = useRef<CameraFacing>("environment");

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setState((previous) => ({ ...previous, active: false, resolution: null }));
  }, [videoRef]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const devices = all
        .filter((device) => device.kind === "videoinput")
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || `摄像头 ${index + 1}`
        }));
      setState((previous) => ({ ...previous, devices }));
    } catch {
      // Device labels are optional.
    }
  }, []);

  const start = useCallback(
    async (options?: { facing?: CameraFacing; deviceId?: string }) => {
      const video = videoRef.current;
      if (!video) throw new Error("视频组件尚未就绪");
      if (!navigator.mediaDevices?.getUserMedia) {
        const error = describeCameraError(
          new DOMException("getUserMedia unavailable", "NotSupportedError")
        );
        setState((previous) => ({ ...previous, error, starting: false }));
        throw new Error(error.detail);
      }

      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setState((previous) => ({
        ...previous,
        active: false,
        starting: true,
        error: null
      }));

      const facing = options?.facing ?? facingRef.current;
      facingRef.current = facing;
      const videoConstraints: MediaTrackConstraints = {
        facingMode: { ideal: facing },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30, max: 30 }
      };
      if (options?.deviceId) {
        videoConstraints.deviceId = { exact: options.deviceId };
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: false
          });
        } catch (firstError) {
          // Some iPhones reject frameRate/resolution hints; retry minimal.
          if (
            firstError instanceof DOMException &&
            (firstError.name === "OverconstrainedError" ||
              firstError.name === "NotReadableError")
          ) {
            stream = await navigator.mediaDevices.getUserMedia({
              video: options?.deviceId
                ? { deviceId: { exact: options.deviceId } }
                : { facingMode: { ideal: facing } },
              audio: false
            });
          } else {
            throw firstError;
          }
        }

        streamRef.current = stream;
        video.srcObject = stream;
        video.muted = true;
        video.playsInline = true;
        await video.play().catch(() => undefined);

        const track = stream.getVideoTracks()[0];
        const settings = track?.getSettings();
        const resolution =
          settings?.width && settings?.height
            ? `${settings.width}×${settings.height}`
            : null;

        track?.addEventListener("ended", () => {
          setState((previous) => ({
            ...previous,
            active: false,
            error: {
              title: "相机连接已断开",
              detail: "可能是系统回收了相机权限，请重新开启。",
              canRetry: true
            }
          }));
        });

        setState((previous) => ({
          ...previous,
          active: true,
          starting: false,
          facing,
          error: null,
          resolution
        }));
        void refreshDevices();
        return stream;
      } catch (error) {
        const cameraError = describeCameraError(error);
        setState((previous) => ({
          ...previous,
          active: false,
          starting: false,
          error: cameraError
        }));
        throw error;
      }
    },
    [refreshDevices, videoRef]
  );

  const switchCamera = useCallback(async () => {
    const next: CameraFacing = facingRef.current === "environment" ? "user" : "environment";
    return start({ facing: next });
  }, [start]);

  useEffect(() => {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.addEventListener) return;
    const onChange = () => void refreshDevices();
    mediaDevices.addEventListener("devicechange", onChange);
    return () => mediaDevices.removeEventListener("devicechange", onChange);
  }, [refreshDevices]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  return {
    ...state,
    stream: streamRef.current,
    start,
    stop,
    switchCamera,
    refreshDevices
  };
}
