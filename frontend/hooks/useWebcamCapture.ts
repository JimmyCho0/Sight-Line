'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Minimal webcam helper for the memory correction UI (capture JPEG base64, no data URL prefix). */
export function useWebcamCapture() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    const v = videoRef.current;
    if (v) v.srcObject = null;
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    stopCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      const v = videoRef.current;
      if (v) {
        v.srcObject = stream;
        await v.play();
      }
    } catch {
      setCameraError('Allow camera access in your browser to use this.');
    }
  }, [stopCamera]);

  const captureFrame = useCallback((): string | null => {
    const v = videoRef.current;
    if (!v || v.videoWidth < 16) return null;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(v, 0, 0);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    const comma = dataUrl.indexOf(',');
    return comma >= 0 ? dataUrl.slice(comma + 1) : null;
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  return { videoRef, startCamera, stopCamera, captureFrame, cameraError };
}
