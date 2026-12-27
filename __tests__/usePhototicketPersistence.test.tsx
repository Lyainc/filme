/**
 * #310 — 입력값 자동 영속 → 명시적 임시저장/초기화 전환.
 * #436 — #310이 폐지한 자동저장을 enabled 토글(기본 ON) 뒤에 되살림. saveDraft()/clearDraft()
 * 명시적 진입점은 그대로 유지되고, 그 위에 디바운스 자동저장 레이어가 얹힌다.
 *
 * 이전(#178)엔 movieInfo/components/fieldVisibility 변경마다 400ms 디바운스로 무조건
 * localStorage에 썼다. saveDraft()/clearDraft() 명시적 함수로 대체되며:
 *  - 쓰기는 saveDraft() 호출 시에만, 디바운스 없이 즉시 일어난다.
 *  - clearDraft()가 저장 키를 지우고 상태를 INITIAL_STATE로 되돌리는, 이전엔 없던 진입점을 제공한다.
 * 마운트 시 자동 복원(loadPersisted)은 이 이슈의 스코프 밖 — 그대로 유지되고 아래 테스트도 이를 검증한다.
 */
import { afterEach, describe, expect, test, mock, jest } from 'bun:test';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { INITIAL_STATE, usePhototicket } from '../src/hooks/usePhototicket';
import { useExportReady } from '../src/hooks/useExportReady';
import { defaultIntensityForTexture, LEGACY_TEXTURE_MIGRATION } from '../src/utils/textureRecipes';

const KEY = 'filme:phototicket:v1';
const AUTOSAVE_KEY = 'filme:autosave:v1';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  // 아래 fake-timer 테스트가 실패해도 다음 테스트로 새는 걸 막는다 — 다른 파일 컨벤션과 통일(#190 nit).
  jest.useRealTimers();
});

describe('#310 usePhototicket saveDraft/clearDraft', () => {
  test('saveDraft()는 디바운스 없이 즉시 movieInfo/components/fieldVisibility를 저장한다(포스터 제외)', () => {
    const { result } = renderHook(() => usePhototicket());
    act(() => {
      result.current.updateMovieInfo({ title: '기생충' });
      result.current.updateComponents({ themeColor: '#8E4E69' });
    });
    // 업데이트 직후엔 saveDraft를 부르기 전이라 아직 아무것도 안 쓰여 있어야 한다.
    expect(window.localStorage.getItem(KEY)).toBeNull();

    act(() => {
      result.current.saveDraft();
    });
    // 디바운스가 없으므로 waitFor 없이 동기로 즉시 읽힌다.
    const saved = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    expect(saved.movieInfo?.title).toBe('기생충');
    expect(saved.components?.themeColor).toBe('#8E4E69');
    // 포스터(croppedImageUrl)·recommendedColors는 직렬화 대상이 아니다.
    expect(saved.croppedImageUrl).toBeUndefined();
    expect(saved.recommendedColors).toBeUndefined();
  });

  test('#651 — 디바운스(1s) 안에 탭을 벗어나면(visibilitychange hidden) 대기 중인 자동저장이 기다리지 않고 즉시 flush된다', () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => usePhototicket());
    act(() => {
      result.current.updateMovieInfo({ title: '기생충' });
    });
    // 디바운스가 아직 안 끝난 시점 — 탭이 보이는 동안엔 저장되지 않아야 한다.
    act(() => jest.advanceTimersByTime(300));
    expect(window.localStorage.getItem(KEY)).toBeNull();

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });

    const saved = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    expect(saved.movieInfo?.title).toBe('기생충');
    expect(result.current.lastSavedAt).not.toBeNull();
  });

  test('#651 — 디바운스 대기 중 autoSaveEnabled를 끄면(toggleAutoSave) 그 뒤 탭을 벗어나도 저장을 강행하지 않는다', () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => usePhototicket());
    act(() => {
      result.current.updateMovieInfo({ title: '기생충' });
    });
    act(() => jest.advanceTimersByTime(300));
    act(() => {
      result.current.toggleAutoSave();
    });
    expect(result.current.autoSaveEnabled).toBe(false);

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });

    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(result.current.lastSavedAt).toBeNull();
  });

  test('#651 시나리오② — 슬라이더 드래그처럼 dirtyTick이 쉬지 않고 갱신돼도(매번 디바운스보다 짧은 간격) AUTOSAVE_MAX_WAIT_MS(5s) 안에 강제로 flush된다', () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => usePhototicket());
    const TICK_INTERVAL_MS = 400; // 디바운스(1000ms)보다 짧은 간격 — 상한이 없으면 매번 재예약돼 영원히 저장 안 됨.
    const TICKS_BEFORE_CAP = 12; // 12 * 400ms = 4800ms, 아직 상한(5000ms) 전.
    for (let i = 0; i < TICKS_BEFORE_CAP; i += 1) {
      act(() => {
        result.current.updateComponents({ themeColor: `#${String(i % 10).repeat(6)}` });
      });
      act(() => jest.advanceTimersByTime(TICK_INTERVAL_MS));
    }
    // 4800ms 시점 — 매 tick이 디바운스를 재시작시켜서 상한 전엔 아직 저장되지 않아야 한다.
    expect(window.localStorage.getItem(KEY)).toBeNull();

    // 드래그가 계속된다고 가정하고 한 번 더 갱신 — 상한까지 남은 200ms만큼만 지연이 걸려야 한다.
    act(() => {
      result.current.updateComponents({ themeColor: '#ffffff' });
    });
    act(() => jest.advanceTimersByTime(TICK_INTERVAL_MS));

    const saved = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    expect(saved.components?.themeColor).toBe('#ffffff');
    expect(result.current.lastSavedAt).not.toBeNull();
  });

  test('#651 — autoSaveEnabled를 끄고 상한(5s)보다 오래 있다가 다시 켜도, 정지 시간이 경과로 잡혀 즉시 강제 저장되지 않고 새 디바운스 창을 받는다', () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => usePhototicket());
    act(() => {
      result.current.updateMovieInfo({ title: '기생충' });
    });
    // 디바운스가 끝나기 전에 끈다 — 예약된 타이머가 취소된다.
    act(() => jest.advanceTimersByTime(200));
    act(() => {
      result.current.toggleAutoSave();
    });
    expect(result.current.autoSaveEnabled).toBe(false);

    // 꺼진 채로 상한(5000ms)을 훌쩍 넘겨 흘려보낸다 — firstDirtyAt이 리셋 안 되면 이 정지 시간이
    // 그대로 "경과"로 잡혀, 다시 켰을 때 상한을 이미 넘긴 것처럼 오판한다.
    act(() => jest.advanceTimersByTime(6000));
    expect(window.localStorage.getItem(KEY)).toBeNull();

    act(() => {
      result.current.toggleAutoSave();
    });
    expect(result.current.autoSaveEnabled).toBe(true);
    // 재활성화 직후 — 새 디바운스(1000ms)가 아직 안 끝났으니 저장되지 않아야 한다. firstDirtyAt이
    // 안 리셋됐다면 remaining이 이미 음수라 delay=0으로 여기서 즉시 저장돼버렸을 것이다.
    act(() => jest.advanceTimersByTime(10));
    expect(window.localStorage.getItem(KEY)).toBeNull();

    act(() => jest.advanceTimersByTime(1000));
    const saved = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    expect(saved.movieInfo?.title).toBe('기생충');
  });

  test('#436 — autoSaveEnabled 기본 ON: 상태 변경 후 디바운스(1000ms)가 지나면 saveDraft() 없이도 자동 저장된다', () => {
    // 마운트 시점(초기 상태)의 디바운스 타이머부터 fake로 잡아야 실타이머와 안 섞인다.
    jest.useFakeTimers();
    const { result } = renderHook(() => usePhototicket());
    act(() => {
      result.current.updateMovieInfo({ title: '기생충' });
    });
    act(() => jest.advanceTimersByTime(1000));
    const saved = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    expect(saved.movieInfo?.title).toBe('기생충');
    expect(result.current.lastSavedAt).not.toBeNull();
  });

  test('#436 — toggleAutoSave()로 끄면 상태 변경 + 디바운스 경과해도 저장되지 않는다', () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => usePhototicket());
    act(() => {
      result.current.toggleAutoSave();
    });
    expect(result.current.autoSaveEnabled).toBe(false);

    act(() => {
      result.current.updateMovieInfo({ title: '기생충' });
    });
    act(() => jest.advanceTimersByTime(2000));
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  test('#436 — toggleAutoSave()는 디바운스 없이 즉시 별도 키(filme:autosave:v1)에 취향값을 저장한다', () => {
    const { result } = renderHook(() => usePhototicket());
    act(() => {
      result.current.toggleAutoSave();
    });
    expect(window.localStorage.getItem(AUTOSAVE_KEY)).toBe('0');
    expect(result.current.autoSaveEnabled).toBe(false);

    act(() => {
      result.current.toggleAutoSave();
    });
    expect(window.localStorage.getItem(AUTOSAVE_KEY)).toBe('1');
    expect(result.current.autoSaveEnabled).toBe(true);
  });

  test('#436 — autoSaveEnabled 취향값은 마운트 시 별도 키에서 복원된다(옛 툴바 위치 키 선례)', async () => {
    window.localStorage.setItem(AUTOSAVE_KEY, '0');
    const { result } = renderHook(() => usePhototicket());
    await waitFor(() => {
      expect(result.current.autoSaveEnabled).toBe(false);
    });
  });

  test('마운트 시 저장분을 복원한다(자동 복원은 이번 스코프 밖 — 그대로 유지)', async () => {
    window.localStorage.setItem(KEY, JSON.stringify({
      movieInfo: { title: '복원된제목' },
      components: { texture: 'vintage' },
      fieldVisibility: { actors: true },
    }));
    const { result } = renderHook(() => usePhototicket());
    await waitFor(() => {
      // 얕은 병합 — 저장에 없는 필드는 INITIAL 기본값 유지. 레거시 단일 texture는 {material,
      // coating}로 매핑돼 복원된다(#475 c4).
      expect(result.current.state.movieInfo.title).toBe('복원된제목');
      expect(result.current.state.components.material).toBe('vintage');
      expect(result.current.state.components.coating).toBe('none');
      expect(result.current.state.components.layout).toBe('minimal');
      expect(result.current.state.fieldVisibility.actors).toBe(true);
    });
  });

  test('#864 — 타입이 틀린 저장 필드만 버리고 나머지는 복원한다', async () => {
    window.localStorage.setItem(KEY, JSON.stringify({
      movieInfo: { title: 123, theater: 'CGV 강남' },
      components: { layout: '없는무드', themeColor: '#8E4E69' },
      fieldVisibility: { seat: 'yes', runtime: false },
    }));
    const { result } = renderHook(() => usePhototicket());
    await waitFor(() => {
      expect(result.current.state.movieInfo.theater).toBe('CGV 강남');
    });
    const { movieInfo, components, fieldVisibility } = result.current.state;
    expect(movieInfo.title).toBe('');
    expect(components.themeColor).toBe('#8E4E69');
    expect(components.layout).toBe('minimal');
    expect(fieldVisibility.runtime).toBe(false);
    expect(fieldVisibility.seat).toBe(true);
    const ready = renderHook(() => useExportReady({ state: result.current.state }));
    expect(ready.result.current).toBe(false);
  });

  test('#864 — components가 객체가 아니어도 기본값으로 복원한다', async () => {
    for (const components of ['x', 1, null, ['minimal']]) {
      window.localStorage.setItem(KEY, JSON.stringify({ movieInfo: { title: '기생충' }, components }));
      const { result, unmount } = renderHook(() => usePhototicket());
      await waitFor(() => {
        expect(result.current.state.movieInfo.title).toBe('기생충');
      });
      expect(result.current.state.components).toEqual(INITIAL_STATE.components);
      unmount();
    }
  });

  test('#475 c4 — 레거시 단일 texture 8종이 저장분 복원 시 migration_map대로 {material, coating}에 매핑된다', async () => {
    for (const [legacyTexture, mapped] of Object.entries(LEGACY_TEXTURE_MIGRATION)) {
      window.localStorage.clear();
      window.localStorage.setItem(KEY, JSON.stringify({
        movieInfo: {},
        components: { texture: legacyTexture, textureIntensity: 0.42 },
        fieldVisibility: {},
      }));
      const { result, unmount } = renderHook(() => usePhototicket());
      await waitFor(() => {
        expect(result.current.state.components.material).toBe(mapped.material);
        expect(result.current.state.components.coating).toBe(mapped.coating);
      });
      // 강도는 코팅형 레거시 값이면 coatingIntensity로, 재질형이면 materialIntensity로 실린다.
      const onCoating = ['none', 'hologram', 'metal', 'scodix'].includes(legacyTexture);
      if (onCoating) {
        expect(result.current.state.components.coatingIntensity).toBe(0.42);
      } else {
        expect(result.current.state.components.materialIntensity).toBe(0.42);
      }
      unmount();
    }
  });

  test('saveDraft()는 업로드 로고 blob: URL을 비운다(chain·format 둘 다)', () => {
    const { result } = renderHook(() => usePhototicket());
    act(() => {
      result.current.updateComponents({
        chain: 'blob:abc', chainLabel: 'CGV',
        format: 'blob:def', formatLabel: 'IMAX',
      });
    });
    // saveDraft는 별도 act로 — 같은 act 안에서 부르면 위 setState가 아직 반영 안 된
    // result.current 클로저(구 state)를 읽어버린다(renderHook 재렌더 경계 유의).
    act(() => {
      result.current.saveDraft();
    });
    const saved = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    expect(saved.components?.chain).toBe('');
    expect(saved.components?.format).toBe('');
    expect(saved.components?.chainLabel).toBe('CGV'); // 라벨은 유지
    expect(saved.components?.formatLabel).toBe('IMAX');
  });

  test('손상된 저장 데이터는 무시하고 INITIAL로 시작', () => {
    window.localStorage.setItem(KEY, 'not-json{');
    const { result } = renderHook(() => usePhototicket());
    // throw 없이 기본값으로 마운트.
    expect(result.current.state.movieInfo.title).toBe('');
  });

  test('clearDraft()는 저장 키를 지우고 상태를 INITIAL_STATE로 되돌린다', () => {
    window.localStorage.setItem(KEY, JSON.stringify({
      movieInfo: { title: '기생충' },
      components: { texture: 'vintage' },
      fieldVisibility: { actors: true },
    }));
    const { result } = renderHook(() => usePhototicket());
    act(() => {
      result.current.updateMovieInfo({ title: '또 다른 제목', seat: 'H12' });
      result.current.updateFieldVisibility({ actors: true });
    });
    expect(result.current.state.movieInfo.title).toBe('또 다른 제목');

    act(() => {
      result.current.clearDraft();
    });

    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(result.current.state.movieInfo.title).toBe('');
    expect(result.current.state.movieInfo.seat).toBe('');
    expect(result.current.state.components.material).toBe('original');
    expect(result.current.state.components.coating).toBe('gloss');
    expect(result.current.state.croppedImageUrl).toBeNull();
  });

  test('clearDraft() 후 coating 전환 시 그 coating 기본 강도가 적용된다 — 강도 touchedRef도 리셋(#434 PR #472 P1, #475 축분리)', () => {
    const { result } = renderHook(() => usePhototicket());
    // 강도 슬라이더 직접 조작 → coatingIntensityTouchedRef=true
    act(() => {
      result.current.updateComponents({ coating: 'hologram', coatingIntensity: 0.3 });
    });
    expect(result.current.state.components.coatingIntensity).toBe(0.3);

    // 초기화 — 강도 touched도 리셋되어야 한다(밝기와 대칭)
    act(() => {
      result.current.clearDraft();
    });

    // 초기화 후 coating 전환 → 그 coating 기본 강도 적용. touched가 리셋 안 됐으면 이 분기가 스킵돼
    // 리셋 후 값(INITIAL 1.0)이 남는다 — 그게 버그였다.
    act(() => {
      result.current.updateComponents({ coating: 'metal' });
    });
    expect(result.current.state.components.coatingIntensity).toBe(defaultIntensityForTexture('metal'));
  });

  test('clearDraft()는 남아있던 croppedImageUrl을 revoke한다(handleImageUpload와 동일 패턴)', () => {
    const revoked: string[] = [];
    const origRevoke = URL.revokeObjectURL;
    URL.revokeObjectURL = mock((u: string) => revoked.push(u));

    const { result } = renderHook(() => usePhototicket());
    act(() => {
      result.current.handleImageUpload('blob:mock/poster');
    });
    expect(result.current.state.croppedImageUrl).toBe('blob:mock/poster');

    act(() => {
      result.current.clearDraft();
    });
    expect(revoked).toEqual(['blob:mock/poster']);
    expect(result.current.state.croppedImageUrl).toBeNull();

    URL.revokeObjectURL = origRevoke;
  });

  test('claude-review PR #488 P1 — clearDraft() 후 자동저장 디바운스가 지나도 지운 저장 키가 재생성되지 않는다', () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => usePhototicket());
    act(() => {
      result.current.updateMovieInfo({ title: '기생충' });
    });
    act(() => {
      result.current.clearDraft();
    });
    expect(window.localStorage.getItem(KEY)).toBeNull();
    act(() => jest.advanceTimersByTime(1000));
    // clearDraft는 dirtyTick을 안 건드리므로 autosave effect가 재발동하지 않아야 한다.
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  test('claude-review PR #488 P1 — 마운트 복원 직후 편집 없이 디바운스가 지나도 자동저장이 발동하지 않는다', async () => {
    jest.useFakeTimers();
    window.localStorage.setItem(KEY, JSON.stringify({
      movieInfo: { title: '복원된제목' },
      components: {},
      fieldVisibility: {},
    }));
    const { result } = renderHook(() => usePhototicket());
    await waitFor(() => {
      expect(result.current.state.movieInfo.title).toBe('복원된제목');
    });
    act(() => jest.advanceTimersByTime(1000));
    expect(result.current.lastSavedAt).toBeNull();
  });

  test('claude-review PR #488 2차 P1 — 자동저장 디바운스 대기 중 restoreSnapshot(undo)이 끼어들어도 예약된 저장은 undo 이전이 아니라 최신(복원된) state를 저장한다', () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => usePhototicket());
    const initialSnapshot = {
      movieInfo: result.current.state.movieInfo,
      components: result.current.state.components,
      fieldVisibility: result.current.state.fieldVisibility,
    };

    act(() => {
      result.current.updateMovieInfo({ title: '기생충' });
    });
    // 디바운스(1000ms)가 끝나기 전에 undo가 끼어든다 — undo도 편집이라 그때부터 다시 1000ms를 센다.
    act(() => jest.advanceTimersByTime(500));
    act(() => {
      result.current.restoreSnapshot(initialSnapshot);
    });
    expect(result.current.state.movieInfo.title).toBe('');

    // undo 이전('기생충')이 아니라 최신('')이 저장돼야 한다.
    act(() => jest.advanceTimersByTime(1000));
    const saved = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    expect(saved.movieInfo?.title).toBe('');
  });

  test('자동저장이 끝난 뒤 실행 취소해도 다시 저장된다 — 새로고침에 취소한 편집이 되살아나지 않는다', () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => usePhototicket());
    const { movieInfo, components, fieldVisibility } = result.current.state;
    const savedTitle = () => JSON.parse(window.localStorage.getItem(KEY) || '{}').movieInfo?.title;

    act(() => result.current.updateMovieInfo({ title: '기생충' }));
    act(() => jest.advanceTimersByTime(1000));
    expect(savedTitle()).toBe('기생충');

    act(() => result.current.restoreSnapshot({ movieInfo, components, fieldVisibility }));
    act(() => jest.advanceTimersByTime(1000));
    expect(savedTitle()).toBe('');
  });

  test('clearDraft()는 chain·format 로고 blob: URL도 revoke한다(poster와 동일 취급)', () => {
    const revoked: string[] = [];
    const origRevoke = URL.revokeObjectURL;
    URL.revokeObjectURL = mock((u: string) => revoked.push(u));

    const { result } = renderHook(() => usePhototicket());
    act(() => {
      result.current.updateComponents({ chain: 'blob:mock/chain', format: 'blob:mock/format' });
    });

    act(() => {
      result.current.clearDraft();
    });

    expect(revoked.sort()).toEqual(['blob:mock/chain', 'blob:mock/format']);
    expect(result.current.state.components.chain).toBe('');
    expect(result.current.state.components.format).toBe('');

    URL.revokeObjectURL = origRevoke;
  });
});
