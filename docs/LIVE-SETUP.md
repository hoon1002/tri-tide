# 매일 연재 공개하기: 계정 연결 체크리스트

코드는 다 되어 있다. 아래는 **본인 계정이 필요해서 Claude가 대신 못 하는 일**만 모은 것이다.
위에서부터 하나씩. ①~③만 하면 사이트가 열리고(무료), ④는 진짜 투표, ⑤는 LLM 이야기, ⑥~⑧은 SNS 자동 게시다.

> 키·토큰은 채팅에 붙여 넣지 말고 GitHub의 **Secrets** 칸에만 넣는다.
> 경로: 저장소 → Settings → Secrets and variables → Actions. **Secrets** 탭(비밀)과 **Variables** 탭(공개 설정)이 따로 있다.

---

## ① GitHub 저장소 만들기 (5분)

1. GitHub에 로그인 → 오른쪽 위 **+** → **New repository**
2. 이름 `tri-tide`. 공개 여부:
   - **Public**: 무료로 바로 GitHub Pages 가능. 대신 코드가 공개된다.
   - **Private**: 무료 계정은 Pages가 안 된다. 학생이면 [GitHub Student Developer Pack](https://education.github.com/pack)(무료, 학교 메일 인증)으로 Pro가 되어 비공개 저장소도 Pages가 된다.
3. README 체크는 하지 않고 **Create repository**
4. [Claude GitHub 앱](https://github.com/apps/claude/installations/select_target)을 이 저장소에 설치
5. Claude에게 "저장소 만들었어"라고 알려 주기 → Claude가 코드를 올린다

## ② 저장소 설정 두 가지 (2분)

1. Settings → **Pages** → Build and deployment → Source: **GitHub Actions**
2. Settings → **Actions** → General → Workflow permissions: **Read and write permissions** → Save

## ③ 첫 화 열기 (1분)

1. 저장소 → **Actions** 탭 → 왼쪽 **live-episode** → **Run workflow**
2. command: **start**, pack: `archipelago-01` (다른 세계도 가능), seed: 아무 숫자 → Run
3. 몇 분 뒤 Settings → Pages 에 사이트 주소가 뜬다 (`https://hoon1002.github.io/tri-tide/`)

이제 **매일 저녁 8시 전후**에 자동으로 다음 화가 열린다. 이 단계까지는 이야기를 휴리스틱(무료)이 쓰고, 투표는 "로컬 연습 모드"다.

---

## ④ 진짜 투표: Supabase (10분, 무료)

1. [supabase.com](https://supabase.com) → GitHub로 가입 → **New project**
   - 이름 `tri-tide`, 비밀번호는 아무거나 길게(따로 저장), Region **Northeast Asia (Seoul)** → Create
2. 왼쪽 **SQL Editor** → 저장소의 `supabase/schema.sql` 내용을 통째로 붙여 넣기 → **Run**
3. 왼쪽 **Project Settings → API** 에서 세 값을 복사해 GitHub에 넣는다

| Supabase 화면의 값 | GitHub 어디에 | 이름 |
|---|---|---|
| Project URL | Variables | `SUPABASE_URL` |
| anon public 키 | Variables | `SUPABASE_ANON_KEY` |
| service_role 키 (절대 공개 금지) | **Secrets** | `SUPABASE_SERVICE_ROLE_KEY` |

4. Actions → live-episode → Run workflow → command **deploy** (투표 설정만 반영)

무료 플랜은 일주일 동안 아무 요청이 없으면 프로젝트가 잠든다. 매일 연재가 돌면 깨어 있다.

## ⑤ LLM으로 이야기 쓰기 (선택, 비용 발생)

| 어디에 | 이름 | 값 |
|---|---|---|
| Secrets | `TRITIDE_API_KEY` | Anthropic API 키 |
| Variables | `LIVE_LLM` | `1` |
| Variables | `LIVE_EPISODE_BUDGET` | `0.3` (한 화 상한, 달러) |
| Variables | `LIVE_SEASON_BUDGET` | `8` (시즌 누적 상한, 달러) |

예상 비용: 지금까지 실측 한 계절 약 $0.06 → 하루 2계절이면 **하루 약 $0.12, 한 시즌(최대 120계절) 약 $7**. 상한을 넘으면 그날은 멈추고 알려 준다.

---

## ⑥ 인스타그램 자동 게시 (20~30분)

공식 Instagram API만 쓴다(비밀번호 로그인 자동화 없음).

1. 인스타 앱 → 설정 → 계정 유형 → **프로페셔널 계정(크리에이터)** 으로 전환 (무료)
2. [developers.facebook.com](https://developers.facebook.com) → 내 앱 → **앱 만들기** → 사용 사례에서 **Instagram API (Instagram 로그인)** 선택
3. 앱의 Instagram → **API setup with Instagram login** → 계정 추가 → 본인 인스타 로그인 → **토큰 생성**
   - 권한: `instagram_business_basic`, `instagram_business_content_publish`
   - 본인 계정에만 올리는 용도면 앱 심사 없이 개발 모드로 쓸 수 있다
4. 화면의 **Instagram user ID** 와 **액세스 토큰**을 GitHub에

| 어디에 | 이름 |
|---|---|
| Secrets | `IG_USER_ID` |
| Secrets | `IG_ACCESS_TOKEN` |
| Variables | `SOCIAL_INSTAGRAM` = `feed,story` (릴스도 올리려면 `feed,story,reel`) |

토큰은 **60일**마다 만료된다. 50일쯤 같은 화면에서 다시 생성해 바꿔 넣는다.

## ⑦ 스레드 자동 게시 (10분, 선택)

1. 같은 Meta 앱에 사용 사례 **Threads API** 추가 → 권한 `threads_basic`, `threads_content_publish`
2. 본인 스레드 계정을 테스터로 추가하고 토큰 생성
3. Secrets: `THREADS_USER_ID`, `THREADS_ACCESS_TOKEN` (이것도 60일 만료)

## ⑧ 유튜브 쇼츠 (선택, 나중에 권장)

주의: 구글은 **심사(audit)를 받지 않은 API 프로젝트가 올린 영상을 '비공개'로 고정**한다. 심사는 무료지만 몇 주 걸린다.
그 전까지는 사이트의 "세로 영상"을 받아 직접 올리는 편이 낫다.

하려면: Google Cloud 프로젝트 → YouTube Data API v3 사용 → OAuth 동의 화면(외부) → OAuth 클라이언트 → 리프레시 토큰 발급 →
Secrets `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`.

## ⑨ 자동 게시 켜기

Variables에 `SOCIAL_PUBLISH` = `1`. 이제 매일 새 화가 배포된 뒤 설정된 곳에 자동으로 올라간다.
끄려면 이 값을 지우면 된다(게시물 파일은 계속 `runs/live/<id>/social/` 에 만들어진다).

## ⑩ 내 도메인 (선택, 연 1~2만 원)

`tritide.kr` 같은 주소를 사면 공유할 때 기억하기 쉽다. 도메인 업체에서 사고 → Settings → Pages → Custom domain 입력 →
Variables `SITE_URL` = `https://내도메인/`.

---

### 문제가 생기면

- Actions 탭에서 빨간 ✗ 를 누르면 어느 단계가 실패했는지 보인다. 그 화면 주소를 Claude에게 주면 된다.
- 매일 실행은 GitHub 사정으로 몇 분~수십 분 늦을 수 있다.
- 60일 동안 저장소에 아무 변화가 없으면 GitHub가 예약 실행을 멈춘다. 매일 연재가 커밋을 남기므로 보통은 문제없다.
