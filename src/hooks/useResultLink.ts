import { useCallback, useState } from 'react';
import { buildShareMessage, toNativeSharePayload } from '@/utils/shareMessage';
import type { LayoutId, MovieInfo } from '@/types';
import type { ResultCapture } from './useResultCapture';

interface LinkParams {
  capture: ResultCapture;
  movieInfo: MovieInfo;
  layout: { id: LayoutId; width: number; height: number };
  /** 복사 성공 통보. 옛 세대면 부르지 않는다. */
  onCopied: () => void;
  /** 누르는 순간 false, 발급 실패면 true. */
  onFailed: (failed: boolean) => void;
}

/**
 * [링크] · [공유] — 완성 티켓을 캡처 → /api/ticket 업로드로 /t/<id>를 발급한다(#91). 발급은 이 두 버튼을
 * 눌렀을 때만이다(#194, 비용 포스처) — 마운트 · 저장 · 입력 변경은 발급하지 않는다. 업로드 · 클립보드 ·
 * 공유 시트 · 통보 직전마다 세대를 확인해, 입력이 바뀌었거나 화면을 떠났으면 조용히 멈춘다.
 */
export function useResultLink({ capture, movieInfo, layout, onCopied, onFailed }: LinkParams) {
  const [permaLoading, setPermaLoading] = useState(false);
  const [permalink, setPermalink] = useState<string | null>(null);
  // 클립보드가 거부됐을 때만 보이는 대체 링크 칸(#138 항목1 · constraint-7). 값이 바뀔 때마다 포커스 · 전체 선택을
  // 다시 건다(constraint-18).
  const [fallbackNonce, setFallbackNonce] = useState(0);

  // 캡처 → 업로드 → URL. 성공이면 URL, 실패 · 옛 세대면 null(throw 안 함).
  const issuePermalink = useCallback(async (token: number): Promise<string | null> => {
    setPermaLoading(true);
    try {
      let dataUrl: string | null;
      try {
        // 공유용 블롭은 다운로드(pixelRatio 2·q0.95)보다 작게 캡처한다(#194) — OG 카드·랜딩 썸네일용.
        dataUrl = await capture.captureJpeg(token, {
          filename: `phototicket_${layout.id}.jpg`,
          width: layout.width,
          height: layout.height,
          pixelRatio: 1,
          quality: 0.82,
          sharpen: false,
        });
      } finally {
        // 캡처가 끝나면 가드를 놓는다 — 업로드 동안 [저장]은 버튼 비활성(permaLoading)이 막는다.
        capture.release(token);
      }
      // 캡처하는 동안 입력이 바뀌었거나 떠났으면 업로드하지 않는다.
      if (!dataUrl || !capture.isCurrent(token)) return null;
      const res = await fetch('/api/ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: dataUrl.split(',')[1] ?? '',
          title: movieInfo.title,
          titleOg: movieInfo.titleOg,
          releaseDate: movieInfo.releaseDate,
          layout: layout.id,
        }),
      });
      if (!res.ok) throw new Error(`ticket upload failed: ${res.status}`);
      const { id } = (await res.json()) as { id: string };
      // 업로드 중 내용이 바뀌었으면 이 URL은 옛 스냅샷이다 — 폐기한다(사용자가 다시 발급).
      if (!capture.isCurrent(token)) return null;
      const url = `${window.location.origin}/t/${id}`;
      setPermalink(url);
      return url;
    } catch (err) {
      console.error('[permalink]', err);
      if (capture.isCurrent(token)) onFailed(true);
      return null;
    } finally {
      // 옛 세대면 resetLink가 이미 풀었다.
      if (capture.isCurrent(token)) setPermaLoading(false);
    }
  }, [capture, layout.id, layout.width, layout.height, movieInfo.title, movieInfo.titleOg, movieInfo.releaseDate, onFailed]);

  // 복사 성공이면 통보, 거부(인앱 웹뷰·포커스 이탈)면 그 자리에 대체 링크 칸을 띄운다.
  const copyLink = useCallback(async (url: string, token = capture.current()) => {
    let copied: boolean;
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      copied = false;
    }
    if (!capture.isCurrent(token)) return;
    if (copied) {
      setFallbackNonce(0);
      onCopied();
    } else {
      setFallbackNonce((n) => n + 1);
    }
  }, [capture, onCopied]);

  // [링크] · [공유] 공통 — 경고를 지우고, 발급된 링크가 있으면 다시 쓰고 없으면 발급한다.
  const ensureLink = useCallback(async (): Promise<{ url: string; token: number } | null> => {
    onFailed(false);
    if (permalink) return { url: permalink, token: capture.current() };
    const token = capture.begin();
    if (token === null) return null;
    const url = await issuePermalink(token);
    return url && capture.isCurrent(token) ? { url, token } : null;
  }, [permalink, capture, issuePermalink, onFailed]);

  // [링크] — 링크가 없으면 발급하고, 있으면 지금 링크를 다시 복사한다.
  const handleLink = useCallback(async () => {
    const link = await ensureLink();
    if (link) await copyLink(link.url, link.token);
  }, [ensureLink, copyLink]);

  // [공유] — 링크가 없으면 먼저 발급. 발급이 실패하면 시트도 복사도 없이 경고만 남는다.
  const handleShare = useCallback(async () => {
    const link = await ensureLink();
    if (!link) return;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share(toNativeSharePayload(buildShareMessage(movieInfo, link.url)));
        return;
      } catch (err) {
        // 사용자가 시트를 닫으면(AbortError) 조용히 끝. 그 외 실패만 링크 복사로 대체.
        if (err instanceof Error && err.name === 'AbortError') return;
      }
      if (!capture.isCurrent(link.token)) return;
    }
    await copyLink(link.url, link.token);
  }, [ensureLink, movieInfo, capture, copyLink]);

  // 입력이 바뀌면 기존 링크는 옛 스냅샷을 가리키므로 비우고, 진행 중이던 발급은 즉시 풀어 버튼을 되살린다.
  const resetLink = useCallback(() => {
    setPermalink(null);
    setFallbackNonce(0);
    setPermaLoading(false);
  }, []);

  return { permalink, permaLoading, fallbackNonce, copyLink, handleLink, handleShare, resetLink };
}
