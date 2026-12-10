# Tri-Tide · 세 개의 조류

세 세력이 가위바위보 상성(**무력 > 재력 > 신망 > 무력**)으로 맞물린 턴제 전략 시뮬레이션.
규칙은 결정론 코드가, 판단과 서술은 (원하면) LLM이 맡는다. 한 시즌이 끝나면 **세계가 통째로 바뀐다**:
군도의 바다 전쟁 다음에는 불·풀·물 세 원소의 땅, 그다음은 사막 대상로, 부서진 궤도, 대학 학생회… 이전 시대는 전설·유물·속담으로만 남는다.

설계 문서: [`SPEC.md`](SPEC.md) · 구현 규칙과 결정 기록: [`CLAUDE.md`](CLAUDE.md)

## 설치

```bash
node -v        # 20 이상
npm install
npm test       # 테스트
npm run typecheck
```

## 빠르게 보기 (LLM 없이, 무료)

```bash
npm run season:start                 # 시즌 1 (기본 세계: 삼분 군도) → runs/season-001/
npm run season:next                  # 다음 세계 후보 3개를 보여 주고 멈춘다
npm run season:next -- --auto        # 1번 후보로 진행: 검증 → 300시드 밸런스 → 시즌 2 플레이
npm run viewer                       # http://localhost:5173 · 리플레이, 시즌 아카이브, 세계 전환 화면
```

단판 실행과 밸런스 점검:

```bash
npm run sim -- --pack archipelago-01 --seed 1            # runs/<id>/log.json
npm run balance -- --pack archipelago-01 --n 1000        # 몬테카를로 표
```

## 시즌 진행

| 명령 | 하는 일 |
|---|---|
| `npm run season:start -- [--pack <id>] [--seed N]` | 시즌 1을 연다. `--pack`은 `packs/`의 팩 또는 `candidates/`의 후보 id |
| `npm run season:next` | 직전 시즌의 유산(`legacy.json`)을 읽고 새 세계 후보 3개를 `candidates.json`에 적고 멈춘다 |
| `npm run season:next -- --pick <번호\|id>` | 후보를 골라 진행. `--auto`는 1번 |
| `… --mode legend\|descendants\|parallel` | 연속성 모드 (기본: 후보의 `defaultContinuity`, 내장 후보는 전부 `legend`) |
| `… --no-play` | 팩만 만들고(검증·밸런스까지) 플레이는 하지 않는다 |
| `… --seed N` | 시즌 시드 (기본: 시즌 번호) |

`season:next`가 하는 일:

1. **유산 읽기**: 전설 3, 유물 2(기계 효과 hook), 속담 5, 지명 유래 5, 시대의 상처 3, 다음 이야기의 씨앗 2.
2. **후보 3개 제안**: 직전 세계와 지도 테마·톤이 다를수록, 아직 안 쓴 세계일수록 앞에 온다(대담한 테마 전환).
3. **유산 반영**:
   - `legend` (기본): 전혀 다른 세계. 이전 시대는 전설로만 남는다. 전설의 이름을 딴 땅 2곳이 생기고, 속담은 조용한 계절의 문구에, 전설은 징조 문구에 들어간다.
   - `descendants`: 같은 세계의 먼 훗날. 지명 유래의 땅 이름이 남고, 전설의 후손(“○○ 2세”)이 재야 인재로 나온다.
   - `parallel`: 평행우주. 이전 인물들이 같은 원형의 세력에서 다시 태어난다.
   - 공통: 유물의 hook가 같은 원형 세력의 **modifier**가 된다(화이트리스트 6종, 아래 표). 사관 문체에 이전 시대의 상처·씨앗이 추가된다.
4. **검증 (우회 불가)**: 스키마, 원형 3종 정확히 하나씩, 이름 중복, 금지어(삼국지 고유명사·실존 상표/인물/작품), modifier 화이트리스트, balanceKnobs 허용 범위.
5. **밸런스**: 300시드 몬테카를로로 세력별 승률이 **0.25~0.42** 안인지 본다. 벗어나면 허용 범위 안에서 손잡이(knob)를 한 칸씩 움직여 최대 3번 다시 돌리고, 그래도 안 되면 원인을 출력하고 시즌을 시작하지 않는다(`season.json` status `rejected`, `balance.json`에 기록).
6. **플레이 + 다음 유산 작성**.

시즌 폴더 `runs/season-NNN/`: `season.json`(상태·결말·밸런스) · `pack.json`(검증된 팩) · `candidates.json` · `balance.json` · `log.json` · `legacy.json`.

| modifier | 효과 |
|---|---|
| `ap_bonus_once_per_10` | 10계절마다 한 번 행동력 +1 |
| `wind_cooldown_minus_3` | 환경력 기도 쿨다운 −3 (신망 원형만) |
| `initial_trust_plus_10` | 두 세력의 첫 신뢰 +10 |
| `starting_relic_gold_plus_20` | 시작 금화 +20 |
| `rumor_noise_minus_10` | 받는 소문의 오차 −10%p |
| `recruit_cost_minus_10` | 모집 비용 −10% |

## 뷰어

`npm run viewer` (개발 서버) 또는 `npm run build:site` → `dist/site/` 정적 사이트(어디에든 올리면 된다. `runs/`의 로그가 함께 복사된다).

- **리플레이**: 재생/탐색(←/→, Shift는 10칸), 신의 시점과 세력 시점(안개), 소문 대조 렌즈, 평면/입체(T).
- **세계마다 다른 화면**: 월드팩 `visual`이 색, 지도 바탕 무늬(바다 물결/모래 언덕/별과 궤도/캠퍼스 모눈/원소 문양), 함대 모양(배/낙타 대상/함선/버스/정령), 글꼴을 바꾼다. 패널의 용어는 팩 `glossary`(섬→오아시스→정거장→건물 …)를 따른다.
- **명장면 카드 PNG**: 툴바의 버튼. 지금 장면의 헤드라인·한 줄·지도를 1200×630 이미지로 저장한다.
- **시즌 아카이브** (`#/archive`): 시즌 카드(세계, 결말, 승자, 명장면 3개, 리플레이), 계보도(연속성 모드와 이어받은 유물), 유산 도감(전설·유물·속담·지명 유래).
- **세계 전환 화면** (`#/transition/N`): 지난 시대의 마지막 연대기와 시대 평가 → 새 세계 소개.

## 매일 연재 (live)

시즌을 한 번에 끝까지 돌리지 않고 **하루 한 화(1~2계절)** 씩 이어 쓴다. 미래는 아직 계산되지 않았으므로 스포일러가 없다.
같은 시드면 끊어서 이어 써도 한 번에 돌린 시즌과 매 계절 똑같다(테스트로 확인).

```bash
npm run live:start -- --pack archipelago-01 --seed 1 --schedule "매일 20:00"   # 프롤로그 공개
npm run live:next                                  # 다음 화 (mock, 무료)
npm run live:next -- --llm --budget 0.3            # LLM으로 다음 화. 한 화 상한 $1, 시즌 누적 상한 --season-budget (기본 $10)
npm run live:status
npm run build:site && npm run live:share -- --reel # 공유 카드·영상·미리보기 페이지
npm run live:social                                # SNS 게시물 파일 (연습). --publish 로 실제 게시
```

| 파일 | 내용 |
|---|---|
| `live-state/<id>/checkpoint.json` | 다음 화를 이어 쓰는 데 필요한 전부 (엔진 상태·군주의 계획·누적 비용) |
| `runs/live/<id>/season.json · turns.json · episodes.json` | 공개 기록. 화마다 제목·지난 이야기·명장면·다음 화 예고·순위 |
| `runs/live/<id>/cards/` | 화마다 미리보기 1200×630, 인스타 피드 1080×1350, 스토리 1080×1920 (JPEG), 최신 화 영상 mp4 |
| `runs/live/<id>/social/ep-N/` | 캡션·게시물 정보, 실제 게시 기록 `published.json` (두 번 올리지 않는다) |

뷰어의 **오늘의 이야기**(`#/live`): 지난 이야기 → 이번 화 계절 자동 재생 → 다음 화 예고 → 승자 예측 투표(비율·배당·예측 흐름·순위표·칭호) → 회차 목록.
투표는 `runs/live/config.json` 이 없으면 **로컬 연습 모드**(이 브라우저에만 저장, 다른 표는 가짜)이고, Supabase를 연결하면 진짜 투표가 된다(`supabase/schema.sql`).
점수와 칭호는 재미용이며 돈이나 상품으로 바꿀 수 없다.

매일 자동 진행·배포·게시는 `.github/workflows/live-episode.yml`. 계정 연결 순서는 [`docs/LIVE-SETUP.md`](docs/LIVE-SETUP.md).

## 옵시디언 내보내기

```bash
npm run export:obsidian -- --season 3      # 또는 --all
```

`exports/obsidian/시즌 003 <세계>/`에 시즌 문서(frontmatter: season, pack, ending, winner, era, tags), 장별 문서, 인물·세력·유물 문서가 생기고 본문의 이름이 `[[링크]]`로 이어진다. 폴더를 옵시디언 볼트에 넣으면 그래프 뷰로 시대 간 연결을 볼 수 있다.

## LLM 실행과 비용 주의

LLM은 **`--llm`을 명시할 때만** 쓴다. 기본은 전부 mock(무료, 결정론).

- 키: 환경변수 `ANTHROPIC_API_KEY`(클라우드 세션에서는 `ANTHROPIC_*` 이름이 걸러지므로 `TRITIDE_API_KEY`도 읽는다) 또는 루트 `.env`(gitignore됨). 키는 어디에도 출력하지 않는다.
- 모델·가격표: `config/llm.json` (군주·사관 `claude-sonnet-5-5`, 모사 `claude-haiku-5-5`). 환경변수 `LORD_MODEL`/`ADVISOR_MODEL`/`CHRONICLER_MODEL`로 바꿀 수 있다.
- `--budget <USD>`는 필수다. BudgetGuard가 80%에서 경고하고, 다 쓰면 남은 턴을 휴리스틱으로 돌린다.
- 실측(30턴, 2026-12): 약 **$0.06/턴** → 120턴 한 시즌이면 대략 $7 안팎. 하루 1~2턴씩 진행하면 비용이 그만큼 나뉜다.

```bash
npm run sim -- --llm --max-turns 30 --budget 2                           # 단판
npm run season:next -- --llm --budget 3 --max-turns 30 --auto            # LLM 세계 전환 데모 (상한 $3)
```

시즌 명령의 `--budget` 상한은 $3이다. `--llm` 세계 전환에서는 사관이 시대 평가·유산을 쓰고, LLM이 후보 3개와 월드팩 전체를 만든다. LLM이 만든 팩도 같은 검증과 300시드 밸런스를 통과해야 하며, 검증에 실패하면 같은 지도 테마의 내장 팩으로 대신한다.

## 새 세계(월드팩) 추가하기

코드 변경 없이 JSON 파일 하나면 된다.

1. `packages/worldpacks/candidates/<id>.json`을 만든다. 형식은 기존 파일(예: `desert.json`)과 같다:
   - `candidate`: 개념, 원형 매핑(무력/재력/신망이 이 세계에서 누구인지), 환경 힘, 톤(`epic|dark|humor|mythic`), 지도 테마(`sea|desert|void|campus|elemental`), 기본 연속성.
   - `pack`: 이름·세력 3개(원형 하나씩)·지형 이름 풀(18개 이상)·인물 이름 풀·용어집·사건 문구·색(`palette`, `visual.colors`)·소개(`intro`)·필요하면 `balanceKnobs`.
2. 검증과 밸런스는 시즌 진행 중에 자동으로 돈다. 미리 확인하려면 `npm run season:next -- --pick <id> --no-play`.
3. 시즌 1의 기본 세계로 쓰려면 `packages/worldpacks/packs/<id>/pack.json`에 `pack` 부분만 넣고 `npm run season:start -- --pack <id>`.

규칙: 모든 이름은 창작. 삼국지 고유명사, 실존 인물·기업·상표·게임 이름은 검증기에서 막힌다. 지도 테마는 위 5종 중에서 고른다(새 테마의 바탕 무늬·함대 모양은 `apps/viewer/src/components/ThemePatterns.tsx`, `Icons.tsx`에 추가).

## 구조

```
packages/engine      결정론 규칙 엔진 (상태, 전투, 경제, 외교, 첩보, 안개, 승리, 유산 스키마, modifier)
packages/agents      휴리스틱/LLM 군주·모사·사관, 유산 작성(mockLegacy/llmLegacy), LLM 세계 생성
packages/worldpacks  팩 스키마·검증기, packs/(시즌 1용), candidates/(다음 세계 후보 풀), 생성기
apps/sim             CLI: sim, balance, season, export-obsidian, index-runs
apps/viewer          Vite + React 리플레이 뷰어
```

## 알려진 한계

- mock 사관·유산은 템플릿이라 문장이 반복적이다. 풍부한 서사는 `--llm`에서 나온다.
- 내장 후보 풀은 4개(원소·사막·궤도·캠퍼스)라, 시즌 5가 지나면 이미 쓴 세계가 다시 나온다(유산 반영으로 이름·지명·효과는 달라진다). 새 후보 JSON을 넣거나 `--llm`으로 새 세계를 만들면 된다.
- 지도 모양(섬 배치)은 모든 세계가 같은 생성기를 쓴다. 테마는 색·무늬·이름·함대 모양으로 바뀐다.
