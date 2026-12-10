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
- `packages/worldpacks` 팩 스키마(zod)·검증기 + `packs/<id>/pack.json`(시즌 1용) + `candidates/<id>.json`(다음 세계 후보 풀) + 생성기(후보 고르기, 유산 반영, knob 조정)
- `apps/sim` CLI (`sim`, `balance`, `season start|next`, `export-obsidian`, `index-runs`)

## 실행
- `npm run sim -- --pack archipelago-01 --seed 1 --mock --turns 120` → `runs/<seasonId>/log.json` (`--out runs/sample` 로 경로 지정 가능)
- `npm run sim -- --pack archipelago-01 --seed 1 --llm --max-turns 30 --budget 2` → LLM 실행. `ANTHROPIC_API_KEY`(환경변수 또는 루트 `.env`)가 없으면 실행하지 않는다. `--max-turns`·`--budget` 필수. 모델·가격표는 `config/llm.json`, 모델은 `LORD_MODEL`/`ADVISOR_MODEL`/`CHRONICLER_MODEL`로 덮어쓴다. 사용 통계는 `runs/<id>/llm-stats.json`.
- `npm run balance -- --pack archipelago-01 --n 1000` → 콘솔 표 + `runs/balance-<timestamp>.json`
- `npm run season:start` → `runs/season-001/`, `npm run season:next [-- --pick <번호|id> | --auto] [--mode legend|descendants|parallel]` → 검증 → 300시드 밸런스(0.25~0.42, knob 자동 조정 최대 3회) → 플레이 → 유산. 시즌 명령의 `--llm --budget` 상한 $3.
- `npm run export:obsidian -- --season N | --all` → `exports/obsidian/` (gitignore)
- `npm test`, `npm run typecheck`

## 코딩 규칙
- TypeScript strict(+`noUncheckedIndexedAccess`). 런타임은 tsx, 테스트는 vitest.
- 엔진 공개 API는 입력 상태를 변경하지 않는다(내부에서 `structuredClone` 후 변경).
- 에이전트 난수는 엔진 rng와 분리(`seed·turn·faction` 해시로 별도 rng) → 리플레이는 결정 목록만으로 재현된다.
- 모든 행동은 `ActionSchema`(zod) + 엔진 유효성 검사를 거치고, 실패는 `INVALID_ORDER` 이벤트.
- 수치는 `packages/engine/src/config.ts`의 `DEFAULT_CONFIG`에 모으고, 팩 `balanceKnobs`로 덮어쓴다.

## 구현 결정 기록
(모호한 규칙을 어떻게 해석했는지 한 줄씩)
- 월드팩의 세력 관련 키(namePools, palette.factions 등)는 원형 id(`might|wealth|trust`)로 통일했다. 세력 1개 = 원형 1개라 별도 FactionId가 필요 없다.
- AP: 행동 1개 = AP 1. 서신(`letters`, `DIPLOMACY LETTER/ULTIMATUM`)은 AP 없이 턴당 3통. 조약 제안/파기는 AP 1, 양측이 같은 종류를 2턴 안에 서로 제안하면 체결.
- `MOVE_FLEET`은 자기/동맹 섬으로만. 중립·적 섬은 `ATTACK`. "함대 공격"은 그 함대가 있는 섬을 공격하는 것으로 통일(`target`=섬 id).
- 이동: eta = 항로 길이 ±1(순/역풍) −1(출발 섬이 자기 항구) , 최소 1. eta 1이면 그 턴에 도착·전투. 같은 항로를 반대로 지나는 적대 함대는 해상 조우.
- 해결 순서 세부: 외교 → 첩보 → 기도 → **용병 배치(즉시)** → 이동 명령/해상 조우 → 화공 → 도착 전투 → 모집/건설/등용/임명. 세력 처리 순서는 턴마다 회전.
- 전투: ratio ≥1.15 결정적 점령, 1.0~1.15 출혈 점령, 0.9~1.0 교착(공격측 귀환), <0.9 격퇴. 손실률 공격 0.35/ratio, 방어 0.35×ratio(승자가 항상 덜 잃게 보정). 점령 시 공격 함대의 25%가 주둔군이 된다.
- 동맹 자동 참전: 공격받는 섬에 있는 동맹 함대 + 인접 1홉의 동맹 함대가 방어 전력에 합산된다.
- 화공 위력 = (18 + 12×불배 수) × 2.0 × 상성. 해결 시점 바람이 순풍이 아니면 역풍 폭발로 공격 함대가 위력×1.5 피해. 불배는 성공/실패 모두 소모.
- 바람 기도는 영향력 20, 성공률 85%(실패도 쿨다운 소모). 바람 방향 d는 "불어가는" 방향, 각도 d×60°(화면 좌표, 0=동).
- 조약 상대를 공격하면 즉시 공개 위반(TREATY_VIOLATED). `BREAK_TREATY secret:true`는 발각 30%(+30% 피해자가 trust)일 때만 신용 하락.
- 첩보 성공률 = (base + 0.25×영향력차/100 + 0.03×(최고 지모−5) + 시그니처 0.2) × 상성, [0.03, 0.95]. 발각률 성공 20%/실패 60%, 대상이 trust면 +15%.
- 안개: 거짓 소문 수 = 실제 소문 수 × falseRate/(1−falseRate). trust 영역의 소문은 오차 ×1.5(안개 장막). 관측 밖 섬은 주둔군 소문도 생성. 동맹은 시야 공유, SCOUT는 다음 턴 대상 함대를 정확히 보여준다.
- 군주는 휘하 인물의 충성도를 모른다. 대신 실제 값에 ±12 소음을 섞은 3단계 `mood`(steady/uneasy/restless)만 본다.
- 배신 확률 = 0.04 + 0.04(야망−5) − 0.05(의리−5) + (35−충성)/80 + 0.15×제안강도, [0.02, 0.85]. 이탈한 함대는 새 세력의 가장 가까운 섬으로 옮겨 간다. 이탈자 충성은 55에서 시작.
- 수도 함락 시 그 세력 군주가 35% 확률로 사망 → 후계 위기. unrest ≥85인 비수도 섬은 봉기해 중립이 된다. unrest >50인 섬은 수입 절반.
- 소멸한 세력의 섬은 중립, 인물은 재야 인재가 된다. 사령관 없는 함대에는 보직 없는 장수가 자동 배치된다.
- 승패: 균형 엔딩은 점수 1위가 2위보다 5% 이상 높을 때만 판정승, 아니면 무승부. 몰락 후 종반전은 섬 수로 판정. 승률 분모는 전체 게임(무승부 포함), 무승부율은 별도 출력.
- 리플레이 결정론: 엔진 rng는 상태에 저장, 에이전트·사관 rng는 `hashSeed(seed, turn, …)`로 분리. 리플레이는 로그의 군주 `actions`+`letters`만 다시 넣는다.
- 몬테카를로의 성향 배정: 시드마다 aggressive/schemer/turtle 순열을 섞어 세 세력에 하나씩.
- 밸런스 조정 기록(1000시드): R0 기준선 길이 32턴 → R1 주둔군 강화(일반 18, 수도 40·요새 2) 길이 69 → R2·R3 배신 과다(인물 이탈 11.6/게임) 완화: 이간/매수 충성 하락폭↓, 제안 감쇠↑, 이간 비용 20, 휴리스틱 첩보 빈도↓ → R4 철갑 승률 0.28 경계: 약탈 35 → R5 길이 중앙값 64 경계: 주둔군 일반 20, 수도 50. 최종 R5에서 9장 기준 모두 충족.
- M2 뷰어: 로그만 읽는다(`meta.skin`에 팩 표기를 담아 로그가 자기완결). 엔진은 타입만 import, 바람 순/역풍 판정은 표시용으로 뷰어에 복제(규칙 재계산 아님). `runs/`를 Vite publicDir로 써서 `index.json`·`<시즌>/log.json`을 정적으로 서빙.
- 세력 시점의 소문 유령 함대는 그 세력의 `rumors`만 그린다. 신의 시점 "소문 대조" 렌즈는 같은 소문을 실제 병력/허위 여부와 나란히 보여준다.
- 파일 드롭/열기로 읽은 로그는 경로가 없으므로 `#/play/~file`로 표시해 재요청을 막고, 새로고침 시 샘플로 돌아간다.
- M3 LLM: 구조화 출력은 역할별 도구 1개(`submit_orders`/`submit_advice`/`write_chronicle`/`write_chapter`) + `tool_choice: auto` + 프롬프트 지시. Sonnet/Haiku 5.5는 강제 tool_choice가 400이라 auto를 쓰고, 도구를 안 부르면 검증 실패와 같이 1회 재시도한다. 행동은 평평한 객체로 받아 `normalizeActions` 후 엔진 zod 스키마로 검증, 해결 단계에서 엔진이 다시 검증(INVALID_ORDER).
- 프롬프트는 `FactionReport`(안개 적용)로만 만든다. 모사는 군주의 비밀 목표·기억 대신 자기 기억을 받는다. 모사의 hiddenAgenda는 군주 프롬프트에 넣지 않는다. 서신은 `<letter>` 인용문으로만 넣고 꺾쇠를 지운다.
- 재시도: 429/5xx/연결 오류는 SDK의 지수 백오프(`maxRetries: 3`)에 맡긴다. 401/403/404/400은 시즌을 즉시 멈춘다(FatalLlmError). 그 밖의 실패는 해당 호출만 휴리스틱 폴백(`fallback: true`).
- 생각(thinking)은 모델 기본값(adaptive)에 `effort: low`로 비용을 누른다. 시스템 프롬프트(규칙 요약+역할+인물)에 `cache_control`.
- BudgetGuard: 호출마다 가격표로 비용 누적, 80% 경고, 100%면 다음 턴부터 휴리스틱(`meta.mode='mixed'`, `meta.llm.switchedToHeuristicAt`). 한 턴 안의 병렬 호출만큼은 한도를 살짝 넘을 수 있다.
- LLM 사관은 엔진 이벤트 요약(`eventDigest`)과 군주들의 공개 발언만 받는다. 10턴마다 장 요약을 `TurnRecord.chapter`에 남긴다.
- M4 시즌: 시즌마다 세계가 통째로 바뀐다(색·바탕 무늬·함대 모양·글꼴·용어). 엔진 규칙과 상성 고리는 그대로, 바뀌는 것은 팩 데이터(`visual`, `glossary`, 이름, 환경력)뿐. 후보 고르기는 직전 세계와 지도 테마(+4)·톤(+2)이 다를수록, 이미 쓴 세계는 −10.
- 유산 → 다음 세계: 기계 효과는 유물 hook → 같은 원형 세력의 modifier(화이트리스트 6종, 최대 4개)뿐. 나머지(전설·속담·지명·상처·씨앗)는 이름·사건 문구·사관 문체·소개 문구로만 들어간다. `initial_trust_plus_10`은 쌍이 필요해 유물로 넘기지 않는다.
- 연속성: legend(기본)는 전설 이름을 딴 땅 2곳, descendants는 지명 유래 땅 + "○○ 2세" 재야, parallel은 이전 인물 이름이 같은 원형 세력 이름 풀 앞에 들어간다.
- 검증 우회 없음: `season:next`는 validatePack 실패면 밸런스 전에 멈추고, 밸런스 실패면 `season.json` status `rejected`. LLM 팩은 validatePack을 zod transform으로 감싸 오류 문장이 재시도 피드백이 되고, 두 번 실패하면 같은 지도 테마의 내장 팩으로 대신한다.
- 휴리스틱 군주는 `config.ap` 대신 `report.ap`(modifier 반영)를 쓴다. modifier가 없으면 같은 값이라 기준 밸런스는 그대로(1000시드 .327/.345/.301, 중앙값 88).
- mock 유산·연대기의 '수도/화공/섬'은 팩 용어(`islandKindLabels.capital`, `glossary.FIRE_ATTACK`, `glossary.island`)로 바꿔 쓴다.
- 뷰어: 월드팩 visual → CSS 변수(앱 루트) + 지도 `#waves`/`#swell` 패턴(ThemePatterns) + FleetGlyph. 명장면 PNG는 지도 SVG에 계산된 스타일을 박아 넣어 캔버스로 그린다(외부 CSS 없이 같은 모습).
- 연재(live): 한 화 = `advanceLive`로 체크포인트에서 N계절. mock/LLM 루프 본문을 `mockTurn`/`llmTurn`으로 뽑아 시즌 실행과 연재가 같은 코드를 쓴다. 체크포인트(JSON)에는 엔진 상태와 군주의 carry(계획·발언·결과)가 들어가 화를 건너도 맥락이 이어진다. 공개 기록을 먼저 쓰고 체크포인트를 마지막에 써서, 중간에 죽으면 다음 실행이 어긋남을 잡고 멈춘다.
- 다음 화 예고는 이미 움직이는 것(항로 위 공격 함대, 밀서를 받은 장수, 신뢰 낮은 맹약, 벼랑 끝 세력, 접전)에서 고르고, 직전 화와 같은 문장은 뒤로 미룬다. 확정된 미래는 말하지 않는다.
- 투표 배당 = (전체표+1)/(그 세력 표+⅓), 상한 10. 점수 = 맞힌 화마다 10×그 화의 배당. 돈·상품 교환 없음(사행성 방지).
- 공유 카드는 서버 이미지 라이브러리 대신 사이트의 `#/card` 화면을 헤드리스 크롬으로 찍는다(뷰어와 같은 지도·글꼴). 인스타 API가 JPEG만 받으므로 JPEG.
