import { useRef } from 'react';
import type { HistoryStack } from './useEditHistory';
import type { OcrUndoState } from './useOcrUndo';

interface StagingPhoto {
  beginStaging: () => void;
  cancelStaging: () => void;
  commitStaging: () => void;
}

interface ShellSnapshot<M> {
  history: HistoryStack;
  ocr: OcrUndoState;
  dockMode: M;
  /** 고른 무드로 새 문서를 이미 열었는가 — 첫 포스터 크롭이 실패하면 스냅샷만 서고 새 문서는 아직이다. */
  fresh: boolean;
  /** 이 스냅샷의 세대 — 비동기 첨부(포스터 크롭)가 돌아왔을 때 같은 시트인지 가린다. */
  session: number;
}

/**
 * 첨부 시트 스냅샷의 단일 조정자(S9 constraint-9, #849). 문서 수명은 photo의 staging(begin/cancel/commit)이 쥐고, 여기는 셸
 * 쪽 상태 — 실행 취소 스택 · OCR 되돌리기 · 도크 모드 — 를 같은 핸들러에서 같이 뜨고 되돌린다(startFreshDoc이 그 셋을
 * 갈아엎으므로 photo와 이 셋이 갈리면 시트를 닫아도 문서와 스택이 어긋난다). 진행 판정은 ref(동기)다 — photo.isStaging은 다음 렌더에야
 * 바뀌어 같은 핸들러 안에서 못 읽는다.
 */
export function useAttachStaging<M>({
  photo,
  history,
  ocr,
  dockMode,
  setDockMode,
}: {
  photo: StagingPhoto;
  history: { exportStack: () => HistoryStack; importStack: (stack: HistoryStack) => void };
  ocr: { exportState: () => OcrUndoState; importState: (state: OcrUndoState) => void };
  dockMode: M;
  setDockMode: (mode: M) => void;
}) {
  const snapRef = useRef<ShellSnapshot<M> | null>(null);
  const sessionRef = useRef(0);

  // 매 렌더 새 객체다 — 핸들러 안에서만 부르고 effect · useCallback 의존 배열에 넣지 않는다.
  return {
    /** 시트의 첨부 전에 스냅샷을 세운다(이미 섰으면 그대로). 이 스냅샷의 세대를 준다. */
    start(): number {
      if (!snapRef.current) {
        sessionRef.current += 1;
        snapRef.current = {
          history: history.exportStack(),
          ocr: ocr.exportState(),
          dockMode,
          fresh: false,
          session: sessionRef.current,
        };
        photo.beginStaging();
      }
      return snapRef.current.session;
    },
    /** 스냅샷이 서 있는가 — session을 주면 그 세대가 아직 살아 있는가(닫고 다시 연 시트는 다른 세대다). */
    isActive(session?: number): boolean {
      const snap = snapRef.current;
      return !!snap && (session === undefined || snap.session === session);
    },
    /** 고른 무드의 새 문서를 아직 안 열었으면 true를 주고 열었다고 적는다(첫 성공 첨부에서 한 번). */
    claimFresh(): boolean {
      const snap = snapRef.current;
      if (!snap || snap.fresh) return false;
      snap.fresh = true;
      return true;
    },
    /** 스냅샷으로 되돌린다 — 시트 닫기. 늦게 오는 OCR · KOBIS · IndexedDB는 photo가 세대로 버린다. */
    cancel(): void {
      const snap = snapRef.current;
      if (!snap) return;
      snapRef.current = null;
      photo.cancelStaging();
      history.importStack(snap.history);
      ocr.importState(snap.ocr);
      setDockMode(snap.dockMode);
    },
    /** '만들기' — 새 문서를 확정한다. 확정했으면 true. */
    commit(): boolean {
      if (!snapRef.current) return false;
      snapRef.current = null;
      photo.commitStaging();
      return true;
    },
  };
}
