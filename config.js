/* ────────────────────────────────────────────────
   config.js — 공개 값만 둔다. 비밀값(공용 키·세션 키)은 절대 넣지 않는다.
   ① Google OAuth 웹 클라이언트 ID (공개)
   ② 릴레이 서버 주소 (예: https://ai-office-relay.onrender.com)
   이 두 값을 채우면 대시보드가 동작한다.
   ──────────────────────────────────────────────── */
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "", // 예: "1234567890-abc.apps.googleusercontent.com"
  RELAY_URL: "",        // 예: "https://ai-office-relay.onrender.com"
};
