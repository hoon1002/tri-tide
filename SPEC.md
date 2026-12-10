# 세 개의 조류 (Tri-Tide) — 설계 명세 v0.1 (가칭)

> 이 문서는 Claude Code가 구현할 때 따르는 설계 기준이다. 수치는 모두 "시작값"이며, 9장의 몬테카를로 밸런싱으로 조정한다. 문서와 충돌하는 사소한 구현 세부는 합리적으로 판단하되, 1장의 원칙과 2장의 금지 사항은 지킨다.

## 0. 한 줄 요약

세 세력이 군도(群島)에서 패권을 다투는 모습을 LLM 에이전트들이 연기하고, 사람은 지도 위에서 그 드라마를 **관전**하는 시뮬레이션이다. 한 이야기(시즌)가 끝나면 사관이 시대를 기록하고, 그 유산이 다음 시즌의 새 세계관으로 이어진다.

- 사용자: 대학생 개발자 1명. 취미 프로젝트이며 월 API 예산이 한정되어 있다.
- 핵심 재미: 정보 비대칭에서 오는 오해, 모사들의 엇갈린 조언, 배신, 2:1 연합, 결정적 한 방(바람을 이용한 화공).
- 과설계 금지. 다만 1장의 분리 원칙(엔진/에이전트/로그/뷰어)은 지킨다.

## 1. 설계 원칙

1. **규칙은 코드, 판단은 LLM.** 전투 계산, 경제, 이동, 승패는 전부 결정론적 코드가 처리한다. LLM은 군주의 전략, 모사의 조언, 외교 문장, 사관의 서술만 담당한다. LLM 출력은 반드시 스키마(zod)로 검증하고, 실패하면 휴리스틱 에이전트로 대체한다.
2. **결정론.** 같은 시드와 같은 결정 목록이면 같은 결과가 나온다. 난수는 시드 PRNG(`rng`)만 쓴다. 엔진 안에서 `Math.random`, `Date.now` 금지.
3. **시뮬과 뷰어 분리.** 시뮬레이터는 `runs/<seasonId>/log.json`을 쓰고, 뷰어는 로그 파일만 읽는다. 서버나 DB 없이 정적 파일로 재생한다.
4. **데이터 주도 월드팩.** 이름, 색, 문구, 환경력의 이름 같은 "스킨"은 월드팩(JSON)이고, 규칙 구조는 코드다. 새 세계관은 코드 변경 없이 팩 추가만으로 가능해야 한다.
5. **비용 통제.** 기본 실행은 `--mock`(LLM 없음)이다. LLM 실행에는 예산 가드가 항상 켜져 있다.
6. **재미 우선.** 규칙을 추가하거나 바꿀 때는 "배신, 오해, 역전, 명장면이 늘어나는가"를 기준으로 삼고, 9장의 드라마 지표로 확인한다.
7. **독창성.** 2장의 금지 사항을 지킨다.

## 2. 삼국지와의 관계 (고정)

**가져오는 것 (일반적인 장르 DNA)**
- 셋이라서 생기는 균형과 2:1 연합
- 모사의 계략, 배신과 충성, 결정적 전투, 후계 위기
- "통일할 것인가, 공존할 것인가"의 다중 엔딩

**쓰지 않는 것 (금지)**
- 위, 촉, 오 세력명, 삼국지의 인물명, 지명, 사건명 (적벽, 이릉 등 고유명사 포함. 단, "바람을 바꾸는 기도"는 원작을 모르는 사람도 이해되는 독자적 규칙으로만 구현한다)
- 코에이 게임 등 기존 게임의 UI, 능력치 명칭 조합, 아트
- 실존 기업, 인물, 상표명을 월드팩에 사용하는 것

**독자적으로 만드는 것**
- 해양 군도 세계관, 순환 상성 3세력, 환경력(바람), 소문 기반 정보전, 시즌과 유산 시스템

## 3. 기술 스택과 구조

- TypeScript(strict), Node 20+, npm workspaces, vitest, zod
- LLM: `@anthropic-ai/sdk`
- 뷰어: Vite + React + SVG (필요하면 Canvas 보조)
- 디렉토리:

```
tri-tide/
  CLAUDE.md                 # 구현 규칙 요약 (Claude Code가 작성/유지)
  SPEC.md                   # 이 문서
  packages/
    engine/                 # 순수 규칙 엔진 (LLM, IO 없음)
      src/{state,rng,map,actions,resolve,combat,economy,diplomacy,espionage,fog,characters,events,victory,balance}.ts
    agents/                 # 에이전트 계층
      src/{heuristic,llm,prompts,memory,budget,schemas}.ts
    worldpacks/             # 월드팩 스키마, 기본 팩, 생성기
      src/{schema,generator,validate}.ts
      packs/archipelago-01/pack.json
  apps/
    sim/                    # CLI
    viewer/                 # 웹 뷰어
  runs/                     # 생성된 시즌 로그 (gitignore 권장, 샘플 1개만 커밋)
```

- 스크립트(루트 `package.json`):
  - `npm run sim -- --pack archipelago-01 --seed 1 --mock --turns 120`
  - `npm run sim -- --pack archipelago-01 --seed 1 --llm --max-turns 30 --budget 2`
  - `npm run balance -- --pack archipelago-01 --n 1000`
  - `npm run viewer`
  - `npm run season:next` (8장)
  - `npm run export:obsidian -- --season 1`
  - `npm test`

## 4. 시즌 1 월드: 삼분 군도 (archipelago-01)

### 4.1 세력과 순환 상성

세 세력은 서로 다른 "원형(archetype)"을 가진다. 엔진은 원형 id(`might | wealth | trust`)만 알고, 이름과 연출은 월드팩이 정한다.

| 세력 (시즌1 이름) | 원형 | 강점 | 약점 |
|---|---|---|---|
| 철갑 맹약 | might | 전투력, 병력 생산 | 군량 소모가 큼, 정보전에 취약 |
| 황금 상단 | wealth | 수입, 매수, 용병 | 방어와 전투력이 약함 |
| 안개 수도회 | trust | 소문, 이간, 첩보, 바람 기도 | 직접 전투가 약함, 재정이 약함 |

**순환 상성** (먹잇감 → 천적):
- might는 wealth를 압도한다. (상단의 섬을 직접 공격하면 유리하고 약탈이 가능하다)
- wealth는 trust를 압도한다. (돈으로 신도와 첩자를 매수한다)
- trust는 might를 압도한다. (소문과 이간으로 장수와 병사의 충성을 흔든다)

상성 배율 `matrix(attacker, defender)`: 먹잇감 상대 `1.3`, 같거나 중립 `1.0`, 천적 상대 `0.77`. 전투와 첩보(4.8, 4.10)에 모두 적용하고, 값은 설정으로 조정 가능해야 한다.

**왜 이렇게 하는가:** 누가 강해져도 그 세력의 천적이 자연스러운 연합 상대가 된다. 이것이 "2:1 구도"를 규칙으로 만든 장치다.

### 4.2 지도

- 노드 그래프: 섬 18개(노드), 항로(간선) 약 28~34개. 기본은 시드로 생성하되 `archipelago-01`은 보기 좋은 고정 레이아웃을 `pack.json`에 포함해도 된다.
- 생성 규칙: 좌표는 푸아송 디스크로 배치하고, 들로네 삼각분할에서 간선을 솎아 각 노드의 차수를 2~4로 맞춘다. 그래프는 반드시 연결되어야 한다. 세 수도는 삼각형 꼭짓점 방향에 멀리 떨어뜨린다.
- 시작 배치: 세력당 섬 4개(수도 1 + 3), 중립 섬 6개.
- 섬 속성: `id, name, x, y, owner|null, kind(capital|port|fortress|farmland|shrine|market|reef), buildings[], garrison, defense, unrest(0~100)`
- 항로 속성: `a, b, length(1~3턴), bearing(a→b 각도)`

### 4.3 환경력 (바람)

- 바람 방향은 6방위(0~5, 60도 간격). 월드팩이 이름과 표현을 정한다(시즌1은 "바람").
- 매 `windChangeEvery`(3)턴마다 갱신. `windPersistence`(0.6) 확률로 유지, 아니면 ±1칸 회전.
- 항로 이동 시 항로 방위와 바람의 각도 차이가 60도 이내면 순풍(이동 1턴 단축, 공격 배율 1.15), 120도 이상이면 역풍(이동 1턴 증가, 공격 배율 0.85).
- **화공(FIRE_ATTACK):** 화공선 보유 + 순풍 항로에서만 선택 가능. 성공 시 인접 해역의 적 함대에 큰 피해(배율 2.0).
- **바람 기도(PRAY_WIND):** trust 세력 전용 능력. 방향을 지정해 바람을 바꾼다. 쿨다운 10턴. 해결 순서에서 화공보다 먼저 처리된다. 따라서 상대가 순풍을 믿고 화공을 명령한 뒤 바람이 바뀌면 **역풍 폭발(backfire)**로 공격자가 피해를 1.5배로 입는다. 이것이 결정적 순간을 만든다.
- 월드팩에서 환경력은 이름만 바뀐다(예: 모래폭풍, 태양풍, 기류). 규칙은 동일하다.

### 4.4 자원과 경제

세력별 자원 3종: `gold`, `supplies`(군량), `influence`(영향력).

시작값 예시(조정 대상): gold 100, supplies 100, influence 50.

- 섬 건물이 매 턴 수입을 낸다: farmland → supplies +6, market → gold +6, shrine → influence +4, port → gold +2 / 이동 보너스, fortress → defense +, 수도 → 모두 소량.
- 원형 보정: might는 병력 생산 비용 -20%, wealth는 gold 수입 +25%, trust는 influence 수입 +30%.
- 유지비: 함대 strength 1당 supplies 0.1(might는 ×1.5), 건물 유지비 소량.
- supplies가 음수가 되면: 함대 사기 하락, 장수 충성도 하락, 병력 이탈.
- 행동 비용은 4.7 표에 표시한다.

### 4.5 인물

세력당: 군주 1, 모사 2, 장수 3. 무소속 인재 풀 6명(등용 가능).

- 능력치(1~10): `might(담력)`, `wit(지모)`, `charm(덕망)`, `ambition(야망)`, `integrity(의리)` (한글 라벨은 월드팩이 결정)
- 숨겨진 값: `loyalty(0~100)`, `secretGoal` ∈ `seize_throne | revenge | wealth | peace | glory | faith | protect_homeland`
- 에이전트는 **자기 자신**의 secretGoal만 안다. 다른 인물의 충성도와 목표는 신의 시점(뷰어 전용)에서만 보인다.
- 충성도 변화: 군량 부족, 패배, 푸대접(등용 후 방치), 소문, 이간, 매수, 군주의 약속 이행 여부 등.
- **배신 판정(매 턴, 군주가 아닌 인물):** `loyalty < 35` 이고 외부 제안(매수/소문/초청)을 받았으면 `defectChance = f(ambition, integrity, loyalty, 제안 강도)`. 성공 시 그 인물이 지휘하던 함대가 함께 이탈하고, 총독으로 주둔한 섬이면 `loyalty < 20` 일 때 섬이 넘어간다.
- **후계 위기:** 군주가 사망(암살 성공, 전투 사망 이벤트)하면 모사/장수 중 `charm + loyalty` 상위 2인이 경쟁하고, 해당 세력 내 모든 섬 unrest +20, 신임 군주 선출. 야망이 높은 낙선자는 이탈 후보가 된다.
- **재야 인재 영입:** AP 1 + influence 비용. 능력치가 높은 인재일수록 비싸고, 영입 후 일정 기간 loyalty가 낮다.

### 4.6 턴 구조

1턴 = 1계절. 4턴 = 1년. 계절 이름은 월드팩이 정한다.

1. **사건**: 이벤트 카드 드로우(4.11)
2. **정산**: 수입, 유지비, 충성도/민심 자연 변화
3. **정보**: 각 세력의 관측 보고서 생성(4.10, 안개/소문 적용)
4. **모사 회의**: 세력당 모사 2명이 조언 제출
5. **군주 결정**: 행동 최대 3개(AP 3) + 외교 메시지
6. **해결**: 아래 순서로 엔진이 처리
   1. 외교 메시지 전달, 조약 체결/파기
   2. 첩보 행동(첩보, 소문, 이간, 매수, 암살)
   3. 바람 기도
   4. 이동(+함정, 해상 조우)
   5. 전투(화공 포함), 점령
   6. 건설/모집/등용
7. **인물 판정**: 충성도, 배신, 후계
8. **사관**: 턴 요약과 하이라이트 점수
9. **종료 조건 확인**(4.12)

세 군주는 동시에 결정한다(서로의 결정을 모른다).

### 4.7 행동 목록 (AP 3)

모든 행동은 스키마 검증을 거친다. 유효하지 않으면 거부하고 `INVALID_ORDER` 이벤트로 기록한다("명령이 혼선되었다" 연출).

| 행동 | 비용 | 설명 |
|---|---|---|
| `MOVE_FLEET {fleetId, to}` | 0 | 인접 섬으로 이동(항로 길이만큼 소요) |
| `ATTACK {fleetId, target}` | 0 | 인접 섬/함대 공격 |
| `FIRE_ATTACK {fleetId, route}` | 화공선 | 순풍 항로에서 화공(4.3) |
| `RECRUIT {island, amount}` | gold/supplies | 병력 모집 |
| `HIRE_MERCS {island, amount}` | gold (wealth 할인) | 용병. 충성도 낮고 즉시 배치 |
| `BUILD {island, kind}` | gold | farmland, market, shrine, fortress, port, fireship |
| `ESPIONAGE {target, op, subject}` | gold/influence | op: SCOUT, SPREAD_RUMOR, SOW_DISCORD, BRIBE, ASSASSINATE |
| `DIPLOMACY {to, kind, text, secret}` | 0~소량 | kind: PROPOSE_ALLIANCE, NONAGGRESSION, TRADE, ULTIMATUM, CEASEFIRE, BREAK_TREATY, LETTER |
| `PRAY_WIND {direction}` | influence | trust 전용, 쿨다운 10턴 |
| `APPOINT {character, post}` | 0 | 총독, 함대 지휘관, 모사 임명 |
| `RECRUIT_TALENT {character}` | influence | 재야 인재 영입 |

외교 메시지(`DIPLOMACY`)는 AP를 소모하지 않는 "서신"과, AP를 소모하는 "정식 조약 행동"으로 나눌 수 있다. 구현은 단순한 쪽을 택한다: 서신은 턴당 세력당 최대 3통, 조약 체결/파기는 AP 1.

### 4.8 전투

```
A = fleet.strength * matrix(atk, def) * windMult * commanderMult * moraleMult
D = (defFleet.strength + garrison) * (1 + 0.25 * fortressLevel) * moraleMult
ratio = (A / D) * noise(0.85 ~ 1.15)       // noise는 seed rng
```
- `commanderMult = 1 + 0.04 * (commander.might - 5)`
- `moraleMult`는 0.7~1.1 (군량, 최근 승패 반영)
- `ratio >= 1.15`: 결정적 승리(점령, 방어측 피해 큼) / `0.9 ~ 1.15`: 출혈 승리 또는 교착 / `< 0.9`: 격퇴
- 양측 모두 손실이 발생하고 승자의 손실이 더 적다. might가 wealth 섬을 점령하면 약탈로 gold를 얻는다.
- 정확한 사상자 공식은 구현자가 정하되, 단위 테스트로 상성/바람/요새 효과의 방향성을 검증한다.

### 4.9 외교, 신용, 배신

- 세력 간 `trust[a][b] ∈ [-100, 100]` (방향성 있음), 공개 평판 `credit[f] ∈ [0, 100]`
- 조약: **동맹**(공동 시야, 공격받으면 인접 1홉 내 동맹 함대가 자동 참전), **불가침**, **통상**(양측 gold 보너스)
- 조약을 어기면 상대와의 trust가 급락하고, 어긴 사실이 **공개**되면 모든 세력과의 trust와 `credit`이 하락한다. 은밀한 파기는 발각 확률이 있다(안개 수도회의 첩보력이 높을수록 발각이 쉽다).
- **서신:** 공개 선언은 모두가 본다. 비밀 서신은 수신자만 보지만, 가로채기 확률이 있다(trust 20%, 나머지 5%). 가로채면 가로챈 세력의 보고서에 "소문" 형태가 아니라 원문으로 들어가고, 신의 시점에서는 항상 보인다.
- **대화합(Concord):** 세 세력이 모두 서로 동맹이 되어 10턴 유지하면 평화 엔딩. 드물지만 가능해야 한다.

### 4.10 첩보와 정보 (안개)

- 각 세력은 자기 섬/함대를 완전히 본다. 자기 자산에서 1홉 이내는 "관측"(위치, 대략적 병력 ±10%). 그 외는 **소문**으로만 받는다.
- 소문 항목: `{what, where, claimedStrength, confidence}`. 병력 오차 ±35%, 15%는 **거짓**(존재하지 않는 함대).
- trust 세력은 자기에게 오는 소문 오차가 작고(±15%, 거짓 5%), trust 세력의 영역에 대한 타 세력의 소문은 오차가 더 크다("안개 장막").
- 첩보 `op`: `SCOUT`(다음 턴 대상의 실제 상태 공개), `SPREAD_RUMOR`(민심/충성 하락 또는 가짜 함대 정보 주입), `SOW_DISCORD`(장수 충성도 감소), `BRIBE`(인물/주둔군 매수), `ASSASSINATE`(낮은 확률, 파급 큼)
- 성공 확률: `base + 0.25*(actorInfluence 대비 targetInfluence) + wit 보정`, 거기에 상성 배율. 각 세력은 자기 **시그니처 op**(might: 약탈 연계 공격, wealth: BRIBE, trust: SOW_DISCORD/SPREAD_RUMOR)에서 +20%.
- 발각되면 대상은 실행 세력을 알게 되고(trust/credit 하락), 암살은 발각 시 외교적 파장이 크다.

### 4.11 이벤트 덱

턴당 확률 0.5로 1장. 시드 기반.

`STORM`(항로 2턴 봉쇄 + 함대 피해), `PLAGUE`(섬 unrest↑), `FAMINE`(세력 supplies 수입 -50%, 3턴), `TALENT_APPEARS`(재야 인재 생성), `RELIC_FOUND`(유물: 작은 보너스), `WINDFALL`(gold 보너스), `SCHISM`(섬 신앙 분열, unrest↑), `OMEN`(기계적 효과 없음, 사기와 소문 재료), `TRADE_BOOM`

기계적 효과는 엔진이, 서사 문구는 월드팩의 이벤트 텍스트 풀과 사관이 맡는다.

### 4.12 종료 조건

1. **패권(Hegemony):** 한 세력이 섬의 70%(13개 이상)를 3턴 연속 보유하거나, 두 적 수도를 모두 점령.
2. **균형(Equilibrium):** `maxTurns`(120)에 도달했고 세 세력이 모두 생존.
3. **몰락(Collapse):** 한 세력이 수도를 잃고 함대가 전멸하면 소멸. 이후 남은 두 세력의 **종반전**을 최대 20턴 진행하고 섬 수로 판정.
4. **대화합(Concord):** 4.9의 평화 엔딩.

종료 시 엔딩 종류와 최종 점수를 로그에 기록하고, 사관이 "시대 평가"를 작성한다(8장).

## 5. 에이전트

### 5.1 역할과 모델

| 역할 | 인원 | 기본 모델(환경변수로 변경) | 비고 |
|---|---|---|---|
| 군주 | 3 | `LORD_MODEL=claude-sonnet-5-5` | 턴당 1회 |
| 모사 | 세력당 2 | `ADVISOR_MODEL=claude-haiku-5-5` | 병렬 호출 |
| 사관 | 1 | `CHRONICLER_MODEL=claude-sonnet-5-5` | 턴당 1회 + 10턴마다 "장" 요약 + 시즌 종료 평가 |
| 장수 | 세력당 3 | 휴리스틱 | 배신 순간, 항복/결사항전 같은 **결정적 순간**에만 소형 LLM 호출(선택) |

모델 이름이 사용 불가이면 설정에서 쉽게 바꿀 수 있어야 한다. 모델 가격표는 설정 파일에 두고 코드에 하드코딩하지 않는다.

### 5.2 호출 구조

- 시스템 프롬프트(**캐시 대상**): 월드 규칙 요약, 역할, 출력 계약, 문체. 월드팩 `narratorStyle`과 인물 성격이 포함된다.
- 사용자 메시지(동적): 해당 세력의 **안개 적용 시점 보고서**, 최근 기억 5개, 모사 조언(군주만), 수신한 외교 서신, 사용 가능한 행동 메뉴와 AP.
- 출력은 도구 호출(구조화 출력)로 받고 zod로 검증한다. 실패 시 오류 메시지를 붙여 1회 재시도하고, 그래도 실패하면 휴리스틱 에이전트로 대체하며 로그에 `fallback: true`를 남긴다.
- 에이전트는 **자신의 시점 외 정보를 절대 받지 않는다.** 다른 세력의 숨겨진 값, 다른 인물의 충성도/목표는 프롬프트에 넣지 않는다.
- 다른 에이전트가 쓴 서신 텍스트는 세계 안의 문장으로만 취급한다. 서신 내용이 행동을 직접 일으킬 수 없고, 행동은 항상 스키마 필드에서만 나온다.

### 5.3 출력 스키마(요약)

- 군주: `{ thought: string(<=40 단어, 뷰어에 공개), actions: Action[<=AP], letters: Letter[<=3] }`
- 모사: `{ recommendation: Action[<=2], rationale: string, hiddenAgenda?: string }` — `hiddenAgenda`는 군주에게 전달되지 않고 신의 시점에서만 보인다. 모사는 자기 `secretGoal`에 따라 조언을 왜곡할 수 있다.
- 사관: `{ headline: string(<=30자), line: string(<=2문장), highlight: 0~10, tags: string[] }`

### 5.4 기억

- 인물별 `memory: string[]`(최대 5). **엔진이 사건에서 결정론적으로 생성**한다(예: "T23 황금 상단이 불가침을 어겼다", "T31 도르크가 내 명령을 거부했다"). LLM으로 요약하지 않는다(비용과 환각 방지). 5개를 넘으면 중요도 낮은 것부터 제거.

### 5.5 휴리스틱 에이전트

`--mock`과 몬테카를로에 사용한다. 최소 3가지 성향: `aggressive`, `schemer`(첩보와 외교 위주), `turtle`(방어와 경제). 규칙 기반이지만 상성, 바람, 충성도를 고려해 "그럴듯하게" 행동해야 한다. 랜덤 에이전트도 하나 둔다(스트레스 테스트용).

## 6. 로그 포맷 (`runs/<seasonId>/log.json`)

```ts
type SeasonLog = {
  meta: { seasonId: string; number: number; packId: string; seed: number; createdAt: string;
          config: Config; mode: 'mock'|'llm'|'mixed'; legacyIn?: Legacy };
  map: { islands: Island[]; routes: Route[] };       // 정적 정보
  characters: Character[];                            // 초기 상태 (신의 시점 필드 포함)
  turns: TurnRecord[];
  ending: { kind: 'hegemony'|'equilibrium'|'collapse'|'concord'; winner?: string; scores: Record<string, number>; turn: number };
  legacyOut?: Legacy;                                 // 8장
  usage?: { tokensIn: number; tokensOut: number; usd: number; fallbacks: number };
};

type TurnRecord = {
  turn: number; year: number; seasonName: string;
  wind: number;                                       // 0~5
  state: CompactState;                                // 섬 소유/병력, 함대 위치, 자원, trust, credit
  events: GameEvent[];                                // 엔진 이벤트(전투, 배신, 조약 등)
  decisions: { agentId: string; role: string; publicThought: string; hiddenThought?: string;
               actions: Action[]; fallback?: boolean }[];
  letters: { from: string; to: string; secret: boolean; text: string; intercepted?: boolean }[];
  chronicle: { headline: string; line: string; highlight: number; tags: string[] };
  usage?: { tokensIn: number; tokensOut: number; usd: number };
};
```

- `CompactState`는 매 턴 전체 스냅샷으로 저장해도 작다(수십 KB 이하). 되감기를 위해 스냅샷 방식을 택한다.
- 로그만으로 뷰어 전체 기능이 동작해야 한다.

## 7. 뷰어 요구사항 (apps/viewer)

- **스타일:** 해도(海圖) 감성. 짙은 남색 바다, 양피지 질감의 섬, 가는 항로 점선. 세력 색: 철갑 `#5B6C7D`, 황금 `#D4A64A`, 안개 `#8E7CC3`(월드팩이 팔레트를 정의). 시각 디자인의 완성도가 이 프로젝트의 핵심 매력이므로 신경 쓴다.
- **지도(SVG):** 섬은 절차적으로 생성한 불규칙 외곽선, 소유 세력 색, 병력/방어/건물 아이콘. 함대 아이콘은 항로를 따라 이동 애니메이션. 바람 방향 나침반과 항로별 순풍/역풍 표시.
- **시점 토글:** `신의 시점`(전부 보임) / `세력 시점`(해당 세력의 안개와 소문만 보임). 소문은 반투명 "유령 함대"로 표시하고 신의 시점과 비교해 오해가 보이게 한다.
- **재생 컨트롤:** 재생/일시정지, 속도(1x/2x/4x), 턴 스크러버, 이전/다음 턴.
- **우측 패널:**
  - 사관 연표(턴별 한 줄, 하이라이트 점수 높은 항목 강조)
  - 인물 카드(능력치, 사고 `publicThought`; 신의 시점에서는 충성도, secretGoal, hiddenThought, 모사의 hiddenAgenda)
  - 세력 자원 막대, 섬/함대 수
  - 외교 탭: 3세력 관계도(삼각형, trust에 따라 선 색/굵기, 동맹/불가침 표식) + 서신 목록(비밀 서신은 신의 시점 전용, 가로채기 표시)
- **명장면:** `highlight >= 7` 턴을 타임라인에 마커로 표시하고, 클릭하면 해당 턴으로 이동. "명장면 카드"(헤드라인 + 한 줄 + 지도 스냅샷)를 PNG로 저장하는 기능(선택).
- **시즌 아카이브(8장):** 시즌 목록, 시즌별 카드, 유산 도감, 계보도.
- 정적 빌드 가능: `npm run build:site` 로 `runs/`와 함께 정적 호스팅할 수 있어야 한다.

## 8. 시즌 시스템 (이야기 종료 → 새 세계관)

### 8.1 개념

- **시즌** = 하나의 이야기(한 번의 시뮬레이션). 종료되면 사관이 "시대 평가"를 쓰고 **유산(Legacy)**을 만든다.
- 다음 시즌은 **새 월드팩**으로 시작하며, 이전 시즌의 유산이 전설, 유물, 속담, 지명 유래, 갈등의 씨앗으로 이어진다.

### 8.2 유산 (`legacy.json`)

```ts
type Legacy = {
  eraName: string;                       // 시대 이름
  summary: string;                       // 5~8문장 시대 평가
  ending: { kind: string; winner?: string };
  legends: { name: string; deed: string; epithet: string }[];      // 3
  relics: { name: string; lore: string; hook?: ModifierId }[];     // 2, hook은 화이트리스트 중 하나
  proverbs: string[];                    // 5
  placeOrigins: { place: string; origin: string }[];               // 5
  scars: string[];                       // 3: 시대의 상처 (예: 배신의 밤, 대역병)
  lingeringTensions: string[];           // 2: 다음 이야기의 씨앗
};
```

- `ModifierId` 화이트리스트(밸런스를 지키기 위해 고정 목록만 허용): `ap_bonus_once_per_10`, `wind_cooldown_minus_3`, `initial_trust_plus_10(pair)`, `starting_relic_gold_plus_20`, `rumor_noise_minus_10`, `recruit_cost_minus_10`
- 유산의 서사 요소는 자유 텍스트이지만, 기계적 효과는 위 목록만 가능하다.

### 8.3 월드팩 스키마 (요약)

```ts
type WorldPack = {
  id: string; name: string; tone: 'epic'|'dark'|'humor'|'mythic';
  calendar: { seasonNames: [string,string,string,string] };
  environment: { name: string; directionLabels: string[6]; favorableText: string; adverseText: string };
  factions: [Faction, Faction, Faction];   // archetype: might|wealth|trust 각 1개
  terrain: { islandKindLabels: Record<string,string>; namePool: string[]; routeLabel: string };
  characters: { namePools: Record<FactionId,string[]>; titles: Record<Role,string[]> };
  eventTexts: Record<EventType,string[]>;
  glossary: Record<string,string>;
  narratorStyle: string;                    // 사관 프롬프트에 들어가는 문체 지침
  palette: { sea: string; land: string; factions: Record<FactionId,string> };
  balanceKnobs?: Partial<Config>;            // 허용 범위 내 수치 조정
  continuity?: { mode: 'descendants'|'legend'|'parallel'; legacyRef?: string };
};
```

### 8.4 다음 세계 생성기 (`npm run season:next`)

1. 종료된 시즌의 `legacy.json`과 지금까지 사용한 팩 목록을 읽는다.
2. LLM이 **후보 세계 3개**를 제안한다(세계 컨셉 한 줄, 3세력 원형 매핑, 환경력, 톤, 연속성 모드).
3. 사용자가 고른다(`--auto`면 첫 후보).
4. 선택한 후보로 `pack.json`을 생성한다(큰 모델).
5. **검증:** 스키마, 이름 중복, 금지 요소(2장), 원형 3종 정확히 1개씩, `modifier` 화이트리스트.
6. **밸런스 검증:** 휴리스틱 에이전트로 300시드 몬테카를로를 돌려 세력별 승률이 `0.25 ~ 0.42`인지 확인. 벗어나면 `balanceKnobs`를 허용 범위에서 자동 조정하고 최대 3회 재시도. 그래도 실패하면 오류와 함께 중단하고 사용자에게 보고한다.
7. 통과하면 `season number + 1`로 새 시즌을 시작한다.

**연속성 모드**
- `descendants`: 같은 세계의 먼 훗날. 유산이 지명, 유물, 속담으로 남아 있다.
- `legend`: 전혀 다른 세계. 이전 시즌은 이 세계의 전설/신화로만 존재한다.
- `parallel`: 평행우주. 같은 인물이 다른 운명으로 등장한다.

**세계관 아이디어 풀(생성기 힌트):** 소행성 콜로니(산소/광물/정보, 환경력=태양풍), 사막 대상로(모래폭풍), 얼어붙은 바다(유빙), 하늘 섬(기류), 지하 도시(환기), 가상의 대학 캠퍼스(`humor` 톤, 시험 기간이 천재지변), 동물 왕국, 가상 기업 연합. 모든 이름은 창작이어야 하고 실존 상표/인물은 금지.

### 8.5 아카이브와 내보내기

- 뷰어에 **시즌 아카이브**: 시즌 카드(세계관, 엔딩, 승자, 명장면 3개, 리플레이 링크), 유산 도감(전설/유물/속담), 계보도(시즌 간 유산 연결선).
- `npm run export:obsidian -- --season N`: 시즌 연대기를 옵시디언용 마크다운으로 내보낸다(프론트매터 `season, pack, ending, tags`, 장(章)별 파일, 인물/유물 문서 링크 `[[...]]`).

## 9. 테스트와 밸런스

- 단위 테스트(vitest): 전투 방향성(상성, 바람, 요새), 안개(소문 오차/거짓 비율), 경제(군량 부족), 조약 파기, 배신 판정, 기도 → 화공 역풍 폭발, 종료 조건, RNG 결정론, 로그 스키마.
- **리플레이 결정론:** 같은 `seed + decisions`로 재현한 결과가 로그와 일치해야 한다.
- **몬테카를로 (`npm run balance`):** 휴리스틱 에이전트 조합으로 N시드 실행하고 리포트 출력.
  - 크래시 0, 무한 루프 0
  - 세력별 승률(패권+판정 승리): 각 `0.28 ~ 0.40`
  - 게임 길이 중앙값 `60 ~ 110`턴
- **드라마 지표(게임당 평균/비율):** 배신 ≥ 1, 동맹 구도 변화 ≥ 2, 2:1 연합 형성 비율 ≥ 15%, 화공 성공/역풍 폭발 발생 비율, 역전(마지막 20턴 선두 교체) 비율 ≥ 20%. 지표가 부족하면 이벤트 확률, 충성도 변화량, 상성 배율 등을 조정한다.
- 결과 리포트는 `runs/balance-<timestamp>.json`과 콘솔 표로 출력한다.

## 10. 비용과 안전

- 기본은 `--mock`. `--llm`은 명시적으로만 켠다.
- **BudgetGuard:** 시즌당 `budget.usdPerSeason`(기본 8). 80%에서 경고, 100%에서 남은 턴을 휴리스틱 에이전트로 전환하고 로그에 `mode: 'mixed'`와 전환 턴을 기록한다. 호출마다 usage를 누적한다.
- 프롬프트 캐싱: 시스템 프롬프트에 캐시 제어를 적용한다.
- 병렬화: 모사 6명은 병렬, 군주 3명은 모사 완료 후 병렬.
- 429/5xx는 지수 백오프로 재시도(최대 3회).
- 비밀: `ANTHROPIC_API_KEY`는 환경변수 또는 `.env`(gitignore). 로그/콘솔에 키를 출력하지 않는다.
- 첫 LLM 실행은 반드시 `--max-turns 30 --budget 2` 로 시작해 턴당 비용과 JSON 유효율을 확인한다.
- 모델 출력은 신뢰하지 않는다. 항상 스키마 검증 후 엔진이 유효성을 한 번 더 확인한다.

## 11. 기본 설정값 (`config.default.ts`)

```ts
export const DEFAULT_CONFIG = {
  maxTurns: 120, ap: 3, turnsPerYear: 4,
  islands: 18, startIslandsPerFaction: 4,
  wind: { persistence: 0.6, changeEvery: 3, favorableMult: 1.15, adverseMult: 0.85, fireMult: 2.0, backfireMult: 1.5 },
  matrix: { prey: 1.3, neutral: 1.0, predator: 0.77 },
  fog: { observeHops: 1, strengthNoise: 0.35, falseRate: 0.15, trustNoise: 0.15, trustFalseRate: 0.05 },
  letters: { perTurn: 3, interceptTrust: 0.2, interceptOther: 0.05 },
  loyalty: { defectThreshold: 35, governorFlipThreshold: 20 },
  events: { drawChance: 0.5 },
  victory: { hegemonyIslands: 13, hegemonyHoldTurns: 3, concordHoldTurns: 10, endgameTurns: 20 },
  budget: { usdPerSeason: 8, warnAt: 0.8 },
  models: { lord: 'claude-sonnet-5-5', advisor: 'claude-haiku-5-5', chronicler: 'claude-sonnet-5-5' },
};
```

## 12. 마일스톤과 수용 기준

- **M0 스캐폴드:** 모노레포, TS strict, vitest, 스크립트, `CLAUDE.md`.
- **M1 엔진 + 휴리스틱 + 밸런스:** 4장의 규칙 전부, `--mock` 시뮬, 로그 출력, 몬테카를로. 수용: `npm test` 통과, 1000시드 크래시 0, 9장의 승률/길이 기준 충족(또는 미충족 항목과 원인 보고), 결정론 리플레이 테스트 통과.
- **M2 뷰어:** 7장의 지도, 재생, 시점 토글, 연표, 인물 카드, 외교 탭. 수용: mock 로그를 로드해 120턴 재생 가능, 신의 시점/세력 시점 차이가 확인됨.
- **M3 LLM 에이전트:** 5장의 군주/모사/사관, BudgetGuard, 폴백. 수용: 30턴 실행이 예산 내 완료, JSON 유효율과 턴당 비용 보고.
- **M4 시즌 시스템:** 8장 전체. 수용: 시즌 1 종료 → 유산 생성 → 후보 3개 → 팩 생성/검증/밸런스 → 시즌 2 시작(mock으로 end-to-end 확인).
- **M5 마감:** 하이라이트 카드 PNG, 정적 사이트 빌드, 옵시디언 내보내기, README.

## 13. 비목표 (지금은 하지 않음)

멀티플레이, 실시간 서버, 로그인/DB, 이미지 생성 API, 모바일 최적화, 사운드. (나중 후보: 관전자 이벤트 투표, 플레이어가 한 세력 담당, BGM, 월드팩 공유)
