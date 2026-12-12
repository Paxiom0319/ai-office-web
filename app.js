/* ────────────────────────────────────────────────
   AI 비서실 대시보드
   - 세션 토큰은 sessionStorage 에만 둔다 (localStorage 사용 금지)
   - 401 을 받으면 즉시 로그아웃 화면으로 돌아간다
   - 비서실 지시: 25초 폴링 · 화면에 띄우면 즉시 ack
   - 에이전트 채팅방: 28초마다 /api/agent-chat/feed 동기화
   - '정리 / 되돌리기' 는 화면에서만 동작한다 (서버 호출 없음)
   ──────────────────────────────────────────────── */
(() => {
  "use strict";

  const CONFIG = window.AI_OFFICE_CONFIG || {};
  const RELAY_URL = String(CONFIG.RELAY_URL || "").trim().replace(/\/+$/, "");
  const GOOGLE_CLIENT_ID = String(CONFIG.GOOGLE_CLIENT_ID || "").trim();

  const TOKEN_KEY = "ai-office.token";
  const EMAIL_KEY = "ai-office.email";
  const MODE_KEY = "ai-office.mode";
  const TURNS_KEY = "ai-office.turns";

  const OFFICE_POLL_MS = 25000; // 비서실 지시 25초
  const CHAT_POLL_MS = 28000; // 에이전트 채팅방 28초
  const TURN_CHOICES = [4, 6, 8];

  const state = {
    token: sessionStorage.getItem(TOKEN_KEY) || "",
    email: sessionStorage.getItem(EMAIL_KEY) || "",
    tab: "office",
    mode: sessionStorage.getItem(MODE_KEY) === "meeting" ? "meeting" : "single",
    turns: TURN_CHOICES.includes(Number(sessionStorage.getItem(TURNS_KEY)))
      ? Number(sessionStorage.getItem(TURNS_KEY))
      : 4,
    target: "agent-room",
    items: [],
    hidden: new Set(),
    acked: new Set(),
    officeTimer: null,
    chatTimer: null,
    lastSync: null,
    sending: false,
    googleReady: false,
  };

  const $ = (id) => document.getElementById(id);
  const loginView = $("login-view");
  const appView = $("app-view");
  const loginError = $("login-error");
  const googleSlot = $("google-btn");

  document.addEventListener("DOMContentLoaded", boot);

  // ───────────────────────────────────────────────────────── 부트

  let booted = false;

  async function boot() {
    if (booted) return;
    booted = true;
    wireEvents();
    if (!RELAY_URL || !GOOGLE_CLIENT_ID) {
      showLogin(
        "config.js 의 GOOGLE_CLIENT_ID 와 RELAY_URL 을 먼저 채워 주세요. (비밀값은 넣지 않습니다.)"
      );
      return;
    }
    if (state.token) {
      try {
        await api("/api/me");
        await enterApp();
        return;
      } catch (error) {
        if (error.status !== 401) {
          showLogin("릴레이 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.");
          renderGoogleFallback();
          return;
        }
        // 401 → api()가 signOut()으로 로그인 화면과 안내 문구를 이미 띄웠다.
        initGoogle();
        return;
      }
    }
    showLogin();
    initGoogle();
  }

  function wireEvents() {
    document.querySelectorAll(".tab").forEach((button) => {
      button.addEventListener("click", () => switchTab(button.dataset.tab));
    });

    $("logout-btn").addEventListener("click", () => signOut("로그아웃했습니다."));
    $("office-send").addEventListener("click", sendOffice);
    $("office-target").addEventListener("change", (event) => {
      state.target = event.target.value;
      updateModeUI();
    });

    $("chat-form").addEventListener("submit", sendChat);
    $("chat-input").addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        $("chat-form").requestSubmit();
      }
    });

    document.querySelectorAll(".seg").forEach((button) => {
      button.addEventListener("click", () => setMode(button.dataset.mode));
    });
    document.querySelectorAll(".pill").forEach((button) => {
      button.addEventListener("click", () => setTurns(Number(button.dataset.turns)));
    });

    $("tidy-btn").addEventListener("click", tidyScreen);
    $("undo-btn").addEventListener("click", undoTidy);

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && state.token) refreshActiveTab();
    });
  }

  // ───────────────────────────────────────────────────── 인증

  function waitForGoogle(timeoutMs = 9000) {
    return new Promise((resolve) => {
      const started = Date.now();
      const tick = () => {
        if (window.google && window.google.accounts && window.google.accounts.id) {
          resolve(true);
          return;
        }
        if (Date.now() - started > timeoutMs) {
          resolve(false);
          return;
        }
        setTimeout(tick, 150);
      };
      tick();
    });
  }

  async function initGoogle() {
    const ready = await waitForGoogle();
    if (!ready) {
      renderGoogleFallback();
      return;
    }
    try {
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleGoogleCredential,
        ux_mode: "popup",
        auto_select: false,
        cancel_on_tap_outside: true,
      });
      window.google.accounts.id.renderButton(googleSlot, {
        type: "standard",
        theme: "filled_black",
        size: "large",
        shape: "pill",
        text: "signin_with",
        locale: "ko",
        width: 280,
      });
      state.googleReady = true;
    } catch (error) {
      renderGoogleFallback();
    }
  }

  function renderGoogleFallback() {
    googleSlot.textContent = "";
    const note = document.createElement("p");
    note.className = "hint";
    note.textContent =
      "Google 로그인 버튼을 불러오지 못했습니다. 이 페이지의 주소가 Google 승인된 JavaScript 원본인지, 광고 차단기가 스크립트를 막고 있지 않은지 확인해 주세요.";
    googleSlot.appendChild(note);
  }

  async function handleGoogleCredential(response) {
    if (!response || !response.credential) {
      setLoginError("Google 로그인 정보를 받지 못했습니다.");
      return;
    }
    setLoginError("");
    try {
      const data = await api("/api/auth/google", {
        method: "POST",
        body: { id_token: response.credential },
        skipAuthRedirect: true,
      });
      sessionStorage.setItem(TOKEN_KEY, data.session_token);
      sessionStorage.setItem(EMAIL_KEY, data.email || "");
      state.token = data.session_token;
      state.email = data.email || "";
      await enterApp();
    } catch (error) {
      setLoginError(error.message || "로그인에 실패했습니다.");
    }
  }

  function setLoginError(message) {
    if (!message) {
      loginError.hidden = true;
      loginError.textContent = "";
      return;
    }
    loginError.hidden = false;
    loginError.textContent = message;
  }

  function showLogin(message) {
    stopTimers();
    appView.hidden = true;
    loginView.hidden = false;
    setLoginError(message || "");
    if (state.googleReady && state.token === "") {
      // 이미 초기화된 경우 버튼을 다시 그린다
      try {
        window.google.accounts.id.renderButton(googleSlot, {
          theme: "filled_black",
          size: "large",
          shape: "pill",
          text: "signin_with",
          locale: "ko",
          width: 280,
        });
      } catch (error) {
        /* 무시 */
      }
    }
  }

  function signOut(message) {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(EMAIL_KEY);
    state.token = "";
    state.email = "";
    state.items = [];
    state.hidden = new Set();
    state.acked = new Set();
    stopTimers();
    showLogin(message);
  }

  async function enterApp() {
    loginView.hidden = true;
    appView.hidden = false;
    $("user-email").textContent = state.email;
    updateModeUI();
    renderChat();
    renderOffice();
    await switchTab(state.tab, true);
  }

  // ───────────────────────────────────────────────────── API

  class ApiError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }

  async function api(path, options = {}) {
    const { method = "GET", body, skipAuthRedirect = false } = options;
    const headers = {};
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    let response;
    try {
      response = await fetch(RELAY_URL + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new ApiError("릴레이 서버에 연결할 수 없습니다. 주소와 네트워크를 확인해 주세요.", 0);
    }

    if (response.status === 401 && !skipAuthRedirect) {
      signOut("세션이 만료되었습니다. 다시 로그인해 주세요.");
      throw new ApiError("세션이 만료되었습니다. 다시 로그인해 주세요.", 401);
    }

    let data = {};
    try {
      data = await response.json();
    } catch (error) {
      data = {};
    }

    if (!response.ok) {
      throw new ApiError(extractDetail(data, response.status), response.status);
    }
    return data;
  }

  function extractDetail(data, status) {
    if (data && typeof data.detail === "string") return data.detail;
    if (data && Array.isArray(data.detail)) {
      return data.detail.map((entry) => entry.msg || "").filter(Boolean).join(" / ");
    }
    if (data && typeof data.message === "string") return data.message;
    return `요청을 처리하지 못했습니다. (${status})`;
  }

  // ───────────────────────────────────────────────────── 탭·폴링

  async function switchTab(tab, force = false) {
    if (!force && state.tab === tab) return;
    state.tab = tab;
    document.querySelectorAll(".tab").forEach((button) => {
      const active = button.dataset.tab === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    $("tab-office").hidden = tab !== "office";
    $("tab-chat").hidden = tab !== "chat";
    stopTimers();
    if (tab === "chat") scrollChatToBottom();
    await refreshActiveTab(true);
    startTimer(tab);
  }

  function startTimer(tab) {
    stopTimers();
    if (tab === "office") {
      state.officeTimer = setInterval(() => refreshOffice(false), OFFICE_POLL_MS);
    } else {
      state.chatTimer = setInterval(() => refreshChat(false), CHAT_POLL_MS);
    }
  }

  function stopTimers() {
    if (state.officeTimer) clearInterval(state.officeTimer);
    if (state.chatTimer) clearInterval(state.chatTimer);
    state.officeTimer = null;
    state.chatTimer = null;
  }

  async function refreshActiveTab(initial = false) {
    if (state.tab === "office") return refreshOffice(initial);
    return refreshChat(initial);
  }

  async function refreshOffice(initial = false) {
    try {
      const data = await api("/api/agent-chat/feed?limit=100");
      applyFeed(data.items || []);
      renderOffice();
      await ackVisibleOfficeItems();
    } catch (error) {
      if (initial) setStatus("office-status", error.message, false);
    }
  }

  async function refreshChat(initial = false) {
    try {
      const data = await api("/api/agent-chat/feed?limit=100");
      applyFeed(data.items || []);
      setFeedStatus(data.items || []);
      renderChat();
    } catch (error) {
      if (initial) setStatus("chat-status", error.message, false);
    }
  }

  function applyFeed(items) {
    state.items = items.slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    state.lastSync = new Date();
  }

  // ───────────────────────────────────────────────────── 비서실 지시

  async function sendOffice() {
    const input = $("office-input");
    const text = input.value.trim();
    if (!text || state.sending) return;
    if (!state.token) {
      showLogin("세션이 없습니다. 다시 로그인해 주세요.");
      return;
    }
    state.sending = true;
    $("office-send").disabled = true;
    setStatus("office-status", "질문을 보냈습니다. 답변을 기다리는 중…", true);
    try {
      await api("/api/muse-chat/send", {
        method: "POST",
        body: { message: text, source: state.target, meeting_turns: 1 },
      });
      input.value = "";
      await refreshOffice(true);
      startTimer("office");
    } catch (error) {
      setStatus("office-status", error.message, false);
    } finally {
      state.sending = false;
      $("office-send").disabled = false;
    }
  }

  function officeItems() {
    return state.items
      .filter((item) => !item.meeting_id)
      .slice()
      .reverse()
      .slice(0, 30);
  }

  function renderOffice() {
    const list = $("office-list");
    list.textContent = "";
    const items = officeItems();
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "아직 지시가 없습니다. 한 번 묻고 답을 받아 보세요.";
      list.appendChild(empty);
      setStatus("office-status", "", false);
      return;
    }

    items.forEach((item) => {
      const card = document.createElement("article");
      card.className = "qa-card";

      const head = document.createElement("div");
      head.className = "qa-head";
      const chip = document.createElement("span");
      const done = item.status === "done";
      chip.className = `chip ${done ? "is-done" : "is-pending"}`;
      chip.textContent = done ? "답변 도착" : "답변 대기 중";
      const meta = document.createElement("span");
      meta.textContent = `${sourceName(item.source)} · ${formatTime(item.created_at)}`;
      head.append(chip, meta);

      const question = document.createElement("p");
      question.className = "qa-question";
      question.textContent = item.message;

      const answer = document.createElement("p");
      answer.className = `qa-answer${done ? "" : " is-empty"}`;
      answer.textContent = done ? item.reply || "" : "아직 답변이 없습니다.";

      card.append(head, question, answer);
      list.appendChild(card);
    });

    const pending = items.filter((item) => item.status === "pending").length;
    if (pending > 0) {
      setStatus("office-status", `답변을 기다리는 중 · ${pending}건`, true);
    } else {
      setStatus("office-status", `마지막 확인 ${formatClock(state.lastSync)} · 25초마다 새 답변을 확인합니다.`, false);
    }
  }

  async function ackVisibleOfficeItems() {
    const targets = officeItems().filter(
      (item) => item.status === "done" && !item.acked && !state.acked.has(item.id)
    );
    if (!targets.length) return;
    const ids = targets.map((item) => item.id);
    try {
      await api("/api/muse-chat/ack", { method: "POST", body: { ids } });
      ids.forEach((id) => {
        state.acked.add(id);
        const item = state.items.find((entry) => entry.id === id);
        if (item) item.acked = true;
      });
    } catch (error) {
      /* ack 는 다음 폴링에서 다시 시도한다 */
    }
  }

  // ───────────────────────────────────────────────────── 채팅방

  function setMode(mode) {
    state.mode = mode === "meeting" ? "meeting" : "single";
    sessionStorage.setItem(MODE_KEY, state.mode);
    updateModeUI();
    $("chat-input").focus();
  }

  function setTurns(turns) {
    if (!TURN_CHOICES.includes(turns)) return;
    state.turns = turns;
    sessionStorage.setItem(TURNS_KEY, String(turns));
    updateModeUI();
  }

  function updateModeUI() {
    document.querySelectorAll(".seg").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.mode === state.mode);
    });
    document.querySelectorAll(".pill").forEach((button) => {
      button.classList.toggle("is-active", Number(button.dataset.turns) === state.turns);
    });
    const meeting = state.mode === "meeting";
    $("turn-pills").hidden = !meeting;

    const targetName = sourceName(state.target);
    $("chat-guide").textContent = meeting
      ? `자동 회의: ${state.turns}턴 동안 메타 뮤즈와 피클 AI가 번갈아 답합니다. 첫 턴은 ${targetName}부터 시작해요.`
      : `1회 질문: ${targetName}가 한 번만 답합니다. 대상은 '비서실 지시' 탭에서 바꿀 수 있어요.`;
    $("chat-input").placeholder = meeting
      ? `${state.turns}턴 회의 주제를 입력하세요`
      : "한 번 묻고 끝나는 질문을 입력하세요";
  }

  async function sendChat(event) {
    event.preventDefault();
    const input = $("chat-input");
    const text = input.value.trim();
    if (!text || state.sending) return;

    const meeting = state.mode === "meeting";
    const body = {
      message: text,
      meeting_turns: meeting ? state.turns : 1,
    };
    if (!meeting) body.source = state.target;

    state.sending = true;
    $("chat-send").disabled = true;
    setStatus("chat-status", meeting ? "회의를 시작합니다…" : "질문을 보냈습니다…", true);
    try {
      await api("/api/muse-chat/send", { method: "POST", body });
      input.value = "";
      input.style.height = "auto";
      state.hidden = new Set();
      $("undo-btn").disabled = true;
      await refreshChat(true);
      scrollChatToBottom();
      startTimer("chat");
    } catch (error) {
      setStatus("chat-status", error.message, false);
    } finally {
      state.sending = false;
      $("chat-send").disabled = false;
    }
  }

  function stripMeetingHeader(message, fallback) {
    const text = String(message || "");
    const stripped = text.replace(/^\[자동 회의(?:의)?\s*\d+\s*\/\s*\d+\]\s*주제\s*:\s*[^\n]*\n*/u, "").trim();
    return stripped || String(fallback || "").trim();
  }

  function buildChatMessages(items) {
    const messages = [];
    items.forEach((item) => {
      const isMeeting = Boolean(item.meeting_id) && Number(item.max_turns) > 1;
      const done = item.status === "done";
      const turn = Number(item.turn_index || 1);
      const max = Number(item.max_turns || 1);
      const badge = isMeeting ? `회의 ${turn}/${max}` : "";

      if (isMeeting && turn === 1) {
        messages.push({
          key: `${item.id}:q`,
          role: "mine",
          text: stripMeetingHeader(item.message, item.topic),
          badge,
          at: item.created_at,
        });
        if (done && item.reply) {
          messages.push({
            key: `${item.id}:a`,
            role: "theirs",
            who: item.source,
            text: item.reply,
            badge,
            at: item.replied_at,
          });
        }
        return;
      }

      if (isMeeting) {
        messages.push({
          key: `${item.id}:relay`,
          role: "badge",
          text: `🤝 회의 ${turn}/${max} · ${sourceName(item.source)}에게 ${done ? "전달 완료" : "전달 중"}`,
          at: item.created_at,
        });
        if (done && item.reply) {
          messages.push({
            key: `${item.id}:a`,
            role: "theirs",
            who: item.source,
            text: item.reply,
            badge,
            at: item.replied_at,
          });
        }
        return;
      }

      messages.push({ key: `${item.id}:q`, role: "mine", text: item.message, badge: "", at: item.created_at });
      if (done && item.reply) {
        messages.push({
          key: `${item.id}:a`,
          role: "theirs",
          who: item.source,
          text: item.reply,
          badge: "",
          at: item.replied_at,
        });
      } else {
        messages.push({
          key: `${item.id}:wait`,
          role: "badge",
          text: `⏳ ${sourceName(item.source)}의 답변을 기다리고 있어요`,
          at: item.created_at,
        });
      }
    });
    return messages;
  }

  function renderChat() {
    const list = $("chat-list");
    list.textContent = "";
    const all = buildChatMessages(state.items);
    const visible = all.filter((message) => !state.hidden.has(message.key));
    $("chat-empty").hidden = visible.length > 0;
    if (visible.length === 0) {
      $("chat-empty").textContent = state.hidden.size
        ? "화면을 정리했습니다. '되돌리기'로 복원할 수 있어요."
        : "아직 대화가 없습니다. 첫 질문을 보내 보세요.";
    }
    $("undo-btn").disabled = state.hidden.size === 0;

    visible.forEach((message) => {
      if (message.role === "badge") {
        const badge = document.createElement("div");
        badge.className = "meeting-badge";
        badge.textContent = message.text;
        list.appendChild(badge);
        return;
      }

      const row = document.createElement("div");
      row.className = `msg ${message.role === "mine" ? "mine" : "theirs"}`;

      const avatar = document.createElement("div");
      const who = message.role === "mine" ? "me" : avatarClass(message.who);
      avatar.className = `avatar ${who}`;
      avatar.textContent = message.role === "mine" ? "나" : avatarLabel(message.who);

      const wrap = document.createElement("div");
      wrap.className = "bubble-wrap";

      if (message.role === "theirs") {
        const name = document.createElement("span");
        name.className = "name-tag";
        name.textContent = sourceName(message.who);
        wrap.appendChild(name);
      }

      const bubble = document.createElement("div");
      bubble.className = `bubble ${message.role === "mine" ? "" : avatarClass(message.who)}`.trim();
      bubble.textContent = message.text;

      const meta = document.createElement("div");
      meta.className = "bubble-meta";
      if (message.badge) {
        const turnBadge = document.createElement("span");
        turnBadge.className = "badge-turn";
        turnBadge.textContent = message.badge;
        meta.appendChild(turnBadge);
      }
      const time = document.createElement("span");
      time.textContent = formatTime(message.at);
      meta.appendChild(time);

      wrap.append(bubble, meta);
      row.append(avatar, wrap);
      list.appendChild(row);
    });

    updateChatStatus();
  }

  function updateChatStatus() {
    const pending = state.items.filter((item) => item.status === "pending");
    if (!pending.length) {
      setStatus("chat-status", state.items.length ? "모든 답변이 도착했어요." : "질문을 보내면 대화가 시작됩니다.", false);
      return;
    }
    const last = pending[pending.length - 1];
    const meeting = last.meeting_id && Number(last.max_turns) > 1;
    const suffix = meeting ? ` · 회의 ${last.turn_index}/${last.max_turns}` : "";
    setStatus("chat-status", `다음 답변을 기다려요${suffix}`, true);
  }

  function setFeedStatus(items) {
    const pending = items.filter((item) => item.status === "pending").length;
    const suffix = pending ? ` · 대기 ${pending}` : "";
    $("feed-status").textContent = `동기화 ${formatClock(state.lastSync)} · 28초${suffix}`;
    $("feed-status").title = `마지막 동기화 ${formatClock(state.lastSync)} · 28초마다 피드를 확인합니다`;
  }

  function tidyScreen() {
    buildChatMessages(state.items).forEach((message) => state.hidden.add(message.key));
    renderChat();
    $("undo-btn").disabled = state.hidden.size === 0;
  }

  function undoTidy() {
    state.hidden = new Set();
    renderChat();
    $("undo-btn").disabled = true;
  }

  function scrollChatToBottom() {
    const list = $("chat-list");
    if (list) list.scrollTop = list.scrollHeight;
  }

  // ───────────────────────────────────────────────────── 표시 도우미

  function sourceName(source) {
    if (source === "pickle") return "피클 AI";
    if (source === "muse") return "메타 뮤즈";
    if (source === "agent-room") return "메타 뮤즈";
    if (source === "web") return "나";
    return "상대";
  }

  function avatarClass(source) {
    if (source === "pickle") return "pickle";
    if (source === "muse" || source === "agent-room") return "muse";
    return "me";
  }

  function avatarLabel(source) {
    if (source === "pickle") return "피";
    if (source === "muse" || source === "agent-room") return "뮤";
    return "?";
  }

  function parseDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatTime(value) {
    const date = parseDate(value);
    if (!date) return "";
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  }

  function formatClock(value) {
    if (!value) return "-";
    const date = value instanceof Date ? value : parseDate(value);
    if (!date) return "-";
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  }

  function setStatus(elementId, text, waiting) {
    const node = $(elementId);
    if (!node) return;
    node.textContent = text;
    node.classList.toggle("is-waiting", Boolean(waiting));
  }

  // 디버그·테스트용 (읽기 전용)
  window.__aiOffice = { state, buildChatMessages, stripMeetingHeader };
})();
