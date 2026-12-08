const content = document.querySelector('#content');
const status = document.querySelector('#status');
const id = new URLSearchParams(location.search).get('id');
const idPattern = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:-\d+)?$/;

async function loadJSON(path) {
  const response = await fetch(path, { cache: 'no-cache' });
  if (!response.ok) throw new Error('Không tải được dữ liệu');
  return response.json();
}

// Server-side progress exists only on the VPS version. Anywhere else (e.g. GitHub Pages)
// the request fails or is not JSON and the feature stays hidden.
const PROGRESS_API = '/api/translation-progress';

async function loadProgress() {
  try {
    const response = await fetch(PROGRESS_API, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const data = await response.json();
    if (!data || typeof data.done !== 'object' || data.done === null || Array.isArray(data.done)) return null;
    return new Map(Object.entries(data.done));
  } catch {
    return null;
  }
}

async function setDone(exerciseId, done) {
  const response = await fetch(`${PROGRESS_API}/${encodeURIComponent(exerciseId)}`, { method: done ? 'PUT' : 'DELETE' });
  if (!response.ok) throw new Error('Không lưu được');
}

function makeDoneToggle(exerciseId, progress) {
  const wrapper = document.createElement('div');
  wrapper.className = 'translation-done';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'translation-done-toggle';
  const message = document.createElement('p');
  message.className = 'translation-done-message';
  message.setAttribute('role', 'status');
  const render = () => {
    const done = progress.has(exerciseId);
    button.textContent = done ? 'Bỏ đánh dấu' : 'Đánh dấu đã dịch xong';
    button.setAttribute('aria-pressed', String(done));
    wrapper.classList.toggle('is-done', done);
  };
  button.addEventListener('click', async () => {
    const wasDone = progress.has(exerciseId);
    const previous = progress.get(exerciseId);
    if (wasDone) progress.delete(exerciseId); else progress.set(exerciseId, new Date().toISOString());
    message.textContent = '';
    button.disabled = true;
    render();
    try {
      await setDone(exerciseId, !wasDone);
    } catch {
      if (wasDone) progress.set(exerciseId, previous); else progress.delete(exerciseId);
      message.textContent = 'Không lưu được, vui lòng thử lại.';
      render();
    } finally {
      button.disabled = false;
    }
  });
  render();
  wrapper.append(button, message);
  return wrapper;
}

function dateLabel(id) {
  const match = id.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/);
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const weekday = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'][date.getUTCDay()];
  return `Tạo lúc ${match[4]}:${match[5]}:${match[6]}, ${weekday.toLowerCase()}, ngày ${match[3]}/${match[2]}/${match[1]}`;
}

function normalizeAnswer(value) {
  return value.normalize('NFKC').replace(/[\s\p{P}]/gu, '');
}

function makeCard(exercise, index) {
  const card = document.createElement('article');
  card.className = 'translation-card';
  const label = document.createElement('label');
  label.htmlFor = `answer-${index}`;
  const number = document.createElement('span');
  number.className = 'translation-number';
  number.textContent = `Câu ${index + 1}`;
  const question = document.createElement('strong');
  question.textContent = exercise.question;
  label.append(number, question);
  const input = document.createElement('textarea');
  input.id = label.htmlFor;
  input.className = 'translation-input';
  input.rows = 1;
  input.placeholder = 'Nhập câu tiếng Hoa…';
  input.lang = 'zh-Hans';
  const button = document.createElement('button');
  button.className = 'translation-check';
  button.type = 'button';
  button.textContent = 'Kiểm tra';
  button.setAttribute('aria-expanded', 'false');
  const answer = document.createElement('div');
  answer.className = 'translation-answer';
  answer.hidden = true;
  answer.id = `solution-${index}`;
  button.setAttribute('aria-controls', answer.id);
  const answerLabel = document.createElement('span');
  answerLabel.textContent = 'Đáp án';
  const hanzi = document.createElement('strong');
  hanzi.lang = 'zh-Hans';
  hanzi.textContent = exercise.hanzi;
  const pinyin = document.createElement('p');
  pinyin.textContent = exercise.pinyin;
  answer.append(answerLabel, hanzi, pinyin);
  const feedback = document.createElement('p');
  feedback.className = 'translation-feedback';
  feedback.setAttribute('role', 'status');
  input.addEventListener('input', () => {
    input.classList.remove('is-correct', 'is-incorrect', 'is-shaking');
    input.removeAttribute('aria-invalid');
    feedback.textContent = '';
  });
  button.addEventListener('click', () => {
    const correct = normalizeAnswer(input.value) === normalizeAnswer(exercise.hanzi);
    input.classList.remove('is-correct', 'is-incorrect', 'is-shaking');
    void input.offsetWidth; // Restart the shake for repeated incorrect checks.
    input.classList.add(correct ? 'is-correct' : 'is-incorrect');
    if (!correct) input.classList.add('is-shaking');
    input.setAttribute('aria-invalid', String(!correct));
    feedback.textContent = correct ? 'Chính xác!' : 'Chưa đúng, hãy xem đáp án bên dưới.';
    answer.hidden = false;
    button.setAttribute('aria-expanded', 'true');
  });
  card.append(label, input, button, feedback, answer);
  return card;
}

async function show() {
  const progressPromise = loadProgress();
  try {
    if (id !== null) {
      if (!idPattern.test(id)) throw new Error('invalid');
      const data = await loadJSON(`../data/translation-exercises/${id}.json`);
      if (!Array.isArray(data.exercises) || data.exercises.some(item => !item || ['question', 'hanzi', 'pinyin'].some(key => typeof item[key] !== 'string' || !item[key].trim()))) throw new Error('invalid');
      document.querySelector('#page-title').textContent = 'Luyện dịch';
      document.querySelector('#page-description').textContent = `${dateLabel(id)} · ${data.exercises.length} câu`;
      const back = document.querySelector('#back-link');
      back.href = './';
      back.textContent = '← Danh sách bài tập';
      if (!data.exercises.length) { status.textContent = 'Bài tập này chưa có câu hỏi.'; return; }
      const cards = document.createElement('div');
      cards.className = 'translation-cards';
      data.exercises.forEach((exercise, index) => cards.append(makeCard(exercise, index)));
      const progress = await progressPromise;
      if (progress) content.append(makeDoneToggle(id, progress));
      content.append(cards);
    } else {
      const [ids, progress] = await Promise.all([loadJSON('index.json'), progressPromise]);
      if (!Array.isArray(ids) || ids.some(item => typeof item !== 'string' || !idPattern.test(item))) throw new Error('invalid');
      if (!ids.length) { status.textContent = 'Chưa có bài tập nào.'; return; }
      const list = document.createElement('nav');
      list.className = 'home-options';
      list.setAttribute('aria-label', 'Chọn bài tập dịch');
      [...new Set(ids)].sort().reverse().forEach(item => {
        const link = document.createElement('a');
        link.className = 'home-option';
        link.href = `?id=${encodeURIComponent(item)}`;
        const match = item.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})(?:-(\d+))?$/);
        const badge = document.createElement('span');
        badge.className = 'translation-date-badge';
        const date = `${match[1]}-${match[2]}-${match[3]}`;
        let colorIndex = 0;
        for (const char of date) colorIndex = (colorIndex * 31 + char.charCodeAt(0)) >>> 0;
        badge.dataset.color = String(colorIndex % 6);
        badge.setAttribute('aria-hidden', 'true');
        badge.textContent = match[3];
        const text = document.createElement('span');
        text.className = 'translation-list-copy';
        const label = document.createElement('strong');
        label.textContent = `Ngày ${match[3]}/${match[2]}/${match[1]}`;
        const heading = document.createElement('span');
        heading.className = 'translation-list-heading';
        heading.append(label);
        const detail = document.createElement('small');
        detail.textContent = `Tạo lúc ${match[4]}:${match[5]}:${match[6]}${match[7] ? ` · Bản ${match[7]}` : ''}`;
        text.append(heading, detail);
        const arrow = document.createElement('span');
        arrow.className = 'option-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = '→';
        if (progress && progress.has(item)) {
          link.classList.add('is-done');
          const mark = document.createElement('span');
          mark.className = 'translation-done-mark';
          mark.textContent = '✓ Xong';
          heading.append(mark);
        }
        link.append(badge, text, arrow);
        list.append(link);
      });
      content.append(list);
    }
    status.textContent = '';
  } catch {
    status.textContent = 'Không thể tải bài tập. Vui lòng kiểm tra dữ liệu và thử lại.';
  }
}
// A cached history entry can contain outdated progress. Update only the badges
// so the browser can keep the user's scroll position and the existing list.
window.addEventListener('pageshow', async event => {
  if (id !== null || !event.persisted) return;
  const progress = await loadProgress();
  if (!progress) return;
  content.querySelectorAll('.home-option').forEach(link => {
    const exerciseId = new URL(link.href).searchParams.get('id');
    const done = progress.has(exerciseId);
    link.classList.toggle('is-done', done);
    const heading = link.querySelector('.translation-list-heading');
    if (!heading) return;
    const mark = heading.querySelector('.translation-done-mark');
    if (done && !mark) {
      const badge = document.createElement('span');
      badge.className = 'translation-done-mark';
      badge.textContent = '✓ Xong';
      heading.append(badge);
    } else if (!done && mark) {
      mark.remove();
    }
  });
});
show();
