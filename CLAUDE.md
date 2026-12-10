# CLAUDE.md — Tri-Tide 구현 규칙

설계 기준은 `SPEC.md`. 이 파일은 구현할 때 매번 지킬 것만 요약한다.

## 원칙 (SPEC 1장)
- **규칙은 코드, 판단은 LLM.** 전투·경제·이동·승패는 `packages/engine`의 결정론 코드. LLM은 군주 전략/모사 조언/외교 문장/사관 서술만. LLM 출력은 zod 검증 → 실패 시 1회 재시도 → 휴리스틱 폴백(`fallback: true`).
- **결정론.** 같은 seed + 같은 decisions = 같은 결과. 엔진 안에서 `Math.random`, `Date.now`, 파일/네트워크 IO 금지. 난수는 상태에 저장된 시드 rng(`state.rng`)만.
- **뷰어 분리.** 시뮬은 `runs/<seasonId>/log.json`만 쓴다. 뷰어는 로그만 읽고 엔진 규칙을 다시 계산하지 않는다(공유 타입 import만 허용).
- **데이터 주도 월드팩.** 이름·색·문구·환경력 이름은 `pack.json`. 엔진은 원형 id(`might|wealth|trust`)만 안다. 새 세계관 = 팩 추가(코드 변경 없음).
- **비용 통제.** 기본은 `--mock`. LLM은 `--llm` 명시 + BudgetGuard 상시. 첫 LLM 실행은 `--max-turns 30 --budget 2`.
- **재미 우선.** 규칙 변경 기준은 "배신·오해·역전·명장면이 늘어나는가" → `npm run balance`의 드라마 지표로 확인.

## 금지 (SPEC 2장)
- 삼국지 고유명사(세력·인물·지명·사건명), 기존 게임(코에이 등)의 UI·능력치 명칭 조합·아트, 실존 기업/인물/상표를 월드팩에 쓰지 않는다. 이름은 전부 창작.
- 과설계 금지: 필요 이상의 추상화·의존성 추가 금지.
- 에이전트에게 자기 시점 밖 정보(타 세력 숨은 값, 타 인물 충성도/secretGoal) 전달 금지.

## 구조
- `packages/engine` 순수 규칙 엔진 (상태/rng/지도/행동/해결/전투/경제/외교/첩보/안개/인물/이벤트/승리/지표)
- `packages/agents` 휴리스틱(aggressive/schemer/turtle) + 랜덤 에이전트, 모사, mock 사관
- `packages/worldpacks` 팩 스키마(zod) + `packs/<id>/pack.json`
- `apps/sim` CLI (`sim`, `balance`)

## 실행
- `npm run sim -- --pack archipelago-01 --seed 1 --mock --turns 120` → `runs/<seasonId>/log.json` (`--out runs/sample` 로 경로 지정 가능)
- `npm run balance -- --pack archipelago-01 --n 1000` → 콘솔 표 + `runs/balance-<timestamp>.json`
- `npm test`, `npm run typecheck`

## 코딩 규칙
- TypeScript strict(+`noUncheckedIndexedAccess`). 런타임은 tsx, 테스트는 vitest.
- 엔진 공개 API는 입력 상태를 변경하지 않는다(내부에서 `structuredClone` 후 변경).
- 에이전트 난수는 엔진 rng와 분리(`seed·turn·faction` 해시로 별도 rng) → 리플레이는 결정 목록만으로 재현된다.
- 모든 행동은 `ActionSchema`(zod) + 엔진 유효성 검사를 거치고, 실패는 `INVALID_ORDER` 이벤트.
- 수치는 `packages/engine/src/config.ts`의 `DEFAULT_CONFIG`에 모으고, 팩 `balanceKnobs`로 덮어쓴다.

## 구현 결정 기록
(모호한 규칙을 어떻게 해석했는지 한 줄씩)
