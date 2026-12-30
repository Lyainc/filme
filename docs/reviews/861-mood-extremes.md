# #861 여섯 무드의 긴 입력과 표시 조합

2026-12-30 · #878과 #879의 앱 변경을 합친 로컬 prod 빌드 `rKPa63Yt3POWcl0XDlstM` · 헤드리스 Chrome. 합성 영화와 관람 기록을 사용했다. 렌더 파일은 변경하지 않았다. 무드 결정은 #847의 별도 디자인 작업에서 맡는다.

## 재현

[필드별 출처·상한과 진단 범위](https://github.com/Lyainc/filme/issues/861), [합성값](../../__tests__/helpers/longMovie.mjs), [조합](../../scripts/mood-extremes.mjs), [하네스 주의사항](../HARNESS.md)을 함께 본다. 현재 브랜치로 prod 빌드를 띄운 뒤 실행한다. macOS 기본 경로 외에는 Chrome 실행 파일을 `CHROME_PATH`로 지정한다. 기존 사용자 draft를 사용하지 않는다.

```sh
url=http://127.0.0.1:3000/
out=$(mktemp -d)
for layout in minimal criterion 35mm editorial stub 35mm-landscape; do
  for sample in long empty hidden cast restore; do
    bun scripts/capture-export.mjs --url "$url" --layout "$layout" --extreme "$sample" --posterless --out "$out/$layout-$sample.jpg" || exit 1
  done
done
bun scripts/capture-export.mjs --url "$url" --layout stub --extreme long --out "$out/stub-poster.jpg"
bun scripts/measure-actors-fit.mjs --url "$url" > "$out/actors.json"
bun scripts/measure-mood-input.mjs "$url" "$out/input"
bun run test ./__tests__/moodTitleFitIntegration.test.tsx ./__tests__/moodWidthFitIntegration.test.tsx
```

각 JPEG 옆의 `.jpg.png`는 400×675 디자인 모드, `.jpg.json`은 seed와 저장소 값, 폰트 로딩 상태, 자연 픽셀로 환산한 rect와 축소 상태 rect, scroll 크기 초과량이다. `fields[].clippingAncestors`에는 텍스트를 감싼 요소부터 티켓 루트까지 한 축이라도 overflow가 visible이 아닌 조상의 영역과 초과량을 가까운 순으로 기록한다. inline 요소는 clientWidth가 0일 수 있다. 초과량만으로 잘림을 확정하지 않는다. JPEG는 실제 저장 이벤트의 바이트다. 출력 경로에 민감한 사용자 입력을 넣지 않는다.

| 조합 | 복원 입력과 확인 지점 |
|---|---|
| long | 한국어 부제·이모지, 조합 문자 영문 원제, 배우 6명, 긴 극장·상영관·예매번호, 4좌석, 25시, 평점 0, 재개봉 날짜, 서명 20자·한줄평 31자·라벨 24자. 인원과 길이는 합성 사례다. |
| empty | 제목 ‘괴’와 개봉연도. 원제·출연·관람정보 생략, 재개봉 ON에 날짜 없음, 평점 0. |
| hidden | long에서 제목 외의 표시 필드를 모두 끈다. 원문 삭제와 구분한다. |
| cast | 제목과 배우 한 명만 표시하고 재개봉을 끈다. |
| restore | 5좌석이 있는 이전 저장값을 직접 주입하고 날짜가 있는 재개봉을 숨긴다. 수동 입력 상한과 분리한다. |

2026-12-31 재측정에서는 한줄평과 두 라벨의 길이를 유지하면서 단어 중간에서 끝나지 않게 합성 문구를 바꿨다. 입력 패널은 화면 폭과 테마 조합마다 독립 브라우저 컨텍스트에서 실행한다. 직접 입력 직후의 좌석값과 자동저장 값이 같아질 때까지 기다린 뒤 새로고침하고, 복원된 티켓의 좌석 필드에서도 같은 줄을 확인한다. 이 검사는 입력 도중 값이 변형된 경우에도 저장과 복원이 일치하면 통과한다. 원래 입력 문자열은 `seats`, 입력 직후 값은 `typed`로 구분한다.

## 확인한 차이

아래 파일명은 위 명령의 출력 기준이다. Broken은 판독이나 값 보존 실패, Ugly는 읽을 수 있는 조판 결함, Fragile은 조건에 따라 달라지는 동작이다. 무드 소스 경로의 기준은 `src/components/moods/`다.

| 무드·경로 | 판정과 증상 | 구현 근거 | 표본 |
|---|---|---|---|
| Minimal | Broken. 포맷 라벨 오른쪽이 티켓 밖에서 잘린다. 좌석 폭이 56px 초과해 J104가 말줄임 뒤로 사라진다. | MoodMinimal.tsx:152, _shared.tsx:913 | minimal-long.jpg |
| Criterion | Broken. 하단 포맷 영역 x581~919에 워드마크 me 영역 x843~876이 겹친다. | MoodCriterion.tsx:426,449 | criterion-long.jpg |
| 35mm | Broken. 2줄 제목의 높이 초과량 27px. 저장물에서 원제와 관람정보 첫 줄도 겹친다. | _shared.tsx:1971,1980 | 35mm-long.jpg |
| 35mm Wide | Fragile. 제목 높이 초과량 20px, 원제 폭 초과량 590px. 상단 필름 코드와 본문 원제는 별도 영역이다. | _shared.tsx:1971,1980,2071 | 35mm-landscape-long.jpg |
| Editorial | Broken. 제목 높이 초과량 91px로 부제가 잘리고, 좌석 칸도 18px 초과한다. | MoodEditorial.tsx:275,351 | editorial-long.jpg |
| Stub | Broken. 긴 러닝타임의 끝이 RELEASED 라벨에 겹친다. 4좌석은 모두 읽힌다. | MoodStub.tsx:426–429 | stub-long.jpg |
| Criterion 숨김 | Fragile. 사용자 한줄평은 사라지지만 평점 0이면 기본 영문 문구가 JPEG에 남는다. 현재 폴백 규칙이며 숨긴 원문 노출은 관찰되지 않았다. | MoodCriterion.tsx:169–171,388 | criterion-hidden.jpg |
| 좌석 직접 입력 | Broken. 아래의 입력·저장 경로에서 네 번째 좌석 값이 바뀐다. | src/hooks/usePhototicket.ts:73–77,592 | input/input.json |

**좌석 입력 재현** — 빈 좌석에 `J101, J102, J103, J104, J105`를 한 글자씩 넣는다. 다섯 번째 J가 들어오면 네 자리로 잘리며 쉼표도 사라진다. 이후 105가 네 번째 자리에 이어져 `J104105`로 저장되고 새로고침·복원 후에도 남는다. 320·400px 양 테마 4/4회 재현했다. 다섯 자리를 한 번에 넘기는 기존 #381 단위 테스트와 다르다. 반대로 stub-restore에서는 J105까지 5개가 DOM에 남는다. 이 입력 결함은 무드 렌더와 별도로 다룬다.

**견딘 사례** — 30조합에 프리뷰·DOM·JPEG가 있고 포스터 업로드 Stub 1건은 합성 로그에서도 포스터를 확인했다. 세로 21개는 1960×3108, 가로 10개는 3108×1960이다. 실제 폰트 로드를 기다린 배우 폭 검사에서 기존 8개 및 추가 2개 모두 초과 0px였다. 추가 두 건은 첫 이름과 ‘외 5명’을 유지했다. 빈 제목은 입력 패널에서만 확인했고 저장 조합에 넣지 않았다.

**입력 보조 확인** — 테스트 이미지와 합성 OCR 응답으로 극장·상영관·25시를 넣고 KOBIS 빈 결과와 긴 후보 선택, 배우 상세 응답, 자동저장 및 새로고침 복원을 거쳤다. 400·320px 양 테마에서 후보의 하단은 y667, 270px 키보드 합성 시 y397이었다. 1.25배 합성 시 하단은 y316이지만 오른쪽 끝은 각각 x388·308로 합성 뷰포트 폭 320·256을 넘었다. 실제 확대·키보드 가림 판정은 유보한다.

## #847 디자인 결정에 넘길 항목

- Minimal·Editorial은 네 좌석과 긴 제목을 함께 보존할 수 있는지, Criterion·Stub은 로고와 영화 정보의 폭을 어떻게 나눌지 검토한다.
- 35mm 두 방향은 제목 두 줄을 넘었을 때 원제와 관람정보에 배정할 공간을 정한다. 축약·줄바꿈·축소 순서는 미확정이다.
- 빈 값·0점·숨김에서 기본 문구와 공간을 유지할지 별도로 결정한다. 인쇄 기준은 [실측표](../PRINT_CALIBRATION.md)의 크기와 굵기를 함께 본다. 단일 최소 크기를 새로 정하지 않았다.
- 실물 인쇄, 실기기, 실제 OCR·KOBIS 서비스, 모든 무드의 업로드·이미지 복원 대기 및 모든 조합의 육안 검사는 미확인이다.
