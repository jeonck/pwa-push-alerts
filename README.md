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
