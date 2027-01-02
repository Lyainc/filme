# #826 페이지 마스터 — 영사실

#826 리뉴얼 3단계 산출물이에요. 소유자가 고른 F′(`f-refined`, "영사실")를 바탕으로 앱 화면 전체를 393 기준 프레임과 상태 변형, 레드라인, 컴포넌트 사양, 토큰, 기능·요구 추적표, 레퍼런스 근거표로 정의해요. 프로덕션 코드(`src/`)와 Seed(4단계)는 범위 밖이에요.

## 여는 법

정적 서버로 이 폴더의 상위(`docs/mockups/`)를 띄우고 `826-master/index.html`을 열어요. `file://`로도 열리지만 Pretendard·Nunito는 CDN에서 받아서 오프라인이면 시스템 서체로 보여요.

위 막대에서 프레임 폭(393/375), 테마(시스템/라이트/다크), 레드라인을 바꿔요. 쿼리로 고정할 수도 있어요: `?fw=375&theme=dark&rl=off#editor`.

## 구성

| 파일 | 역할 |
| --- | --- |
| `master.css` | `--pr-` 토큰(라이트·다크)과 모든 컴포넌트·프레임 스타일 |
| `lib.js` | 프레임 조각 빌더(상단 줄·티켓·패널·슬라이더…)와 레드라인 실측 |
| `frames.js` | 프레임 34개 · 상태 변형 95개 정의(상태 설명·컴포넌트·흐름·메모). 모바일 전용 |
| `data/components.js` | 컴포넌트 사양(구성·크기·토큰·변형·상태·대응 파일) |
| `data/trace.js` | 현재 기능 52개 · 이관 요구 6개 추적 |
| `data/refs.js` | 레퍼런스 근거표(판정 채택 · 불채택 · 참고 · 실측 채택) |
| `evidence/*.js` | 근거 단위. 파일 하나 = 마스터의 절 하나 = 캔버스 "근거" 보드 하나. `00-unit.js`가 등록·표·프레임 옆 주석 헬퍼 |
| `data/verify.js` · `verification/` | Aside 렌더 검사 기록 |
| `render.js` | 페이지 목록·라우팅·표 렌더 |
| `check.js` | 렌더 검사 `MASTER_CHECK()` |

출발 자료는 브랜치 `docs/826-direction-mockups` 81f7039의 `docs/mockups/826-directions/`(방향 목업 A~F, `f-refined.html`, `shared/features.js`)예요. 이 브랜치에선 마스터가 대체해서 지웠고, 그 커밋에서 언제든 꺼내 볼 수 있어요.

## Claude Design

- 디자인 시스템 [FILME 영사실](https://claude.ai/artifact/MBMFZaMMAytrVv5HTgnxc8): 토큰·컴포넌트·로고 마크·Pretendard. `node tools/gen-ds.js <출력폴더>`로 생성해요.
- 캔버스 [FILME 리뉴얼](https://claude.ai/artifact/4cvubgJpHC9ANQudDDoJ5F): 페이지 "페이지 마스터" · "근거" · "결정 · 비교판" · "작업 중 목업". `node tools/gen-canvas.js <출력폴더> [단위id]`로 생성해요. 근거는 `evidence/` 단위를 생성기가 직접 불러 보드 하나씩 그려요(스냅숏 없음). 단위 하나를 고쳤으면 두 번째 인자로 그 근거 보드를 선택해요. 프레임에 걸린 문구 변경과 기능 · 요구는 프레임 보드 오른쪽 사양에도 붙으므로 생성기가 모든 프레임을 다시 계산하고 바뀐 파일을 출력해요. 다른 근거 단위에서도 차이를 발견하면 경고하니 전체 생성으로 다시 확인해요. `index.html`의 evidence 스크립트 목록이 폴더와 다르거나 추적표 점검(누락 · 참조 오류)이 0이 아니면 생성이 멈춰요.
- 작업 중 목업은 그 캔버스 한 곳에 계속 더해요. 결정을 받을 비교판은 `decisions/D번호-주제.dc.html`(원본은 이 폴더 `decisions/`), 탐색 시안은 `wip/W번호-주제.dc.html`. 결정이 나면 아트보드 제목과 표지 결정 표를 같은 날 고쳐요.
- 마스터 프레임은 레포 원본(`frames.js`)에서 생성해요. 캔버스에서 손으로 고친 건 다음 생성 때 덮이니 레포에 옮겨 적어요.
- 두 아티팩트는 비공개예요. 다른 사람이 보려면 각 페이지의 Share에서 공유해야 해요.

### 생성 · 게시 대조 (#838)

아티팩트의 현재 게시본 전체를 내려받아 `published/project/`에 둬요. 결정 · 작업 중 보드의 원본과 배치를 보존하려면 게시용 생성에는 반드시 이 기준 폴더를 사용해요. 출력 폴더는 새 경로를 사용해요.

```sh
node tools/gen-canvas.js /tmp/canvas-next --baseline /tmp/published/project
# 한 근거 단위만 갱신할 경우 (id는 evidence/*.js의 EV id)
node tools/gen-canvas.js /tmp/canvas-next <단위id> --baseline /tmp/published/project
```

`ADD` · `CHANGE` 목록은 기준과 내용이 달라 업로드할 파일이에요. `REMOVE`는 새 생성 결과에 없는 파일이니 게시에서 지우기 전에 확인해요. `canvas.json`도 목록에 있으면 검토해요. 별도 기준을 생략하면 기존 출력 폴더의 `project/`와 비교해요. 새 출력에 이미 남아 있는 오래된 파일은 자동 삭제하지 않으며 새 경로에 다시 생성하도록 중단해요.

선택하지 않은 근거 보드는 기준 폴더의 내용과 크기·제목을 유지하고, 기준에 없는 보드는 새로 생성해요. 기존 `decisions/` · `wip/` 파일과 인덱스의 아트보드 배치는 그대로 이어받아요. 기준에 있는 D01·D02와 결정·작업 페이지 메모는 로컬 원본을 바꿔도 덮어쓰지 않아요. 기준 폴더에서 D01~D25의 파일 · 인덱스 등록 · 배치 순서 중 하나라도 빠졌다는 경고나 선택 단위 외 변경 경고가 나오면 게시를 멈추고 전체 기준을 확보하거나 전체 생성한 뒤 목록을 확인해요. 게시본 없이 처음 만든 로컬 출력은 D01 · D02만 초기 생성해요.

게시 이후 새 버전의 전체 `project/`를 다시 내려받아 아래 명령으로 대조해요. 전체 파일 경로와 내용을 검사하며, HTML은 게시 시 바뀌는 SVG 빈 태그, HTML void 태그, boolean 속성과 본문 따옴표(`&quot;`)의 표기만 정규화해요. 생성 시 내용이 같은 HTML 파일과 줄은 이전 게시본 표기를 유지해요. JSON은 구조를 비교하고 디자인 시스템의 `design-system.json`에 한해 `lastChange`를 제외해요. 두 명령 모두 `0 file(s) differ` (종료 코드 0)가 일치예요. 차이가 있으면 경로 목록과 종료 코드 1을 반환해요.

```sh
node tools/project-diff.js /tmp/canvas-next/project /tmp/canvas-published/project
node tools/gen-ds.js /tmp/ds-next
node tools/project-diff.js /tmp/ds-next/project /tmp/ds-published/project
```

### 브라우저 ZIP 대조 시 주의

브라우저의 내보내기 → 기타 형식 및 앱 → ZIP은 열람용이에요. 인덱스가 `artboards` 배열이고 HTML에 실행 스크립트와 디자인 시스템 변수가 추가돼요. 파일을 풀어도 `boards`와 `order`가 있는 원본 `project/`로 쓸 수 없어요. 생성기는 이 ZIP을 기준 폴더로 지정하면 쓰기 전에 중단해요.

2027-01-02에 게시본 원본 `project/`(claude-artifacts MCP의 `read_file` `paths`)를 기준으로 다시 생성해 캔버스와 디자인 시스템을 레포와 맞췄어요. 캔버스는 표지 상태 95개, 보드 79개(결정 D01~D25 포함)이고, 디자인 시스템은 컴포넌트 30개예요. 디자인 시스템 게시본의 `fonts/PretendardVariable.woff2`는 생성기가 만들지 않으니 대조에서 그 파일 하나만 `ADD`로 나오는 게 정상이고, 지우지 않아요. 캔버스 안의 토큰 사본 `ds/filmeprojection/tokens.json`도 생성기가 만들지 않으니 토큰이 바뀌면 게시본에서 따로 고쳐요.
