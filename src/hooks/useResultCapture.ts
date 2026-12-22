import { useEffect, useMemo, useRef, type RefObject } from 'react';
import {
  canShareTicketFile,
  captureNodeToJpeg,
  jpegFileFromDataUrl,
  type CaptureOptions,
} from '@/utils/captureToImage';
import type { MovieInfo, TicketComponents, TicketField } from '@/types';

/** 무드 청크를 기다리는 상한 — 청크 로드가 실패하면(오프라인 · 재배포 뒤 404) 무드는 끝내 붙지 않는다. */
export const MOOD_WAIT_MS = 10_000;

/** 미리 만든 저장 파일(#858). file이 있으면 [저장]은 await 없이 클릭 안에서 공유 시트를 연다. */
export interface PreparedSave {
  file: File | null;
  ready: Promise<File | null>;
}

/**
 * 결과 화면 캡처의 공용 바탕 — 저장 · 링크가 같이 쓴다.
 *
 * - **세대(token)**: 티켓 입력이 바뀌거나 결과 화면을 떠나면 세대가 올라간다. 조작은 시작할 때 세대를 쥐고,
 *   공유 · 내려받기 · 업로드 · 통보 같은 부수효과 직전마다 `isCurrent`로 확인해 옛 세대면 조용히 멈춘다.
 * - **조작 가드**: 같은 세대에서 저장 · 링크가 겹쳐 시작하지 않는다(#167 연타). 세대가 바뀌면 가드도 풀린다.
 * - **캡처 줄**: 미리 캡처 · 저장 · 링크가 같은 노드에 html-to-image를 동시에 돌리면 산출물이 깨진다(#167).
 *   모든 노드 캡처는 한 줄에 서고, 차례가 왔을 때 세대가 지났으면 돌지 않는다.
 * - **무드 준비**: 무드는 next/dynamic 청크라 아직 안 왔으면 래퍼가 비어 있다. 모든 캡처는 차례가 와도 무드가
 *   붙을 때까지 기다려 빈 티켓을 찍지 않는다. 기다림은 세대가 지나면(입력 변경 · 떠남) 풀리고 그 캡처는 돌지 않는다.
 *   상한(`MOOD_WAIT_MS`)이 지나도 비어 있으면 캡처가 실패로 끝난다 — 늦게라도 붙으면 다음 조작은 그대로 된다.
 * - **미리 캡처(#858)**: 공유 시트 환경이면 입력마다 저장본을 한 번 만들어 둔다.
 */
export interface ResultCapture {
  /** 지금 세대를 쥐고 조작 가드를 잡는다. 이미 진행 중이거나 노드가 없으면 null. */
  begin(): number | null;
  /** 가드를 놓는다 — 그새 세대가 바뀌어 새 조작이 잡았으면 건드리지 않는다. */
  release(token: number): void;
  /** 가드 없이 지금 세대만 읽는다(이미 발급된 링크 재사용처럼 캡처가 없는 조작). */
  current(): number;
  isCurrent(token: number): boolean;
  /** 줄에 서서 무드가 붙길 기다린 뒤 캡처한다. 기다림 · 캡처 전후에 세대가 지났으면 null, 무드가 끝내 안 붙으면 reject. */
  captureJpeg(token: number, options: CaptureOptions): Promise<string | null>;
  /** 지금 세대의 미리 만든 저장 파일. 없으면(다운로드 환경 · 떠남) null. */
  prepared(): PreparedSave | null;
}

interface CaptureInput {
  croppedImageUrl: string | null;
  movieInfo: MovieInfo;
  components: TicketComponents;
  fieldVisibility: Record<TicketField, boolean>;
}

export function useResultCapture(
  nodeRef: RefObject<HTMLDivElement | null>,
  { croppedImageUrl, movieInfo, components, fieldVisibility }: CaptureInput,
  save: CaptureOptions,
): ResultCapture {
  const epochRef = useRef(0);
  const busyRef = useRef<number | null>(null);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const preparedRef = useRef<PreparedSave | null>(null);
  // 지금 세대의 무드 준비 — 무드가 붙거나 세대 · 상한이 지나면 풀린다.
  const moodReadyRef = useRef<Promise<void>>(Promise.resolve());

  const api = useMemo<ResultCapture>(() => {
    const isCurrent = (token: number) => token === epochRef.current;
    return {
      begin() {
        if (!nodeRef.current || busyRef.current === epochRef.current) return null;
        busyRef.current = epochRef.current;
        return epochRef.current;
      },
      release(token) {
        if (busyRef.current === token) busyRef.current = null;
      },
      current: () => epochRef.current,
      isCurrent,
      captureJpeg(token, options) {
        const run = queueRef.current.then(async () => {
          if (!isCurrent(token)) return null;
          await moodReadyRef.current;
          const node = nodeRef.current;
          if (!isCurrent(token) || !node) return null;
          if (!node.firstElementChild) throw new Error('mood did not load');
          const dataUrl = await captureNodeToJpeg(node, options);
          return isCurrent(token) ? dataUrl : null;
        });
        queueRef.current = run.catch(() => undefined);
        return run;
      },
      prepared: () => preparedRef.current,
    };
  }, [nodeRef]);

  const { filename, width, height } = save;
  // 세대 + 무드 준비 + 미리 캡처. cleanup이 세대를 올리고 무드 기다림을 풀므로 입력 변경과 unmount가 같은 길로
  // 옛 조작을 멈춘다(기다리던 캡처 · [저장]이 매달리지 않는다).
  useEffect(() => {
    const token = epochRef.current;
    const node = nodeRef.current;
    let observer: MutationObserver | undefined;
    let stopWaiting: (() => void) | undefined;
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    moodReadyRef.current = !node || node.firstElementChild
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          const watcher = new MutationObserver(() => {
            if (!node.firstElementChild) return;
            watcher.disconnect();
            clearTimeout(waitTimer);
            resolve();
          });
          watcher.observe(node, { childList: true });
          observer = watcher;
          stopWaiting = resolve;
          waitTimer = setTimeout(resolve, MOOD_WAIT_MS);
        });
    preparedRef.current = null;
    if (node && canShareTicketFile()) {
      const entry: PreparedSave = { file: null, ready: Promise.resolve(null) };
      entry.ready = api.captureJpeg(token, { filename, width, height }).then(
        (dataUrl) => {
          if (!dataUrl || !api.isCurrent(token)) return null;
          entry.file = jpegFileFromDataUrl(dataUrl, filename);
          return entry.file;
        },
        (err) => {
          // 미리 캡처가 실패해도 [저장]은 누를 때 캡처하는 경로로 간다.
          console.error('[save:prepare]', err);
          return null;
        },
      );
      preparedRef.current = entry;
    }
    return () => {
      observer?.disconnect();
      clearTimeout(waitTimer);
      preparedRef.current = null;
      epochRef.current += 1;
      stopWaiting?.();
    };
  }, [croppedImageUrl, movieInfo, components, fieldVisibility, filename, width, height, nodeRef, api]);

  return api;
}
