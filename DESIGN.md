# FILME 디자인 가이드

FILME에서 사용자는 영화 한 편을 티켓 한 장으로 만든다. 무드를 고르고, 사진이나 정보를 원하는 만큼 채우고, 완성된 티켓을 저장하거나 공유한다. **편집 중에도 어떤 티켓을 만들고 있는지 보여 준다.** 새 기능을 붙일 때는 이 흐름에서 사용자가 이미 보고 있거나 누르는 자리를 먼저 찾는다.

## 화면과 인쇄물

|구분|설계 기준|기준이 되는 구현|
|---|---|---|
|제작 화면|중성 회색 표면 위에 티켓을 두고 크림슨으로 주 행동과 선택 상태를 구분한다. 보조 도구는 작게 보여도 누를 공간을 확보한다.|[화면 색상](src/styles/globals.css) · [글자·간격·터치 토큰](tailwind.config.js)|
|티켓|서체, 재단선, 필름 장식, 여백은 무드마다 다르다. 원본 크기에서 조판하고 미리보기만 축소한다. 편집 표시와 조작 버튼은 저장 이미지에서 제외한다.|[무드와 방향](src/utils/layouts.ts) · [공통 인쇄 요소](src/components/moods/_shared.tsx) · [렌더러](src/components/TicketRenderer.tsx)|
|공유받은 화면|한 장의 비율과 자리를 이미지 로드 전에 확보한다. 작은 화면에서도 다음 행동인 ‘나도 티켓 만들기’가 보이게 한다.|[공유 페이지](src/pages/t/%5Bid%5D.tsx) · [배치 테스트](__tests__/shareLandingLayout.test.tsx)|

화면의 본문은 `ink` 계열, 경고는 `warn`, 주 버튼 바탕은 `accent`, 그 위의 글자는 `accent-ink`를 쓴다. 예를 들어 선택된 무드에는 테두리와 선택 상태를 주고 이름은 읽기 쉬운 본문색으로 유지한다. `accent`는 채움과 선택 표시에만 쓰고 글자색으로 쓰지 않는다. 밝은 테마와 어두운 테마를 각각 확인한다. 편집 셸과 결과 화면은 앱 테마를 따르고, [크롭 모달](src/components/ImageCropModal.tsx)만 테마와 무관하게 늘 어둡다. [대비 테스트](__tests__/fgContrast.test.ts)는 반투명 배경 위의 모든 조합을 보장하지 않는다.

## 작업별로 먼저 열 곳

앱 화면의 기준 그림은 [페이지 마스터](docs/mockups/826-master/README.md)다. 바꿀 파일이 어느 프레임에 걸리는지 [컴포넌트 표](docs/mockups/826-master/data/components.js)의 `files`와 `frames`에서 먼저 찾는다.

코드는 [편집 셸](src/components/v2/MobileEditorShell.tsx)에서 실제로 열리는 화면을 따라간다. 테스트가 있다고 현재 경로인 것은 아니다. 예를 들어 [titleSheetSearch](__tests__/titleSheetSearch.test.tsx)는 앱에서 렌더하지 않는 `FieldEditorBody`의 제목 입력을 검사한다.

|사용자가 하려는 일|먼저 살펴볼 코드|지킬 동작과 대표 테스트|
|---|---|---|
|무드를 고르고 시작하기|[Landing](src/components/v2/Landing.tsx) · [첨부 시트](src/components/v2/LandingAttachSheet.tsx)|무드 선택과 제작 진입을 분리한다. 첨부 없이 직접 입력할 수 있다. [키보드·자동 전시](__tests__/landingHeroMood.test.tsx) · [동작 줄이기](__tests__/landingReducedMotion.test.tsx)|
|포스터를 바꾸거나 정보를 수정하기|[사진](src/components/v2/dock/PhotoPane.tsx) · [정보](src/components/v2/dock/InfoPane.tsx) · [입력 패널](src/components/v2/InPlaceFieldEditor.tsx)|티켓과 정보 목록에서 같은 필드를 열 수 있다. 보이는 버튼으로 파일을 선택하고 숨은 입력에 Tab이 멈추지 않게 한다. [파일 선택](__tests__/fileInputTabStops.test.tsx) · [입력 동작](__tests__/inPlacePanelS3.test.tsx)|
|티켓의 인상을 조절하기|[도크](src/components/v2/dock/EditorDock.tsx) · [디자인 도구 목록](src/components/v2/designRailItems.tsx) · [무드 선택](src/components/LayoutPicker.tsx)|같은 프리뷰에서 변경을 비교한다. 새 조절값은 기존 피커의 직접 입력·키 조작·확정 시점을 먼저 확인한다. 색은 고르는 즉시, 퍼센트 입력은 패널을 닫을 때 확정되고 되돌리기는 실행 취소가 맡는다. [디자인 도크](__tests__/editorDockDesign.test.tsx) · [드래그](__tests__/sliderDragThrottle.test.tsx)|
|저장하거나 링크 보내기|[결과 패널](src/components/v2/ResultPanel.tsx) · [공유 처리](src/hooks/useResultLink.ts)|공유 취소는 조용히 끝낸다. 복사에 실패하면 링크를 직접 선택할 수 있게 한다. [공유·오류·재시도](__tests__/resultPanelShareGating.test.tsx)|

## 부품을 추가하기 전에

1. **같은 행동을 찾는다.** 예를 들어 새 숫자 조절 도구라면 [BrightnessSlider](src/components/v2/pickers/BrightnessSlider.tsx)의 범위·눈금·퍼센트 입력이 맞는지 본다. 단위나 확정 방식이 다르면 그 차이를 먼저 적는다.
2. **모양과 조작을 함께 재사용한다.** 버튼은 `pressableVariants`, 입력은 `inputVariants`에서 시작해 [cn](src/utils/cn.ts)으로 조합한다. [공통 스타일](src/components/ui/variants.ts)은 눌림과 표면을 맡는다. 접근명, 키 입력, 포커스 복귀는 실제 호출부에서 확인한다.
3. **입력 경로를 구분한다.** 제목 검색의 결과 행은 [FieldEditorBody](src/components/v2/FieldEditorBody.tsx)의 `KobisResultList`에서 온다. 현재 제목 입력의 키 처리는 `InPlaceFieldEditor`가 맡는다. 검색을 바꿀 때는 실제 패널에서 한글 조합, 자유 입력, 후보 선택을 각각 시험한다.

[문구 가이드](docs/COPY_TONE_GUIDE.md)는 버튼과 접근명, 실패 안내에 적용한다. 무드 안에 인쇄되는 문구와 서체는 [인쇄 기준](docs/PRINT_CALIBRATION.md)을 함께 본다.

## 변경 범위에 맞춰 검증하기

- **조작** — 터치와 키보드로 같은 작업을 끝낼 수 있는가? 시트를 닫으면 호출한 곳으로 돌아오는가? 화면 키보드가 뜬 상태에서 마지막 항목과 완료 버튼에 닿는가?
- **화면** — [측정 하네스](docs/HARNESS.md)로 양쪽 테마에서 도크와 프리뷰 크기, 프레임 밖으로 벗어난 요소를 확인한다. iOS 키보드와 공유 시트 동작은 [기기 검증](docs/user-testing/README.md) 결과를 따로 기록한다.
- **마스터** — `src/components/v2/**`, 스타일, 사용자 문구를 바꿨으면 해당 프레임, [문구표](docs/mockups/826-master/evidence/51-copy-changed.js), [추적표](docs/mockups/826-master/data/trace.js)를 같은 PR에서 고친다.
- **출력** — 무드나 서체를 바꾸면 긴 한글 제목, 포스터 없는 티켓, 세로·가로 배치를 살핀다. [capture-export.mjs](scripts/capture-export.mjs)로 바꾼 무드의 실제 JPEG를 뽑아 잘림과 누락을 본다([사용법](docs/HARNESS.md)). [제목 맞춤 테스트](__tests__/moodTitleFitIntegration.test.tsx)는 minimal·editorial·35mm Wide만 다루고, [가로 출력 테스트](__tests__/captureLandscape.test.ts)는 무드 없이 포스터 합성만 검사한다. 인쇄 품질은 실물로 판정한다.
- **로딩** — 새 도구가 필요할 때만 로드되는가? 공유 페이지의 서버 HTML에 제목과 이미지 크기가 남고, 첫 렌더 뒤에도 티켓과 버튼이 제자리에 있는가?

테스트 실행 방법은 [테스트 가이드](docs/TESTING.md)를 따른다. 리뷰에는 확인한 화면과 입력 방식, 실행한 검사, 미확인 환경을 구분해 남긴다.
