# AI 비서실 대시보드 (ai-office-web)

GitHub Pages 로 배포하는 정적 웹입니다. 빌드 도구 없이 `index.html` 하나로 동작합니다.

- **비서실 지시**: 대상을 고르고 한 번 묻습니다. 25초마다 새 답변을 확인하고, 화면에 띄우는 즉시 `ack` 처리합니다.
- **에이전트 채팅방**: 28초마다 `/api/agent-chat/feed` 를 동기화합니다. `정리 / 되돌리기` 는 화면에서만 동작합니다.
- 세션 토큰은 `sessionStorage` 에만 두고, API 가 401 을 주면 곧바로 로그인 화면으로 돌아갑니다.

## 채워야 할 값 (2개, 공개 값만)

`config.js`:

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "…apps.googleusercontent.com",  // Google OAuth 웹 클라이언트 ID
  RELAY_URL: "https://ai-office-relay.onrender.com", // Render 서비스 주소
};
```

**비밀값(RELAY_SHARED_KEY, SESSION_SECRET)은 절대 이 파일에 넣지 않습니다.**
이 페이지는 정적 공개 페이지이고, 비밀값은 Render 환경변수에만 둡니다.

두 값이 비어 있으면 화면에 안내 문구가 뜨고 로그인 버튼이 나오지 않습니다.

## Google Cloud 설정 (한 번만)

1. Google Cloud Console → **API 및 서비스 → 사용자 인증 정보 → OAuth 클라이언트 ID 만들기 (웹 애플리케이션)**.
2. **승인된 JavaScript 원본**에 배포 주소를 넣습니다.
   - `https://<사용자>.github.io`
   - 로컬 테스트: `http://localhost:8000`
3. **승인된 리디렉션 URI** 는 필요 없습니다(팝업 방식 ID 토큰).
4. 발급된 클라이언트 ID 를 `config.js` 와 Render 의 `GOOGLE_CLIENT_ID` 에 같은 값으로 넣습니다.
5. Render 의 `ALLOWED_ORIGINS` 에도 배포 주소를 넣습니다.

## 로컬 확인

```bash
cd ai-office-web
python3 -m http.server 8000
# http://localhost:8000
```

## GitHub Pages

저장소 **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `(root)`**.

- `.nojekyll` 이 있어 Jekyll 처리를 건너뜁니다.
- 배포 주소: `https://<사용자>.github.io/ai-office-web/`

## 화면 규칙

| 요소 | 규칙 |
| --- | --- |
| 나 | 오른쪽, 노란 말풍선 `#FEE500` |
| 피클 AI | 왼쪽, 민트 말풍선 |
| 메타 뮤즈 | 왼쪽, 연보라 말풍선 |
| 1턴 | `[자동 회의 n/m] 주제:` 머리말을 떼고 주제·지시 원문만 표시 |
| 2턴 이후 중계문 | 노란 말풍선 대신 가운데 한 줄 배지 `🤝 회의 2/4 · 피클 AI에게 전달 중` |
| 입력창 위 | `💬 1회 질문` / `🤝 자동 회의` 토글, 회의 켜면 `4턴`·`6턴`·`8턴` 알약(기본 4턴) |
| 저장 | 회의 방식·턴 수·세션 토큰 모두 `sessionStorage` |
| 상태줄 | 대기 중이면 `다음 답변을 기다려요 · 회의 n/N` |
| 반응형 | 430px 이하 전용 규칙으로 390px 까지 한 화면 유지 |

## 파일

```
index.html   화면 구조 (로그인 게이트 + 두 탭)
styles.css   디자인·반응형
config.js    공개 값 2개
app.js       인증·폴링·렌더링
preview/     데모 미리보기 (config 없이 화면만 확인 · 실제 저장 없음)
.nojekyll    GitHub Pages Jekyll 비활성화
```

## 화면 먼저 보기 (값을 넣기 전)

`preview/` 는 실제 `styles.css`·`app.js` 를 그대로 쓰고 fetch 만 가짜 응답으로 바꾸는 데모입니다.
로그인·서버 호출·저장이 없어서, config 값 4개를 넣기 전에 화면 모양을 확인할 때 씁니다.

- 390px 휴대폰 프레임: `https://<사용자>.github.io/ai-office-web/preview/`
- 데모 화면만: `https://<사용자>.github.io/ai-office-web/preview/app-demo.html`
