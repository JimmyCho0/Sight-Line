'use client';
import { useCallback } from 'react';
import { CAPTURE_WIDTH, CAPTURE_HEIGHT, JPEG_QUALITY } from '@/lib/constants';

export function useFrameCapture(videoRef: React.RefObject<HTMLVideoElement | null>) {
  const captureFrame = useCallback((): string => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) throw new Error('Camera not ready.');

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.min(CAPTURE_WIDTH / vw, CAPTURE_HEIGHT / vh);
    const cw = Math.round(vw * scale);
    const ch = Math.round(vh * scale);

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(video, 0, 0, cw, ch);

    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    // Strip the data:image/jpeg;base64, prefix
    return dataUrl.split(',')[1];
  }, [videoRef]);

  return { captureFrame };
}
