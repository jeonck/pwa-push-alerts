# pwa-push-alerts — PWA 푸시 알림 단위 모듈 + 실시간 대시보드 데모

다른 서비스에 가져다 쓰는 **알림 모듈(`alertkit`)** 과, 그걸 쓰는 **샘플 앱(사장님 대시보드)** 입니다.
서버는 GitHub에서 상시 구동이 불가능하므로 **GitHub Actions 워크플로를 "트리거 방식 서버"** 로 씁니다.

```
[대시보드(PWA)] ─ ▶ 버튼(GitHub API) ─▶ [Actions: trigger.yml]
      ▲                                     │ 1) 알림 엔진 평가(3종 + 가드레일)
      │ Web Push(암호화, VAPID)             │ 2) 푸시 발송(web-push)
      └──── Service Worker ◀────────────────┘ 3) state/snapshot.json 커밋 → Pages 갱신
   push 수신 → 화면 즉시 갱신(payload에 스냅샷 동봉) + 30초 폴링 보완
```

## 모듈 구성 (가져다 쓸 부분)
| 경로 | 역할 |
|---|---|
| `docs/alertkit/push-client.js` | 브라우저: SW 등록, 권한·구독, 수신 메시지 구독 (의존성 없음) |
| `docs/alertkit/push-sw.js` | Service Worker: push/click/구독변경 핸들러, 열린 창에 postMessage |
| `docs/alertkit/policy.mjs` | 가드레일: 하루 1회 · 야간(22–07시) 금지 · 오탐 3회 자동 중지 (순수 함수) |
| `server/alertkit/dispatch.mjs` | Node: VAPID 설정, 구독 수집, 암호화 발송, 410 만료 감지, 4KB 한도 보호 |

데모 전용: `docs/app/`(규칙·시나리오·엔진), `docs/app.js`(대시보드), `server/run.mjs`(Actions 진입점).
실서비스에서는 `docs/app/scenario.mjs`(가짜 오늘 데이터)를 POS/DB 조회로 바꾸면 됩니다.

## 알림 3종
1. **매출 급감** — 누적 매출이 최근 4주 같은 요일 평균보다 30%↑ 낮고 14시 이후
2. **품절 위험** — 상위 메뉴 판매 속도가 7일 평균보다 빨라 마감 전 소진 예상
3. **마감 요약** — 영업 종료 후 30분 이내 (총매출·주문·최고 메뉴·환불·할인·팁 분리, 내일 제안 2개)

모든 알림은 근거 숫자(evidence)를 포함하며, 근거가 없으면 발송하지 않습니다.

## 배포 (최초 1회)
1. 저장소에 push 후 **Settings → Pages → Deploy from a branch → `main` / `/docs`**
2. 로컬에서 `npm ci && npm run keys` → 출력된 `VAPID_PRIVATE_KEY`를 **Settings → Secrets → Actions** 에 등록 (공개키는 서버가 계산해 `docs/data/server.json`으로 공개)
3. **Actions → alert-trigger → Run workflow → action=`init`** (공개키 게시)
4. Pages 주소를 휴대폰/PC에서 열고 **알림 켜기** (iOS는 먼저 홈 화면에 추가)
5. 대시보드 하단 **GitHub 연결 설정**에 저장소와 fine-grained 토큰(이 저장소만, Actions: Read and write) 입력 → **▶ 알림 평가 실행**

토큰이 없으면 Actions 탭에서 직접 실행하고, 대시보드의 "구독 정보"를 `subscription` 입력에 붙여넣으면 됩니다.
여러 기기에 상시 발송하려면 구독 JSON 배열을 Secret `PUSH_SUBSCRIPTIONS`에 넣으세요.

## 진행 현황 (2026-12-06)
| 항목 | 상태 |
|---|---|
| 알림 엔진 3종 + 가드레일(하루 1회 · 야간 금지 · 오탐 3회 중지) | 완료, 단위 테스트 16개 통과 |
| 푸시 발송 모듈 | 완료, 모의 푸시 서비스로 암호화 payload 복호화까지 검증 |
| PWA 대시보드(SW 푸시 수신 → 즉시 갱신) | 완료, 헤드리스 Chrome에서 검증 |
| GitHub 저장소 · Pages(`main` `/docs`) | 완료 — https://jeonck.github.io/pwa-push-alerts/ |
| Secret `VAPID_PRIVATE_KEY` 등록 | 완료 (키 값은 출력·커밋하지 않음) |
| `init` 워크플로 실행 | 성공 — `docs/data/server.json`에 공개키 게시됨 |
| 실제 기기로 푸시 수신 확인 | **미확인** — 아래 "동작 확인" 절차로 점검 |

### 배포 중 확인한 점
- 코드 푸시는 저장소 접근 권한만으로 되지만, **Secret 등록과 Pages 활성화는 GitHub API 권한**이 필요하다. 클라우드 세션은 해당 API 경로가 정책상 막혀 있어, 로컬 `gh`(키체인 토큰)에서 아래 명령으로 처리했다.
  ```bash
  R=jeonck/pwa-push-alerts
  node -e "import('web-push').then(w=>process.stdout.write(w.default.generateVAPIDKeys().privateKey))" | gh secret set VAPID_PRIVATE_KEY -R $R
  gh api -X POST repos/$R/pages -f 'source[branch]=main' -f 'source[path]=/docs'
  gh workflow run alert-trigger -R $R -f action=init
  ```
- `gh`가 `GH_TOKEN`/`GITHUB_TOKEN` 환경변수를 키체인보다 먼저 쓰므로 만료된 값이 남아 있으면 invalid가 난다. 이때는 `env -u GH_TOKEN gh …`로 실행한다.
- Actions 경고: `actions/checkout@v4`, `actions/setup-node@v4`가 Node 20용이라 Node 24 강제 실행 경고가 뜬다(동작엔 문제 없음, v5로 올리면 해소).

### 동작 확인
1. Pages 주소를 열고 **알림 켜기**(iOS는 홈 화면에 추가 후). "서버 공개키가 아직 없어요" 문구가 사라져야 한다.
2. 시나리오 `비 오는 날 · 매출 급감`을 고르고 ▶ 실행(토큰 연결 시) 또는 Actions → alert-trigger → Run workflow(`action=evaluate`, `scenario=rainy_slow`, `subscription`=대시보드의 구독 정보).
3. 30–60초 안에 푸시가 도착하고 대시보드가 갱신되면 성공. 같은 시나리오를 다시 실행하면 "오늘 이미 발송"으로 막힌다. **오늘 발송 기록 초기화**로 재시험.
4. 푸시가 안 오면 Actions 로그의 `[run] 구독자 N명`, `[push] … 성공/실패` 줄을 확인한다.

### 토큰 정리
| 용도 | 토큰 | 권한 |
|---|---|---|
| 개발자 CLI(`gh`) | 본인 계정 토큰 | Secret/Pages/Actions 관리 |
| 대시보드 ▶ 버튼 | fine-grained, 이 저장소 1개 | Actions: Read and write 만, 만료일 짧게 |
토큰은 채팅·커밋에 붙여 넣지 않는다. 대시보드 토큰은 브라우저 localStorage에만 저장되며 **삭제** 버튼으로 지운다.

## 로컬 개발
```bash
npm ci
npm test                # 가드레일·규칙·암호화 발송 통합 테스트
npm run serve           # http://localhost:8080  (대시보드 → "브라우저 시뮬레이션" 모드로 푸시 없이 체험)
DRY_RUN=1 SCENARIO=hot_menu node server/run.mjs
```

## 주의
- `subscription` 입력은 공개 저장소 Actions 로그에 보입니다. 구독 정보만으로는 VAPID 비밀키 없이 푸시를 보낼 수 없지만, 민감하다면 비공개 저장소를 쓰세요.
- 상태(state.json)는 저장소 커밋으로 보관하는 데모용 방식입니다. 실서비스에서는 DB/KV로 교체하세요.
- Web Push는 HTTPS(또는 localhost)에서만 동작합니다. GitHub Pages는 HTTPS입니다.
