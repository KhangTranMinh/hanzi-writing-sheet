(() => {
  "use strict";

  // Without the API, advance on tap (manual) or after 1.5 seconds (automatic).
  const ADVANCE_MODE = "manual";
  const AUTO_ADVANCE_DELAY = 1500;
  const RESULTS_API = "/api/practice-results";
  const REVEAL_HINT = "Chạm vào thẻ để xem pinyin và nghĩa";
  const GRADE_HINT = "Chọn Đúng hoặc Sai để tiếp tục";
  const homeLink = document.querySelector("#practice-home");
  const header = document.querySelector("#practice-header");
  const area = document.querySelector("#on-bai");
  const status = document.querySelector("#practice-status");
  const card = document.querySelector("#practice-card");
  const cardWrap = document.querySelector("#card-wrap");
  const speech = document.querySelector("#card-speech");
  const hanzi = document.querySelector("#card-hanzi");
  const pinyin = document.querySelector("#card-pinyin");
  const meaning = document.querySelector("#card-meaning");
  const hint = document.querySelector("#practice-hint");
  const retry = document.querySelector("#practice-retry");
  const retryLabel = document.querySelector("#practice-retry-label");
  const grading = document.querySelector("#practice-grading");
  const grades = document.querySelector("#practice-grades");
  const previous = document.querySelector("#practice-previous");
  const viewResults = document.querySelector("#practice-view-results");
  const results = document.querySelector("#ket-qua");
  const resultsTitle = document.querySelector("#practice-results-title");
  const summary = document.querySelector("#practice-result-summary");
  const resultList = document.querySelector("#practice-result-list");
  const roundResults = new Map();
  const pendingWrites = new Map();
  let previousResults = null;
  let items = [];
  let index = 0;
  let revealed = false;
  let timer;

  function shuffle(list) {
    const result = [...list];
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  function showCard() {
    revealed = false;
    grades.hidden = true;
    card.classList.remove("is-revealed");
    pinyin.setAttribute("aria-hidden", "true");
    meaning.setAttribute("aria-hidden", "true");
    if (index >= items.length) {
      card.hidden = true;
      cardWrap.hidden = true;
      hint.hidden = true;
      grading.hidden = true;
      status.textContent = `Đã hoàn thành ${items.length} thẻ!`;
      retryLabel.textContent = "Luyện lại";
      retry.hidden = false;
      viewResults.hidden = !previousResults;
      return;
    }
    card.setAttribute("aria-label", `${items[index].hanzi}. ${REVEAL_HINT}`);
    hanzi.textContent = items[index].hanzi;
    pinyin.textContent = items[index].pinyin;
    meaning.textContent = items[index].meaning;
    meaning.hidden = !items[index].meaning;
    status.textContent = `Thẻ ${index + 1} / ${items.length}`;
    card.hidden = false;
    cardWrap.hidden = false;
    speech.hidden = !("speechSynthesis" in window && "SpeechSynthesisUtterance" in window);
    hint.hidden = false;
    hint.textContent = REVEAL_HINT;
    grading.hidden = !previousResults;
    if (previousResults) {
      card.setAttribute("aria-describedby", "practice-previous");
      const correct = previousResults.get(items[index].hanzi);
      previous.textContent = correct === undefined ? "Chưa có kết quả" : correct ? "Lần trước đúng" : "Lần trước sai";
      previous.dataset.correct = correct ?? "";
    } else {
      card.removeAttribute("aria-describedby");
    }
    retry.hidden = true;
  }

  async function loadProgress() {
    try {
      const response = await fetch(RESULTS_API, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      if (!response.ok) return null;
      const { results: saved } = await response.json();
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) return null;
      const entries = Object.entries(saved);
      if (entries.some(([, correct]) => typeof correct !== "boolean")) return null;
      return new Map(entries);
    } catch {
      return null;
    }
  }

  function saveResult(hanzi, correct) {
    const send = () => fetch(RESULTS_API, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hanzi, correct }),
      keepalive: true,
    });
    // Keep consecutive scores for the same card in order within this tab.
    const request = (pendingWrites.get(hanzi) ?? Promise.resolve()).then(send).catch(() => {});
    pendingWrites.set(hanzi, request);
    void request.then(() => {
      if (pendingWrites.get(hanzi) === request) pendingWrites.delete(hanzi);
    });
  }

  async function start(moveFocus = false) {
    clearTimeout(timer);
    roundResults.clear();
    card.classList.remove("card-exit", "card-enter");
    card.hidden = true;
    cardWrap.hidden = true;
    hint.hidden = true;
    grading.hidden = true;
    retry.hidden = true;
    viewResults.hidden = true;
    status.textContent = "Đang chuẩn bị thẻ…";
    const progress = loadProgress();
    try {
      const catalogResponse = await fetch("../lessons/index.json", { cache: "no-cache" });
      if (!catalogResponse.ok) throw new Error("Không tải được danh sách bài học.");
      const catalog = await catalogResponse.json();
      if (!Array.isArray(catalog) || catalog.some(id => typeof id !== "string" || !/^\d{4}-\d{4}$/.test(id))) {
        throw new Error("Danh sách bài học không hợp lệ.");
      }
      const ids = [...new Set(catalog)].filter(id => id !== "0000-0000").sort();
      const lessons = await Promise.all(ids.map(async id => {
        const response = await fetch(`../data/lessons/${id}.json`, { cache: "no-cache" });
        if (!response.ok) throw new Error(`Không tải được bài học ${id}.`);
        const lesson = await response.json();
        if (!lesson || !Array.isArray(lesson.items)) throw new Error(`Bài học ${id} không hợp lệ.`);
        return lesson.items;
      }));
      const data = lessons.flat();
      if (!data.length) throw new Error("Danh sách luyện tập đang trống.");
      const prepared = data.map((item, i) => {
        if (!item || typeof item !== "object" || typeof item.hanzi !== "string" || !item.hanzi.trim()) {
          throw new Error(`Mục ${i + 1} cần có chữ Hán.`);
        }
        if (item.pinyin != null && typeof item.pinyin !== "string") {
          throw new Error(`Pinyin ở mục ${i + 1} không hợp lệ.`);
        }
        if (item.meaning != null && typeof item.meaning !== "string") {
          throw new Error(`Nghĩa ở mục ${i + 1} không hợp lệ.`);
        }
        const text = item.hanzi.trim();
        let reading = item.pinyin?.trim();
        if (!reading) {
          if (typeof window.pinyinPro?.pinyin !== "function") throw new Error("Không tải được thư viện pinyin.");
          reading = window.pinyinPro.pinyin(text);
          if (!reading || reading === text) throw new Error(`Không tìm được pinyin cho “${text}”.`);
        }
        return { ...item, hanzi: text, pinyin: reading, meaning: item.meaning?.trim() || "" };
      });
      const seen = new Set();
      items = shuffle(prepared.filter(item => {
        if (seen.has(item.hanzi)) return false;
        seen.add(item.hanzi);
        return true;
      }));
      index = 0;
      previousResults = await progress;
      showCard();
      if (moveFocus) card.focus();
    } catch (error) {
      status.textContent = error instanceof SyntaxError ? "File danh sách luyện tập không phải JSON hợp lệ." : (error.message || "Không thể chuẩn bị thẻ.");
      retryLabel.textContent = "Thử lại";
      retry.hidden = false;
      if (moveFocus) retry.focus();
    }
  }

  function advance() {
    clearTimeout(timer);
    grades.hidden = true;
    card.classList.remove("card-enter");
    card.classList.add("card-exit");
  }

  card.addEventListener("click", () => {
    if (card.classList.contains("card-exit")) return;
    if (revealed) {
      if (!previousResults) advance();
      return;
    }
    revealed = true;
    card.classList.add("is-revealed");
    pinyin.setAttribute("aria-hidden", "false");
    meaning.setAttribute("aria-hidden", "false");
    const item = items[index];
    const answer = `${item.hanzi}. Pinyin: ${item.pinyin}.${item.meaning ? ` Nghĩa: ${item.meaning}.` : ""}`;
    if (previousResults) {
      card.setAttribute("aria-label", `${answer} ${GRADE_HINT}`);
      hint.textContent = GRADE_HINT;
      grades.hidden = false;
    } else {
      card.setAttribute("aria-label", `${answer} Chạm để chuyển thẻ tiếp theo`);
      hint.textContent = ADVANCE_MODE === "automatic"
        ? "Chạm để chuyển ngay, hoặc chờ thẻ tiếp theo…"
        : "Chạm vào thẻ để tiếp tục";
      if (ADVANCE_MODE === "automatic") timer = setTimeout(advance, AUTO_ADVANCE_DELAY);
    }
  });
  grades.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-correct]");
    if (!button || grades.hidden || !revealed) return;
    const { hanzi } = items[index];
    const correct = button.dataset.correct === "true";
    roundResults.set(hanzi, correct);
    saveResult(hanzi, correct);
    advance();
  });
  card.addEventListener("animationend", (event) => {
    if (event.target !== card) return;
    if (event.animationName === "card-exit") {
      card.classList.remove("card-exit");
      index++;
      showCard();
      if (!card.hidden) card.classList.add("card-enter");
      if (previousResults) (card.hidden ? viewResults : card).focus();
    } else if (event.animationName === "card-enter") {
      card.classList.remove("card-enter");
    }
  });
  speech.addEventListener("click", () => {
    if (!items[index] || card.classList.contains("card-exit")) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(items[index].hanzi);
    utterance.lang = "zh-CN";
    window.speechSynthesis.speak(utterance);
  });
  function updateView() {
    const showResults = location.hash === "#ket-qua" && !viewResults.hidden;
    if (location.hash === "#ket-qua" && !showResults) {
      history.replaceState(null, "", location.pathname + location.search);
    }
    homeLink.hidden = showResults;
    header.hidden = showResults;
    area.hidden = showResults;
    results.hidden = !showResults;
    if (!showResults) return;

    const list = document.createDocumentFragment();
    const sorted = [...items].sort((a, b) => Number(roundResults.get(a.hanzi)) - Number(roundResults.get(b.hanzi)));
    let correctCount = 0;
    for (const item of sorted) {
      const correct = roundResults.get(item.hanzi);
      if (correct) correctCount++;
      const row = document.createElement("li");
      const word = document.createElement("strong");
      const details = document.createElement("span");
      const grade = document.createElement("span");
      word.lang = "zh-Hans";
      word.textContent = item.hanzi;
      details.textContent = [item.pinyin, item.meaning].filter(Boolean).join(" · ");
      grade.className = "practice-result-grade";
      grade.dataset.correct = correct;
      grade.textContent = correct ? "Đúng" : "Sai";
      row.append(word, grade, details);
      list.append(row);
    }
    summary.textContent = `${correctCount} đúng · ${roundResults.size - correctCount} sai`;
    resultList.replaceChildren(list);
    resultsTitle.focus();
  }

  retry.addEventListener("click", () => start(true));
  window.addEventListener("hashchange", () => {
    const wasShowingResults = !results.hidden;
    updateView();
    if (wasShowingResults && results.hidden) viewResults.focus();
  });
  updateView();
  start();
})();
