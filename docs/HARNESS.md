# 크롬 측정 하네스 (400×675) — 사용법·실측·근거

`CLAUDE.md`의 "📏 크롬 측정 하네스" 절이 들고 있던 **실측 기록과 근거**를 옮겨 온 문서다. CLAUDE.md는 "언제 돌리고 어떤 불변식이 게이트인가"만 규칙으로 쥐고, 숫자·파괴 실험·삽질 이력은 여기에 산다. 하네스 숫자나 축을 건드리기 전에 읽는다.

> 이 문서는 **헤드리스 Chrome 하네스**(`scripts/measure-*.mjs`, `scripts/capture-export.mjs`)의 문서다. 사람 눈·실기기 축(Aside, iOS Simulator)은 `docs/user-testing/README.md`의 "검증 도구" 절을 본다. Aside는 이 하네스를 대체하지 않는다.

목차

1. 스크립트 3종과 역할
2. `capture-export.mjs` — 저장물 픽셀 측정 (#506)
3. `measure-font-metrics.mjs` — 폰트 체감 크기 (#437)
4. `measure-chrome.mjs` — dock·프리뷰·도크 높이·메뉴 시트
5. 기준선과 도크 높이의 종속 (#707·#714·#826 S2)
6. 러너(`chrome-harness.yml`)와 로컬의 일치
7. 대조 기준은 `#phone-frame` rect (#609)
8. stale 서버 함정 (#601)
9. 워크트리에서 dev 띄우기 (#708)
10. 프레임 봉쇄 축(도크·메뉴 시트 포함)과 `backdrop` (#609·#786·#826 S2)
11. `landingShownOnDraft`·`posterless` 축과 파괴 실험 (#727·#674)
12. `measure-keyboard-panel.mjs` — 입력 패널 · 키보드 표본 (#826 S4)
13. 결과 화면 축 `resultLayout`·`resultToast`·`resultOverlay` (#826 S7)
14. 모바일 위치 이동 진단 및 #841 실험 기록

---

## 1. 스크립트 3종과 역할

| 스크립트 | 무엇을 재나 |
|---|---|
| `scripts/capture-export.mjs` | export JPEG(저장물)의 픽셀. 후가공(재질·코팅·강도) 전/후 비교 |
| `scripts/measure-font-metrics.mjs` | 한줄평·서명 폰트 9택의 체감 크기(캔버스 잉크 박스) |
| `scripts/measure-chrome.mjs` | dock·프리뷰 rect, 세 모드 도크 높이, 편집 메뉴 시트 포커스/닫기, 항목별 WCAG 대비(관측), 프레임 봉쇄(결과 스테이지는 `[data-testid="result-stage"]`), 랜딩·posterless 축, 결과 화면 축 3종(13절) |
| `scripts/measure-keyboard-panel.mjs` | 입력 패널 + 스텁 키보드 표본(#826 S4) — 393×852 라이트·다크 × 제목·좌석 캡처 4장과 네 수치 |

`scripts/measure-chrome.mjs`는 `bun scripts/measure-chrome.mjs --theme dark|light`로 돌린다. **세션 tmp에 다시 쓰지 말 것**(#586, 여섯 번 반복됨).

## 2. `capture-export.mjs` — 저장물 픽셀 측정 (#506)

저장물(export JPEG)을 픽셀로 재려면 이 스크립트다. `--material/--coating/--intensity/--out`으로 후가공 저장물을 파일로 떨어뜨리고, `--compare a.jpg b.jpg [--diff-out d.png]`가 채널 최대 절대차·넘침 bbox·×20 증폭 diff를 낸다(디코더는 Chrome 자신 = 새 의존성 0). 하네스 잡음 바닥은 같은 트리 2회 캡처 기준 maxΔ 2라 허용치는 3.

### Stub 무드는 dev 서버에서 이 바닥을 벗어난 사례가 있다 (#751)

2026-08-31 #751 재검증(port 3021, dev): 같은 HEAD를 두 번 캡처해도 maxΔ 9·pixelsOver3 907(1.49%, 상단 텍스처대 국한)이 재현됐고, before/after diff와 after/after(자기 자신 재캡처) diff가 수치까지 완전히 같아 코드 변화 탓이 아님은 확인했다.

다만 같은 날 별도 세션이 **prod 서버**(`bun run build && next start`, port 3010)로 3회 재캡처했을 땐 페어별 maxAbsDiff가 0/2/2로 전부 tolerance 3 이내였다. 그러니 이건 Stub 무드 자체의 구조적 잡음 바닥이 아니라 **dev 서버 특유의 타이밍 변동일 가능성이 높다**(둘 다 n이 작아 단정은 이르다).

운용 규칙: Stub의 회귀 여부를 픽셀 diff로 볼 땐 **prod로 재는 게 안전**하고, dev로 잴 땐 raw fail이 나와도 곧바로 회귀로 보지 말고 같은 코드 재캡처로 통제군부터 잡는다.

### 헤드리스에서 결과 화면의 '저장'이 안 끝나는 건 앱 버그가 아니다

**저장 버튼 선택자(#826 S7)**: 결과 화면의 저장 버튼은 `[data-testid="result-save"]`(텍스트 '이미지 저장')다. `capture-export.mjs`와 `scripts/ios-sim/run768.py`는 이 testid를 먼저 집고, 이전 빌드에서는 정확히 '저장'인 버튼으로 폴백한다. `includes('저장')`은 쓰지 않는다 — '저장'이 '임시저장' 같은 다른 문구의 부분 문자열이라 엉뚱한 버튼이 잡힌다. 옛 '사진에 저장' 텍스트 선택자는 두 스크립트에 남아 있지 않다.

macOS 헤드리스 Chrome이 `navigator.canShare({files})`에 **true**를 줘서 `ResultPanel`의 `useResultSave`가 `shareTicketFile`을 부르는데, OS 공유 시트가 못 뜨니 `navigator.share`의 Promise가 영영 settle하지 않아 CTA가 "저장 중..."에 묶인다. 캡처는 그 전에 이미 끝나 있다(`?debug=1` 로그 `[capture:main] out=…`이 t<3s).

그래서 이 하네스는 `canShare`를 false로 스텁해 다운로드 경로로 떨어뜨리고, 이미 있던 `capture-debug-result` 이벤트로 바이트를 회수한다. **Web Share 게이트를 타는 흐름을 헤드리스로 재는 새 스크립트는 전부 같은 스텁이 필요하다.**

### bun에선 `await browser.close()`가 resolve하지 않는다

Chrome은 죽는데 프로세스가 7분 넘게 매달렸다. 닫기는 3초 race로 감싸고 끝에 `process.exit(0)`를 둔다. 안 그러면 배치 루프가 매 실행 타임아웃을 기다린다.

## 3. `measure-font-metrics.mjs` — 폰트 체감 크기 (#437)

`bun scripts/measure-font-metrics.mjs --url http://localhost:3010/`. **폰트를 더하거나 갈아치우면 다시 돌려 `_shared.tsx`의 `HANGUL_SIZE_SCALE`·`LATIN_SIZE_SCALE`과 `__tests__/userTextFontOptions.ts`를 둘 다 갱신한다** — 두 자리가 갈리면 테스트가 옛 배율을 잠근 채 통과한다.

### OS/2의 sxHeight·sCapHeight를 쓰지 않는 이유

잉크립퀴드체·KCC은영체는 둘 다 **0**이고(제작사 미기입) 꽃길은 x와 cap이 500으로 같다. 제작사가 안 채운 값이라 신뢰할 수 없다. 그리고 애초에 **한글은 라틴 x-height가 체감 크기를 대표하지 않는다**: 한글 음절은 em 사각형을 채우는 글자면이라, 같은 fontSize에서 커 보이는 건 그 글자면이 em의 몇 %를 쓰느냐다. 그래서 캔버스 잉크 박스(`actualBoundingBox*`)로 대표 음절 10자의 세로 높이를 재고, **라틴도 cap-height 하나가 아니라** 어센더~디센더가 다 걸리는 10자 평균으로 잰다(나눔손글씨붓은 cap 96.4로 작은 대신 디센더가 길어, cap만 보면 1.5배로 잘못 키운다).

### 기준이 축마다 다른 이유

`auto`의 도착지가 달라서다. 한글은 `hand`(아이스자람체), 라틴은 Instrument Serif가 1.000이다. 그래야 기존 저장본의 렌더가 안 변한다. **확대만 1.25에서 자른다**(hand·brush·flower의 라틴이 원시 1.252·1.353·1.468로 걸렸다): 줄이는 쪽은 텍스트 예산을 안 깨지만 키우는 쪽은 깬다.

### 실측값

2026-08-26 실측(em 200, 세로 잉크 높이) — 한글 `hand 139.84 · eunyoung 148.32 · flower 152.34 · coolguy 154.60 · ink 154.92 · brush 157.08 · gothic 166.93 · batang 184.68`.

폰트 하나라도 못 받으면 exit 1이다(폴백으로 잰 숫자를 실측이라고 커밋하는 게 이 스크립트의 유일한 조용한 실패).

## 4. `measure-chrome.mjs` — dock·프리뷰·도크 높이·메뉴 시트

dock·프리뷰 rect, 세 모드(사진·정보·디자인)와 디자인 도구 전부의 도크 높이, 편집 메뉴 시트 포커스/닫기, 항목별 WCAG 대비(관측), 프레임 봉쇄를 한 번에 잰다. **불변식은 dock 249 / 프리뷰 219×350**이다. 도크가 고정 높이라(#826 S2, 본문 196 + 모드 바 52 + 위 테두리 1) 옛 레일처럼 "슬롯을 열어야 재현되는" 상태 전제가 없다 — 대신 "모드와 무관하다"가 곧 재는 명제라 `dockHeight` 축이 모드 셋과 디자인 도구 여섯(무드·색상·재질·코팅·투명도·크기)에서 도크·프리뷰 rect를 따로 재 모두 같은지 본다.

**2026-11-19 실측**(prod `next start` :3047, 커밋 `8d0210b` 위 #826 S2 하네스 단위, 다크·라이트·1440×675 모두 동일, exit 0): dock 400×249 · 본문 196 · 모드 바 52 · 프리뷰 219×350 · 헤더 52 · 편집 메뉴 시트 400×302 · 포스터 없이 진입 프리뷰 219×350(포스터 유무가 스테이지 크기를 안 바꾼다) · banner/toast gap 34. 옛 기준선(#682, dock 290 / 프리뷰 190.9×305 — 레일 슬롯 열림 기준)은 폐기했다.

### 걷은 축과 새 축 (#826 S2)

- **걷음**: 필드 드로어(핸들 클릭 · 드로어 봉쇄 · `drawerContrast`), 고급 설정 모달 블록(포커스 트랩 · 클릭 통과 · 닫기 3경로)과 그 진입 게이트, `railSlot` 관측, `--rail` 옵션, 떠 있는 툴바 주석. 컴포넌트째 삭제돼 잴 대상이 없다.
- **더함**: `dockHeight`(위) · `menu`(⋯ 편집 메뉴 시트: 열린 뒤 첫 행 포커스, Escape·⋯ 재탭·바깥 탭 세 경로로 닫힘, Escape 뒤 ⋯로 포커스 복귀) · 프레임 봉쇄 항목 `도크`·`편집 메뉴 시트`. 크롭 모달 · max 오버레이(진입 버튼은 상단 줄의 '전체 보기') · 결과 스테이지 · hero · 랜딩·posterless 축은 그대로 유지하고 종료 조건에 실려 있다.
- **`dockContrast`는 관측값이다**: `measureContrast`가 불투명 조상 배경만 보고 반투명 칩을 합성하지 않는다. 2026-11-19 다크에서 `design/size`의 선택 칩 '원본 비율'(`text-accent` on `bg-accent-soft`)이 3.36으로 나왔는데, 실제 결함인지 측정 한계인지는 사람이 본다(라이트는 전 항목 통과). 게이트에 걸면 상시 거짓 실패가 될 수 있어(#707 류) 출력만 한다. 편집 메뉴 시트의 대비(`contrast`)는 게이트다(다크 7.23 · 라이트 7.14).

### "잰다"와 "게이트에 실린다"는 다르다 (#714)

새 축을 넣으면 종료 조건에도 넣었는지 확인한다. 모달 축은 #609부터 재고 출력만 하고 `process.exitCode`엔 안 실려 있었다: 옛 `AdvancedSettingsModal`의 Escape 닫기를 실제로 없애면 `close.escape:false` + `focusRestoredToTrigger:false`가 뜨는데도 스크립트가 **exit 0**을 냈다(2026-08-16 실측). 모달 축이 `modal.pass`로 게이트에 실려 같은 파괴에 exit 1이 나게 됐고, 그 자리를 #826 S2부터 `menu.pass`(편집 메뉴 시트)가 잇는다. `present:false`(= ⋯ 진입 버튼 소실)도 실패로 친다 — 진입점이 사라진 걸 관용하면 그게 `checked:false`를 통과로 넘기던 #609의 조용한 성공과 같은 구멍이다. `dockHeight.pass`도 같은 이유로 종료 조건에 실려 있다.

### `bannerToastCollision` (#731·#737·#826 S2)

OCR 되돌리기 배너와 전역 토스트가 동시에 뜰 때 겹치는지, 그리고 배너가 도크를 가리는지 잰다. #826 S2부터 둘 다 도크에 얹힌다: 배너는 도크 윗면 8px 위(E-05), 통보 토스트는 배너 위 8px(배너 높이 `OCR_BANNER_HEIGHT_PX` 70 + 간격 8 + 8 = 도크 위 86px)이고, 배너가 없으면 도크 위 12px(E-06)이다. 좌표는 `EditorDock.tsx`의 `dockAnchoredBottom`(도크 높이 249 + 안전 영역 + 여유)에서 나온다. 2026-11-19 prod 실측(다크·라이트 동일): banner top 348 / bottom 418, toast bottom 340(`gap` 8), dock top 426(`dockGap` 8). 게이트는 `toast.bottom <= banner.top` **그리고** `dockGap >= 0`이다.

**배너 slide-up(0.3s, translateY 1rem)이 끝난 뒤에 잰다.** 도중에 재면 배너가 16px 아래(top 364 · bottom 434)로 찍혀 `gap`이 24로 부풀고 `dockGap`이 −8로 나와 배너가 도크를 8px 가린 것처럼 보인다 — 첫 실측이 그랬고, 500ms 대기를 넣은 뒤 8/8이 나왔다. 예전 기준선(`bottom-28`, gap 32.5)은 도크가 없던 시절의 값이라 폐기했다. 도크가 없는 화면(랜딩 · 전체 보기)은 옛 `bottom-6`/`bottom-28` 자리로 물러나며 이 축은 그걸 재지 않는다.

### 옛 `railSlot` 관측과 커스텀 패널 넘침(폐기, #826 S2)

예전에는 `DesignRail`의 상세 슬롯(`#design-rail-panel`)의 `scrollHeight`/`clientHeight`를 관측값으로만 남겼다 — 크기 패널의 잔여 상태(#682)와 로고 빈/숨김 상태(#781)가 슬롯을 **일부러** 넘쳤고, 커스텀(폰트) 패널은 정상 상태에서도 넘쳐 #797이 스크롤로 인정했기 때문이다(`--rail custom` 기준 minimal `217/176`, Criterion `263/176`). 슬롯이 사라지고 도크 본문(196)이 안에서 스크롤하는 구조로 바뀌었으니 이 관측과 `--rail` 옵션도 걷었다. 지금 남은 건 `dockHeight.modes[].bodyScroll`(본문 `scrollHeight`/`clientHeight`) 관측뿐이고, 이것도 게이트가 아니다 — 본문이 넘치면 스크롤하는 게 설계다.

## 5. 기준선과 도크 높이의 종속 (#707·#714·#826 S2)

dock 249 / 프리뷰 219×350, 이 세 숫자는 **`EditorDock.tsx`의 `DOCK_BODY_PX`(196)·`DOCK_MODEBAR_PX`(52)에 종속**이다(249 = 196 + 52 + 위 테두리 1, 안전 영역 0). 도크가 커진 만큼 fit 스테이지(#366)가 줄어 프리뷰가 따라 내려간다. 옛 종속(레일 상세 슬롯 높이)의 이력:

| 시점 | 높이 원천 | dock | 프리뷰 |
|---|---|---|---|
| #563 | `DesignRail` 슬롯 `h-[118px]`(118.0) | 232.6 | 226.8×362.3 |
| #682 | `DesignRail` 슬롯 `h-[min(214px,26svh)]`(175.5) | 290 | 190.9×305 |
| #826 S2 | `EditorDock` 본문 196 + 모드 바 52 (슬롯 폐기) | **249** | **219×350** |

#682가 슬롯만 바꾸고 불변식을 안 고쳐서 main이 건강한데도 두 주 넘게 항상 exit 1이었다(`232.6 − 118.0 + 175.5 = 290.1`, 2026-08-16 실측). 운용 규칙: **`DOCK_BODY_PX`·`DOCK_MODEBAR_PX`를 건드리면 스크립트 `BASELINE`과 CLAUDE.md의 해당 줄을 같이 다시 잰다.**

### 이 결합은 주석이 아니라 테스트가 잠근다 (#714)

하네스는 브라우저가 필요해 `ci.yml`에 결선돼 있지 않으니, 결합만이라도 `bun test`(= required check)로 내렸다. `scripts/measure-chrome.mjs`의 `BASELINE_DOCK_BODY_PX`·`BASELINE_DOCK_MODEBAR_PX`가 `EditorDock.tsx`의 두 상수와 어긋나면 `__tests__/measureChromeBaselineCoupling.test.ts`가 깨져 **머지 전에** "다시 재라"가 뜬다(#826 S2 이전엔 슬롯 클래스 `BASELINE_SLOT_HEIGHT_CLASS`를 문자로 대조했다 — 가변 클래스라 계산 결과 대신 선언을 잠갔지만, 도크는 고정 높이라 숫자를 그대로 대조한다). 같은 테스트가 도크 본문·모드 바의 높이가 클래스가 아니라 `style={{ height }}`로만 정해진다는 것도 잠근다. 이 테스트가 하네스를 대신하진 않는다 — 다시 재라고 말할 뿐이다.

## 6. 러너(`chrome-harness.yml`)와 로컬의 일치

`.github/workflows/chrome-harness.yml`이 매 push마다 `bun run build` → `next start` → `--theme dark`·`--theme light`를 돌린다. **required가 아니다** — 브라우저·서버·타이밍이 끼어 실패 성격이 `ci.yml`과 다르고, 그 잡음이 required를 흔들면 안 된다(#593의 두 축 분리와 같은 자세, `docs/CONTRIBUTING.md` "리뷰 게이트"). 5절의 결합 테스트는 그대로 둔다: 저건 required 안에서 "다시 재라"를 머지 전에 띄우고, 이건 실제로 잰다.

- **ubuntu 러너와 macOS 로컬이 같은 px를 낸다**(2026-08-16 실측): dock 290 / 프리뷰 190.9×305 / posterless 300.7×480.5(#826 S2 이전 기준선)로 소수점까지 일치하고 `checked:true`. 도크 개편 뒤 로컬 값은 dock 249 / 프리뷰 219×350이고, **러너 값은 이 변경이 push된 뒤 처음 도는 `chrome-harness.yml`로 확인한다(이 문서 작성 시점엔 미확인).** **그러니 러너에서만 나는 하네스 실패를 "플랫폼 차이"로 접지 말 것** — 같은 값이 나오는 게 확인된 축이라, 값이 갈리면 그건 진짜 회귀이거나 서버가 stale한 것이다(#601). job 전체가 66초라 빌드 포함해도 부담이 아니다.
- `CHROME_PATH=/usr/bin/google-chrome`이 필요하다 — 스크립트 기본값이 macOS 경로라 안 주면 러너에서 못 찾는다. prod로 재는 건 dev의 Turbopack이 요청 시점에 컴파일해 첫 측정이 서버 상태를 같이 재기 때문이고, prod·dev가 같은 px를 낸다는 건 #601에서 이미 실측됐다.

## 7. 대조 기준은 뷰포트가 아니라 `#phone-frame` rect (#609)

예전엔 `VW===400 && VH===675`로 게이팅해 `--viewport 1440x675`로 돌리면 프레임이 망가져도 `checked:false` + exit 0으로 조용히 통과했다. 지금은 프레임이 400×675면 뷰포트와 무관하게 같은 불변식을 대조한다(1440×675 → 프레임 400×675 at x=520, dock·프리뷰 값 무변경).

**`checked:false`는 통과가 아니라 실패다.** 못 재면 그대로 exit 1이라, 1440×900(프레임 400×900)은 이 불변식의 대상이 아니라 실패로 나온다.

## 8. stale 서버 함정 (#601)

2026-07-31 실측 정정. **하네스는 dev 전용이 아니다 — 함정은 stale 서버다.** `bun run build && next start`로 **새로** 띄운 prod에서 세 하네스가 다 돌고, px 불변식도 dev와 같은 값이 나온다(dock·프리뷰 동일, frameFit 전부 통과).

#601이 "prod에선 크롭 '적용'이 끝까지 안 뜬다"로 잡았던 건 앱 버그도 DataTransfer 주입 아티팩트도 아니고, **하루 전부터 떠 있던 `next start`가 옛 빌드의 HTML을 주던 것**이었다. `_next/static/chunks/*.js`가 전부 404라 앱이 하이드레이션을 못 하고, 그래서 파일 input에 핸들러가 안 붙어 **모달이 아예 안 열린다**(`dialogOpen:false`). 같은 서버에서 DataTransfer 주입과 CDP 실제 파일 선택이 **똑같이** 실패하고, 새 서버에선 **둘 다** 통과한 게 근거다.

- 착각이 성립하는 이유: 포트가 이미 물려 있으면 새 `next start`는 `EADDRINUSE`로 죽는데 **앞 서버가 그대로 200을 준다.** "방금 띄운 서버"라고 믿은 게 남의 프로세스였다. 재는 대상이 진짜 지금 빌드인지부터 확인한다.
- 진단 순서: 크롭 모달이 안 열리면 앱을 뒤지기 전에 **콘솔의 chunk 404**를 본다. 그게 있으면 서버 문제고, 앱 코드는 무관하다.

## 9. 워크트리에서 dev 띄우기 (#708)

지금은 그냥 `bun run dev`다. 예전엔 `.claude/worktrees/` 안에서만 모든 요청이 500이었다(`Failed to load external module clsx-<해시>`). 원인은 심링크 node_modules도 Turbopack 워크스페이스 루트 추론도 아니고 스크립트가 강제하던 **`bun --bun`(bun 런타임)**이었다. 워크트리 경로에서만 Turbopack의 external 핸들 해석이 깨지고, 같은 플래그로 메인 체크아웃은 200이 뜬다(`turbopack.root`를 워크트리로 명시해도 500 그대로, `node node_modules/.bin/next dev`는 200 — 그래서 `dev` 스크립트에서 `--bun`을 뺐다). `build`/`start`는 `--bun`으로도 멀쩡해 그대로 뒀다.

**포트는 나눠 쓴다.** :3000은 메인 체크아웃이 물고 있기 쉬운데, 물려 있으면 새 서버가 죽고 앞 서버가 그대로 200을 준다(8절 #601 착각과 같은 함정, 이번엔 남의 브랜치를 재게 된다). 워크트리는 `bun run dev --port 3010` 식으로 띄우고 하네스에 `--url http://localhost:3010/`을 준다.

## 10. 프레임 봉쇄 축과 `backdrop` (#609·#786)

두 번째 축은 프레임 봉쇄다(#609). 크롭 모달·도크·편집 메뉴 시트·max 오버레이·결과 스테이지·결과 hero가 프레임 사각형 안인지 방향별 넘침으로 잰다(출력 `frameFit.items`의 라벨: 크롭 모달 · 도크 · 편집 메뉴 시트 · max 모드 오버레이/티켓 · 결과 스테이지 · 결과 hero · 랜딩 계열). dock/프리뷰 숫자가 원리적으로 못 보는 축인 게 실측으로 증명돼 있다 — `PhoneFrame`의 `contain:paint`를 지우면 fixed 오버레이 3종이 좌 520px 넘치는데 **dock/프리뷰 불변식은 그대로 통과한다.** #826 S2에서 필드 드로어·고급 설정 봉쇄 항목은 컴포넌트째 삭제돼 걷었고, 메뉴 시트(fixed `bottom-0`)와 도크가 그 자리를 잇는다(1440×675 뷰포트에서도 둘 다 프레임 안, 2026-11-19 실측 — 프레임 x=520). **크롭 모달 항목은 #826 S6부터 덮음까지 본다** — 크롭 화면이 프레임 전체를 덮는 어두운 화면(마스터 C-DLG)이 되어, 선택자 `div[role=dialog][aria-label="포스터 자르기"]`로 집은 rect가 `#phone-frame` rect와 네 변 모두 ±1px여야 통과한다(출력 `coversFrame`). 봉쇄만 보면 가운데 카드로 되돌아가도 통과하기 때문이다. 선택자를 못 찾으면 `missing`으로 실패해 종료 코드에 실린다.

**`backdrop` 축은 이제 부재 확인이다**(#786). 랜딩 반복 배경 타일(#615 D3)이 캐러셀과 겹쳐 산만하다는 사용자 결정(2026-09-19)으로 제거돼, 예전의 봉쇄 두 명제(레이어가 `overflow:hidden`으로 자른다 + 오버사이즈 그리드가 레이어를 덮는다)는 잴 대상이 사라졌다. 남은 명제는 `[data-testid="landing-backdrop"]`이 되살아나지 않았다는 것 하나고, 유닛 쪽은 `__tests__/landingOverlay.test.tsx`가 같은 부재를 잡는다. 배경을 다시 들이면 봉쇄 축도 같이 되살려야 한다 — `getBoundingClientRect`는 조상 클리핑을 반영하지 않아 오버사이즈 그리드를 frameFit에 그냥 넣으면 멀쩡한 트리에서도 항상 실패한다(옛 측정 로직은 git 이력 `scripts/measure-chrome.mjs`의 #615 backdrop 축).

## 11. `landingShownOnDraft`·`posterless` 축과 파괴 실험 (#727·#674)

이 두 축은 살아 있고 파괴 실험으로 확인된다(dark, prod :3010). draft 복원 상태·포스터 없는 진입 상태를 각각 만들어야 도달하는 자리라 단일 knob으로 안 깨져 한동안 파괴 검증이 비어 있었다. 소스를 한 줄씩 되돌려 확인한 결과:

- **랜딩 축은 #727에서 명제가 뒤집혔다.** 옛 `landingSkippedOnDraft`(draft가 있으면 랜딩이 안 덮는다, #675 D7)가 `landingShownOnDraft`(draft가 있어도 랜딩이 **fixed로 덮고**, 숨지 않고, 복원 행을 담고, 스크롤이 안 생긴다)로 교체됐다. 삭제된 `globals.css`의 `html.has-draft [data-testid='landing'].fixed { display:none }`를 되살리면 `display:"none"` → `pass:false` → exit 1(2026-08-20 실측). 그때 나머지 축 8종은 전부 true로 남는다 — 랜딩 진입 단계가 실패해도 스크립트가 안 죽게 `waitForFunction`을 catch로 감싸 `dismissed:false`로만 기록하기 때문이고, 그게 없으면 진단이 통째로 날아간다.
- **이 축은 draft를 심은 메인 페이지에서 잰다.** 별도 `landingCtx`(저장분 없음)에선 복원 행이 `display:none`이라 조용히 통과한다 — 복원 행·주 CTA의 `measureFit`도 같은 이유로 메인 페이지 쪽에 있다. 그리고 그 측정 직후 스크립트는 **"이어서 만들기"로 draft를 이어받아** 편집으로 들어간다: "새로 시작" 네 경로로 들어가면 문서가 새 문서로 되돌아가(#727 c7) 심어둔 title·titleOg·releaseDate가 사라져 완료 게이트와 결과 스테이지 축이 통째로 죽는다.
- `MobileEditorShell`의 랜딩 판정에 `croppedImageUrl`을 되살리면(#727 c1이 걷어낸 항) 포스터 있는 draft 재방문에서 랜딩이 도로 숨는다 — 브라우저 축은 이 스크립트가, 유닛 축은 `__tests__/awaitingPosterRestore.test.tsx`가 IDB 게이트를 쥐고 도착 전/후로 잰다.
- 위 회귀들은 **그 축만** 뒤집는다. dock/프리뷰 불변식은 이 부류를 원리적으로 못 본다.
- `MobileEditorShell`의 fit 스테이지에서 **`background: 'var(--workbench)'`를 지우면** `posterless.stagePainted:false`(#674의 두 번째 증상, "아래쪽만 회색 블록"). 이것도 그 축만 뒤집는다.
- 같은 스테이지에서 **`flex-1`을 빼면** `stageFillsBody:false`(stage 24 vs body 504.5), **`mode === 'hidden'` 분기를 무력화하면** `landingHidden:false` + `stageFillsBody:false`(stage 264.3 vs body 504.5 — #674의 두 증상이 같이 재현). 이 둘은 fit 스테이지가 무너지므로 `invariant`도 함께 실패한다 — 축이 겹치는 건 정상이고, 중요한 건 posterless가 자기 명제로 먼저 운다는 것이다.
- **랜딩 세 축은 #826 S9에서 명제가 바뀌었다.** `carousel`은 S5의 기둥 · 폭 비(0.62 · 0.52 · 0.34) · `'1 / 5'` 대신 가운데 카드 높이 ÷ 전시 높이 ≥ 0.85 · 재단 표시 · `aria-pressed` · 옆 카드 불투명도 0.5 · `filter: none`(다크 검은 띠, D23) · 가운데와 ≥16px 간격 · 전시 밖 잘림을 재고, 기둥 · 위치 표시가 **없는지**도 본다. `exitPaths`는 링크 쌍 대신 아래 버튼 둘(주 버튼 · '직접 입력')이 44px 이상 · 같은 높이 · 주 버튼이 위이고 S5 링크 쌍 · 헤드라인이 없는지를 잰다. `landingBudget`은 `<details>` 접기 대신 기본 · 이용 고지 시트 · 첨부 시트 세 상태의 무스크롤, 고지 버튼 44px, 첨부 시트가 열려도 가운데 티켓이 시트 윗변 위에 서는지(실시간 반영 자리)를 잰다. 두 시트는 `measureFit`(`이용 고지 시트` · `첨부 시트`)으로 프레임 봉쇄 축에 들어간다. 배너 측정 페이지(12번 축)는 시트를 연 뒤 OCR 입력에 파일을 쏘고 '만들기'로 들어간다 — 랜딩의 인식은 시트 안에서만 열린다. 근거: `docs/specs/826-s9-landing-attach.yaml` constraint-14.

## 12. `measure-keyboard-panel.mjs` — 입력 패널 · 키보드 표본 (#826 S4)

`bun scripts/measure-keyboard-panel.mjs --url http://localhost:<port>/ --out <dir> [--keyboard 330]`. prod 빌드를 대상으로 한다(8절 stale 서버 함정 그대로).

- 앱 스크립트보다 먼저(`evaluateOnNewDocument`) `window.visualViewport`를 EventTarget 가짜로 바꿔 보이는 높이를 `852 − 키보드`로 둔다. 패널을 연 뒤 `resize`를 한 번 쏴 키보드가 올라오는 순간을 흉내 낸다. 그래서 스크린샷의 키보드 자리엔 도크가 그대로 비친다 — 실제 키보드가 덮는 영역이라 판정 대상이 아니다.
- 같은 페이지에서 넷을 잰다: ① 패널 아래 끝 − 키보드 윗변 ≤ 1px ② 선택 표시와 패널의 교차 면적 0 + 표시 아래 끝이 패널 윗변 위 ③ 패널 안 button · input이 `#phone-frame` 안 ④ 세로 무드 확대 래퍼 가로가 `#phone-frame` 안. 못 잰 값과 캡처 4장 미만도 exit 1이다.
- **합성 스텁 결과는 실기기 PASS가 아니다.** 키보드 높이 · offsetTop 변화의 실측은 iOS Simulator(`scripts/ios-sim/`)와 S8 실기기 몫이다.

## 13. 결과 화면 축 `resultLayout`·`resultToast`·`resultOverlay` (#826 S7)

`measure-chrome.mjs`의 결과 화면 구간(`result-stage` 프레임 봉쇄·`result-hero` 봉쇄 항목 뒤)에서 잰다. **세 축 모두 `process.exitCode`에 실려 있다**(4절 #714): 못 찾은 셀렉터, `checked:false`(프레임이 400×675/400×667이 아님), 던진 예외(`guard`가 `{error, pass:false}`로 바꿔 이후 축 진단을 살린다)는 전부 실패다. 다크·라이트 두 실행 모두 같은 경로로 돈다. 대상 DOM은 Seed `docs/specs/826-s7-result-share.yaml`의 계약(`result-stage`·`result-topbar`·`result-scroll`·`.result-hero`·`result-hero-slot`·`result-toast`·`result-alert`·`result-link-fallback`·`result-actions`·`result-save/link/share`·`result-notice`·`result-expiry`)이다.

**구간 순서와 무드 전환**: 결과 화면을 연 채로 이어서 잰다. A) 시드 무드(`--mood` 없으면 minimal, 세로) 675 — 배치·오버레이 3상태·토스트 → B) `35mm 와이드`(35mm-landscape)로 전환해 675 배치 → C) `미니멀`로 복귀 + 뷰포트 높이 667 오버레이 3상태. 무드 전환은 리로드·draft 재주입이 아니라 **UI 경로 그대로**(‹ '편집으로 돌아가기' → 디자인 모드 → `#design-tool-tab-mood` → `button[role=radio]`의 aria-label 접두 일치 → '완료')다 — 포스터가 메모리·IDB에 남아 크롭 모달을 다시 거치지 않고, 무드 전환이 "내용 변경"이라 경고·대체 링크 칸 같은 결과 화면 일시 상태가 비워지는지도 같이 본다(C 시작 때 `cleanBefore`로 게이트). `--mood`로 가로 무드를 시드하면 A의 portrait 판정이 어긋나 실패한다.

### `resultLayout` (acceptance-17)

세로 무드(프레임 400×675): 위 줄 높이 44±1 · `hero.top − topbar.bottom` 8±1 · `hero.w ≤ 프레임 폭 − 32` · 좌우 여백 차 ≤1(`#phone-frame` 기준) · `actions.top − hero.bottom` 12±1 · 저장/링크/공유 높이 ≥44 · `|hero.h − .result-hero [data-ticket-scale-wrapper] .h| ≤ 1`(`getBoundingClientRect`라 transform 스케일이 포함된다) · 스크롤 컨테이너 `scrollTop === 0`이고 넘침 없음 · 테마 스코프(루트 `result-stage`의 직계 자식 `result-ambient`, 루트의 `.chrome-dark`는 다크일 때만, **html에는 `chrome-dark`가 없다**). 가로 무드(35mm-landscape)는 위 공통 항목에 더해 **위 줄과 버튼 줄 사이 세로 가운데**를 잰다: `|(hero.top − topbar.bottom) − (actions.top − hero.bottom)| ≤ 1`(acceptance-17 원문 그대로의 원시 간격). 구현은 `result-hero-slot`이 위 줄 바로 아래부터 버튼 줄 바로 위까지(위 8 · 아래 12 간격 포함)를 통째로 차지해 원시 간격이 같아지고, 슬롯 경계도 `slotBounds`로 같이 본다.

### `resultToast` (acceptance-14)

`[data-testid="result-toast"]`가 `role=status`이고, 빈 상태와 실제 통보('링크를 복사했어요', 링크 발급 스텁이 성공하도록 만들어 띄운다) 두 상태에서 rect가 `#phone-frame` 안이며(빈 상태는 높이 0이어도 top/left/right를 본다), 통보가 위 줄 아래에 있다.

### `resultOverlay` (acceptance-16)

프레임 400×675와 400×667에서(뷰포트 높이를 바꾸면 프레임이 100dvh라 따라온다) 상태 셋을 **스텁으로** 만들고, 각 상태에서 저장/링크/공유 버튼·`result-notice`가 프레임 안, `result-scroll.scrollTop === 0`, `.result-hero` 폭·높이가 기본 상태와 ±1px인지 본다. 떠 있는 `result-alert`·`result-link-fallback` 자신도 프레임 안이어야 한다(관측값 `reachesActions`는 두 칸이 버튼 줄 윗변을 넘는지만 출력하고 게이트가 아니다).

| 상태 | 만드는 법 | 기대 |
|---|---|---|
| default | 아무것도 안 함(hero 크기 기준) | 경고·대체 칸·`result-expiry` 없음 |
| saveFailOnly | `HTMLCanvasElement.prototype.toDataURL`·`toBlob`을 던지게 스텁 → `result-save` 클릭 → `result-alert` 대기 → 즉시 복원 | alert만 |
| fallbackOnly | `window.fetch`의 `/api/ticket`만 `{id:'harness',url:''}` 200으로 스텁(그 외 URL은 통과) + `navigator.clipboard.writeText`를 reject → `result-link` 클릭(링크 클릭이 기존 경고를 지운다) → `result-link-fallback` 대기. canvas는 복원된 상태라 캡처는 성공 | fallback + `result-expiry`, alert 없음 |
| worst | 위 상태에서 canvas를 다시 스텁 → `result-save` 클릭 → `result-alert` 대기(대체 칸은 저장 클릭으론 안 사라진다) | alert + fallback + expiry |

세 축 공통으로 `navigator.canShare`는 `undefined`로 스텁해 저장을 다운로드 경로로 떨어뜨린다(2절의 같은 사유). 스텁의 원본은 `window.__harnessOrig`에 저장했다가 상태 사이에 복원한다(canvas는 실패 확인 직후, fetch·clipboard는 worst 뒤와 토스트 뒤).

**라이브 서버로만 확인되는 것**: 이 절의 임계값과 DOM 계약은 코드를 읽고 쓴 것이라 **prod(`bun run build && next start`, 새 포트·stale 서버 확인 8절)에서 다크·라이트 각 한 번 돌려 실측으로 굳혀야 한다.** 특히 ① html2canvas가 아니라 `html-to-image`가 `toDataURL`/`toBlob` 스텁에 실제로 던지는지(`result-alert`가 안 뜨면 `triggered:false`로 실패한다), ② 무드 전환이 대체 링크 칸·경고를 정말 비우는지(`cleanBefore`), ③ 가로 무드 슬롯 중앙 판정의 기준(슬롯 기준 여유 비교)이 구현과 맞는지.

## 14. 모바일 위치 이동 진단 및 #841 실험 기록 (#862)

루트에서 현재 작업 트리를 빌드하고 해당 빌드로 서버를 시작한다. 다음 두 명령은 기존 검사를 유지하면서 400×675 Chrome의 이동 기록과 화면을 출력 폴더에 추가한다. 실행마다 새 폴더를 쓴다.

```sh
out=$(mktemp -d)
bun scripts/measure-chrome.mjs --theme dark --url http://127.0.0.1:3000/ --layout-shift "$out"
bun scripts/measure-chrome.mjs --theme light --url http://127.0.0.1:3000/ --layout-shift "$out"
```

- 생략 시 `layoutShift: "not requested"`다. 요청하면 테마별 JSON의 `checked`가 수집 완료를 뜻한다. 관측기 누락, 시간 초과, 빌드 ID 불일치, 필요한 요청이나 렌더 누락은 실패한다. `error`와 종료 코드를 함께 확인한다. 수치가 높아도 그 자체로 실패시키지 않는다.
- 각 페이지 탐색 전 관측기를 등록하고 캐시를 끈다. 뷰포트, 프레임, 서버 URL, Git HEAD, 실제 빌드 ID를 남긴다. CPU·네트워크 추가 제한 없이, 첫 전환마다 새 컨텍스트에서 스크립트 요청을 700ms 늦춘다. 첫 사례에서만 초기 폰트와 KOBIS 응답도 각각 700ms 늦춘다. OCR은 별도 페이지에서 700ms 늦춘다. 검색과 OCR은 합성 응답이다. `delayed`와 `ocrDelay`에 실제 대기 시간을 기록한다.
- `direct`는 저장본 없는 랜딩과 직접 입력, `restore`는 저장본이 있는 기본 하네스 전체, `ocr`은 첨부·배너·메뉴 경로다. 하네스의 스크립트 클릭은 Chrome이 실제 사용자 입력으로 인정하지 않을 수 있다. 이 세 값만으로 서비스 CLS를 판정하지 않는다.
- `transitions`에는 첫 무드 전환 6건이 있다. `timeline`과 원시 `entries`의 시각은 탐색 시작 기준 ms다. `load`와 `flow`는 첫 입력 전후를 나눈 값이다. `raw`는 입력 직후까지 포함한 합이고 `cls`는 최근 입력을 제외하고 간격 1초 미만·길이 5초 미만의 세션 중 최대 합이다. 이동한 노드와 두 rect는 원인을 조사할 단서다. 화면 밖 이동, transform 및 고정 영역의 공백은 수치로 놓칠 수 있다. 같은 번호의 before·gap·ready PNG와 렌더 시각을 대조한다.

### 2026-12-28 검증 기록

- #841 실험은 main `9e0c3c50` 기반 prod `boTYZRI0QyyiF5At1a0yM`에서 기본 치수 측정 직전 임시로 주입했다. 사진 모드만 본문을 216px로 바꾸자 도크 269px, 프리뷰 206.5×330, `dockHeight.heightEqual=false`로 exit 1이었다. 메뉴를 오른쪽 24px 옮기면 `frameFit`이 시트의 오른쪽 이탈 24px를 보고하고 exit 1이었다. 메뉴가 열렸을 때 Escape 전파를 막으면 `menu.close.escape=false`, 포커스 복귀 실패로 exit 1이었다. 세 실험에서 나머지 두 축은 각각 통과했다.
- 주입하지 않은 같은 기준의 다크 실행은 exit 0이었다. 메뉴 문구 변경을 포함한 새 prod `vjoBMZPEOxbkn0EUCd_Ye`에서 정식 진입점으로 다크·라이트 각각 exit 0, 세 축 모두 통과했다. 두 테마 모두 첫 전환 여섯 건을 수집했다. 크라이테리언 예시에서 청크 대기 중 티켓이 비고 약 710ms 뒤 나타났으나 해당 실행의 CLS는 0이었다. 검색 후보 도착 때는 양 테마에서 0.0158이 기록됐다. 지연을 넣은 관측값이고 성능 기준은 정하지 않았다.
- 별도 임시 페이지에서 버튼 클릭 650ms 후 요소를 64px 내리자 source의 y가 29에서 93으로 바뀌고 이동값 0.01942가 남았다. 관측기 없이 읽기와 없는 선택자 대기 시간 초과도 각각 실패를 확인했다. 실기기 결과는 포함하지 않는다.
