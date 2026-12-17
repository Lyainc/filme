import { useCallback, useEffect, useState } from 'react';
import {
  canShareTicketFile,
  downloadJpegDataUrl,
  jpegFileFromDataUrl,
  shareTicketFile,
  type CaptureOptions,
} from '@/utils/captureToImage';
import type { ResultCapture } from './useResultCapture';

export type SaveState = 'idle' | 'loading' | 'success';

/** 저장 성공 체크가 머무는 시간(#826 S7 constraint-5, 약 1.5초). */
const SAVE_CHECK_MS = 1500;

interface SaveParams {
  capture: ResultCapture;
  options: CaptureOptions;
  shareTitle: string;
  /** 저장이 끝났을 때(공유 시트에서 보냄 · 내려받음). 취소 · 옛 세대면 부르지 않는다. */
  onSaved: () => void;
  /** 누르는 순간 null, 실패하면 true. */
  onFailed: (failed: boolean) => void;
}

/**
 * [저장] — 공유 시트 환경이면 OS 공유 시트(미리 만든 파일이 있으면 클릭 안에서, #858), 아니면 파일 내려받기
 * (#138 항목5). 서버에 닿지 않는다. 공유 · 내려받기 · 통보 직전마다 세대를 확인해, 입력이 바뀌었거나 화면을
 * 떠났으면 경고 · 통보 없이 멈춘다.
 */
export function useResultSave({ capture, options, shareTitle, onSaved, onFailed }: SaveParams) {
  const [saveState, setSaveState] = useState<SaveState>('idle');

  useEffect(() => {
    if (saveState !== 'success') return;
    const timer = setTimeout(() => setSaveState('idle'), SAVE_CHECK_MS);
    return () => clearTimeout(timer);
  }, [saveState]);

  const handleSave = useCallback(async () => {
    // 누르는 순간 경고를 지운다(constraint-6) — 다시 실패하면 아래 catch가 새 경고를 띄운다.
    onFailed(false);
    const token = capture.begin();
    if (token === null) return;
    setSaveState('loading');
    try {
      let saved: boolean;
      if (canShareTicketFile()) {
        // 미리 만든 파일이 있으면 shareTicketFile까지 await가 없다 — share가 클릭 안에서 불린다(#858). 아직
        // 만드는 중이면 끝나길 기다리고, 미리 캡처가 실패했으면 지금 캡처한다.
        const prepared = capture.prepared();
        let file = prepared?.file ?? null;
        if (!file && prepared) file = await prepared.ready;
        if (!file && capture.isCurrent(token)) {
          const dataUrl = await capture.captureJpeg(token, options);
          file = dataUrl ? jpegFileFromDataUrl(dataUrl, options.filename) : null;
        }
        // 시트를 닫으면(cancelled) 저장 안 한 것 — 통보 없이 원래대로.
        saved = !!file && capture.isCurrent(token) && (await shareTicketFile(file, shareTitle)) === 'shared';
      } else {
        const dataUrl = await capture.captureJpeg(token, options);
        saved = !!dataUrl && capture.isCurrent(token);
        if (saved) downloadJpegDataUrl(dataUrl!, options.filename);
      }
      if (!capture.isCurrent(token)) return;
      setSaveState(saved ? 'success' : 'idle');
      if (saved) onSaved();
    } catch (err) {
      // 무음 실패 제거(#414) — 실기기 재현 로그(console.error) 수집 경로는 그대로 둔다.
      console.error('[save]', err);
      if (!capture.isCurrent(token)) return;
      setSaveState('idle');
      onFailed(true);
    } finally {
      capture.release(token);
    }
  }, [capture, options, shareTitle, onSaved, onFailed]);

  // 입력이 바뀌면 진행 표시를 거둔다 — 옛 세대 조작은 위에서 조용히 멈춘다.
  const resetSave = useCallback(() => setSaveState('idle'), []);

  return { saveState, handleSave, resetSave };
}
