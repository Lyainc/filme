# #861 여섯 무드의 긴 입력과 표시 조합

2027-01-02 · main `d3b9092b`에 #880 진단을 합친 로컬 프로덕션 빌드 `T3r8up0OxUOTwZ2SXXf9r` · 헤드리스 Chrome. 합성 영화와 관람 기록을 사용했다. 앱의 기존 6무드만 측정했다.

## #847과 진단 범위 나누기

- [mood-lab과 앱 샘플 점검](../MOOD_FEATURES.md)은 공통 인쇄 기준으로 글자와 선의 크기, 잘림, 겹침, 가장자리를 검사한다. 마스터 9무드의 20종 × 6사례에서 지적이 없었다는 기록은 앱 6무드에 대한 결과와 구분한다.
- #861은 특정 조합을 편집기에 복원하고 축소 화면, 자연 픽셀 위치와 실제 저장 JPEG를 짝지어 남긴다. 영화 검색과 좌석 입력, 자동저장과 복원은 입력 패널에서 별도로 확인한다. 공통 검사기의 지적 수를 다시 합산하지 않는다.
- #885 이후 저장 단계에서만 짧은 변 20px·긴 변 40px씩 흰 여백과 밝기 샤픈 0.5를 적용한다. 프리뷰와 마스터를 비교할 때는 마스터 샤픈을 끈다. 여백과 샤픈 값은 사진 기반 추정이며 실물 검증이 남아 있다.

## 재현

[필드별 출처·상한과 진단 범위](https://github.com/Lyainc/filme/issues/861), [합성값](../../__tests__/helpers/longMovie.mjs), [조합](../../scripts/mood-extremes.mjs), [하네스 주의사항](../HARNESS.md)을 함께 본다. #883 좌석 수정과 #885 저장 보정이 들어간 main에 진단 변경을 합치고 프로덕션 빌드를 띄운 뒤 실행한다. macOS 기본 경로 외에는 Chrome 실행 파일을 `CHROME_PATH`로 지정한다. 기존 사용자 draft를 사용하지 않는다.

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

입력 패널은 화면 폭과 테마마다 새 브라우저 컨텍스트에서 연다. 입력할 문자열(`seats`)에는 좌석 5개가 있고, 입력 직후 값(`typed`)과 자동저장 값, 새로고침 후 복원한 티켓의 좌석 줄은 모두 원래 첫 4개와 일치해야 한다. 어느 한 단계라도 다르면 실패한다.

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
| 좌석 직접 입력 | 통과. #881 수정 후 첫 네 좌석이 유지된다. | InPlaceFieldEditor.tsx · #883 | input/input.json |

**좌석 입력과 이전 저장본** — 빈 좌석에 `J101, J102, J103, J104, J105`를 한 글자씩 입력했다. #883 이전의 `J104105` 변형은 재현되지 않았다. 320·400px 양 테마 4/4에서 마지막 좌석은 `J104`로 유지됐다. 반면 stub-restore는 이전 저장값을 직접 주입하므로 DOM에 J105까지 남는다. 수동 입력 제한과 별개의 경로다.

**견딘 사례** — 30조합에 프리뷰·DOM·JPEG가 있고 포스터 업로드 Stub 1건은 합성 로그에서도 포스터를 확인했다. 세로 21개는 2000×3228, 가로 10개는 3228×2000이다. 실제 폰트 로드를 기다린 배우 폭 검사에서 기존 8개 및 추가 2개 모두 초과 0px였다. 추가 두 건은 첫 이름과 ‘외 5명’을 유지했다. 빈 제목은 입력 패널에서만 확인했고 저장 조합에 넣지 않았다.

**이전 표본과 대조** — 2026-12-31 표본과 비교해 31개 모두 텍스트의 자연 픽셀 위치·크기(정수 반올림)와 초과량이 같았다. 텍스트 차이는 예매번호가 빈 stub-empty의 연도 기반 대체 번호와 35mm-landscape-empty의 필름 키코드뿐이다. 위 표의 조판 증상은 이전 육안 검토와 이번 DOM 비교를 함께 근거로 삼았다. JPEG 픽셀은 여백과 샤픈이 달라 직접 비교하지 않았다.

**입력 보조 확인** — 테스트 이미지와 합성 OCR 응답으로 극장·상영관·25시를 넣고 KOBIS 빈 결과와 긴 후보 선택, 배우 상세 응답, 자동저장 및 새로고침 복원을 거쳤다. 400·320px 양 테마에서 후보의 하단은 y667, 270px 키보드 합성 시 y397이었다. 1.25배 합성 시 하단은 y316이지만 오른쪽 끝은 각각 x388·308로 합성 뷰포트 폭 320·256을 넘었다. 실제 확대·키보드 가림 판정은 유보한다.

## #847에 넘길 판단

[앱 구현 기준](../MOOD_FEATURES.md)에 적힌 방향은 글자 크기 줄이기(18px 하한), 줄 바꿈, 말줄임 순이다. Stub은 원제부터 빼고 필요하면 출연을 뺀다. 빈 값은 라벨과 선도 접는다. Criterion의 자동 한줄평은 제거할 예정이다. 관련 규칙은 마스터의 목표이며 위 표는 현재 앱을 측정한 결과다.

| 미결정 사항 | 표본과 권고 |
|---|---|
| 무드별로 끝까지 남길 정보 | minimal-long과 editorial-long의 실제 좌석 누락을 먼저 줄이고 criterion-long과 stub-long의 로고·영화 정보 영역을 나눈다. 35mm 두 방향은 원제를 두 줄로 보낸 뒤 제목과 관람정보를 다시 확인한다. 필름 장식과 컷 경계는 눈으로도 본다. |
| 숨김과 0점, 재개봉 날짜 없음 | hidden과 empty를 구분한다. 사용자가 숨긴 글은 기본 문구로 대체하지 않고, 0점과 미입력을 같은 상태로 볼지, 날짜 없는 재개봉에 라벨만 남길지 소유자가 결정한다. |
| 한줄평·서명 pt | #847에서 지원 스타일별 최소·기본·최대값과 증분을 정한 뒤 #882에서 입력 패널을 다룬다. 18px 점검 기준을 사용자 조절 단위로 환산해 확정하지 않는다. |

실물 인쇄, 실기기, 실제 OCR·KOBIS 서비스, 모든 무드의 업로드·이미지 복원 대기 및 모든 조합의 육안 검사는 미확인이다. 이 진단에서 무드 렌더나 앱 UI를 수정하지 않았다.
