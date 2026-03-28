'use client';
import { useRef, useEffect, useCallback } from 'react';

export function useCamera(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  onError?: (msg: string) => void,
) {
  const streamRef = useRef<MediaStream | null>(null);

  const startCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err: unknown) {
      const name = err instanceof Error ? err.name : '';
      let msg = 'Could not access camera. Please grant permission and reload.';
      if (name === 'NotReadableError' || name === 'TrackStartError') {
        msg = 'Camera is in use by another app (Zoom, Teams, etc.). Close it and refresh.';
      } else if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        msg = 'Camera permission denied. Click the camera icon in the browser bar and allow access.';
      } else if (name === 'NotFoundError') {
        msg = 'No camera found. Plug in a webcam and refresh.';
      }
      console.error('Camera error:', err);
      onError?.(msg);
    }
  }, [videoRef, onError]);

  useEffect(() => {
    startCamera();
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [startCamera]);
}
