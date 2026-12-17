# #853 accent 전경 대비 실측

`src` 안 accent가 사용자가 읽거나 알아봐야 하는 전경으로 쓰이는 자리(티켓 무드 `src/components/moods/*` 제외, #847 갈래)의 대비를 지금 팔레트로 다시 쟀다.

- 팔레트(바꾸지 않음): 라이트 accent `#A3182F` · stage `#EDEEEF` · s1 `#F6F7F8` · s2 `#FFFFFF` / 다크 accent `#C8283F` · stage `#0B0B0C` · s1 `#141416` · s2 `#1C1C1F`. 인쇄 결과(티켓 렌더 · export)에 닿는 값은 없다.
- 계산: WCAG 2.x 상대휘도 공식(`__tests__/cssTokens.ts`의 `contrast`와 같은 식). 알파 토큰은 놓인 면 위에 sRGB 선형 합성(`color-mix(in srgb)`와 같은 방식)한 뒤 쟀다. hover 채움은 accent 88% + 검정(라이트) / 흰색(다크) = `rgb(143,21,41)` / `rgb(207,66,86)`. 다크 glass 입력면은 s1 위 흰색 8% = `rgb(39,39,41)`.
- 하한: 글자 4.5:1(큰 글자 3:1), 비글자(아이콘 · 선택 표시 · 포커스 표시) 3:1(WCAG 1.4.11). 로고타입은 1.4.3 예외.
- 배경은 부모 요소의 bg 클래스를 읽어 확인했다. 실브라우저 픽셀 샘플링은 하지 않았다(모든 면이 불투명 토큰이라 계산과 등가이고, 반투명 칩 합성은 하네스 `dockContrast` 축 밖이다).

## 글자 (4.5:1)

| 자리 | 역할 · 크기 | 배경 | 전 라이트 / 다크 | 후 라이트 / 다크 | 조치 |
| --- | --- | --- | --- | --- | --- |
| `PreviewFilmCell.tsx` 결과 라벨 | 글자 11px | s2 | 7.70 / **3.10 ✗** | 18.60 / 14.41 | 글자 `text-ink`, 체크 아이콘만 accent(아래 비글자 표) |
| `FieldEditorBody.tsx` "이미지 제거" hover | 글자 12px | s2(부모) | 7.70 / **3.10 ✗** | 18.60 / 14.41 | `hover:text-ink`, hover 테두리 accent는 유지 |
| `FieldEditorBody.tsx` "로고 업로드" hover | 글자 12px | s2 | 7.70 / **3.10 ✗** | 18.60 / 14.41 | 같음 |
| `globals.css` `::selection` | 선택된 글자 | accent | 7.70 / **3.10 ✗**(글자 s2) | 7.70 / 5.48 | 글자를 `--pr-accent-ink`로 |
| on-accent 잉크(PrimaryCta · ImageCropModal · OcrUndoBanner · OcrUploadCard · LandingAttachSheet · Landing · MobileEditorShell 완료 · ResultPanel · FieldEditorBody 칩 · `pages/t/[id].tsx` CTA) | 흰 글자 11~14px | accent | 7.70 / 5.48 | 그대로 | 통과 |
| 같은 버튼 hover | 흰 글자 | accent-hover | 9.07 / 4.61 | 그대로 | 통과(다크 여유 0.11) |
| 같은 버튼 disabled(opacity 40~50%) | — | — | — | — | 비활성 컨트롤은 1.4.3 예외 |

## 로고 (예외 판정)

| 자리 | 배경 | 라이트 / 다크 | 판정 |
| --- | --- | --- | --- |
| `Wordmark.tsx` "me"(19px 900) | stage(랜딩) | 6.62 / 3.59 | 로고타입 — 1.4.3 예외. 그래도 큰 글자 3:1은 넘는다 |
| 같음 | s1(`/t/[id]` 헤더) | 7.17 / 3.36 | 같음 |
| `Wordmark.tsx` 배지 마크 `#241C22` | accent | 2.16 / 3.03 | BI 고정색 로고 그림. 예외, 손대지 않음 |

## 비글자 (3:1)

| 자리 | 역할 | 배경 | 전 라이트 / 다크 | 후 라이트 / 다크 | 조치 |
| --- | --- | --- | --- | --- | --- |
| 전역 `:focus-visible` outline(`--pr-focus-ring`) | 포커스 표시 | stage / s1 / s2 | 1.88·1.91·1.93 / **1.35·1.36·1.34 ✗** | 6.62·7.17·7.70 / 3.59·3.36·3.10 | 토큰을 알파 없는 `var(--pr-accent)`로(두 테마) |
| `inputVariants` 포커스 링 `ring-accent-soft` | 포커스 표시 | s1(패널) | 1.19 / **1.08 ✗** | 7.17 / 3.36 | `ring-1 ring-focus-ring` — 테두리 1px + 링 1px = 마스터의 "포커스 2px 브릭" |
| 같은 입력의 `border-accent` | 포커스 표시 | glass 입력면(안쪽) | 7.46 / **2.73** | 그대로 | 바깥 링(위 행)이 s1 위 3.36으로 하한을 맡는다 |
| `MobileEditorShell.tsx` 프리뷰 확대 `ring-accent-soft` | 포커스 표시 | stage | 1.18 / **1.07 ✗** | 6.62 / 3.59 | `ring-focus-ring` |
| `InPlaceFieldEditor.tsx` 활성 옵션 inset 링(`--pr-focus-ring`) | 활성 표시 | s1 | 1.91 / **1.36 ✗** | 7.17 / 3.36 | 토큰 변경으로 함께 해소 |
| `Landing.tsx` 카드 · 재생 버튼 `outline-accent` | 포커스 표시 | stage | 6.62 / 3.59 | 그대로 | 통과 |
| `PreviewFilmCell.tsx` 체크 아이콘 | 아이콘 | s2 | 7.70 / 3.10 | 그대로 | 통과(글자에서 분리, `stroke="var(--pr-accent)"`) |
| `RatingPicker.tsx` 채운 별 | 아이콘 | s1(패널) | 7.17 / 3.36 | 그대로 | 통과 |
| `EditorDock.tsx` 선택 탭 막대 · `ColorPicker` 선택 테두리 · `RAIL_CHIP_SELECTED_RING` | 선택 표시 | s1 / stage 갭 | 6.62~7.17 / 3.36~3.59 | 그대로 | 통과 |
| `OcrUndoBanner.tsx` `border-accent` | 테두리 | s2 | 7.70 / 3.10 | 그대로 | 장식(정보는 글자가 진다) |
| `hover:bg-accent-soft` 행(ImageCropModal · FieldEditorBody) | hover 틴트 | s1 / s2 | 글자 ink 14.60~15.62 / 13.35~14.47 | 그대로 | 글자 대비 통과. 틴트 자체는 상태 단서 보조 |
| `PreviewFilmCell` 헤어라인 45% · 30%, 랜딩 재단 L자, 크롭 핸들 | 장식 | — | — | — | 대상 아님 |

## 남긴 것

- 다크 accent는 s2 위 3.10:1이라 비글자 하한에 여유가 0.10이다. 팔레트를 지키라는 범위라 값은 그대로 두고, `__tests__/fgContrast.test.ts`가 세 면 위 3:1과 포커스 링 = accent를 잠근다.
- 위 비글자 수치는 불투명 면(stage · s1 · s2) 위에서만 성립한다. 사진 위(크롭 모달 · 프리뷰)에서는 포스터 색에 따라 3:1을 보장하지 않는다. 옛 35% 링보다는 낫다.
- `inputVariants`의 바깥 링은 입력이 s1 · s2 위에 있다는 전제(현재 사용처 전부 패널 안)로 하한을 맡는다.
- 포커스 링이 프레임 · `overflow-hidden` 경계에서 잘리는지(라이브 포커스 클리핑)와 하네스 축은 이 변경 범위 밖이다.
