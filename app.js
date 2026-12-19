(() => {
  'use strict';

  const words = Array.isArray(window.VOCAB_DATA) ? window.VOCAB_DATA : [];
  const units = [...new Map(words.map(item => [item.unit, item.play])).entries()];
  const STORAGE_KEY = 'stagewords-learning-v1';
  const savedLearning = loadLearning();
  const state = {
    unit: 1,
    deck: [],
    index: 0,
    reviewed: 0,
    revealed: false,
    autoAdvancing: false,
    advanceTimer: null,
    cardShownAt: Date.now(),
    answered: false,
    recentIds: [],
    quiz: [],
    quizGraded: false,
    learning: savedLearning,
    libraryUnit: 1,
    libraryScope: 'all',
    librarySearch: ''
  };

  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const shuffle = list => {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

  function loadLearning() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      if (!parsed || typeof parsed !== 'object') return {};
      Object.values(parsed).forEach(stat => {
        if (stat && (stat.known || 0) >= 4 && stat.mastered === undefined) {
          stat.mastered = true;
          stat.masteredAt = Date.now();
          stat.mistake = false;
        }
      });
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed)); } catch (error) { /* migration fallback */ }
      return parsed;
    } catch (error) {
      return {};
    }
  }

  function saveLearning() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.learning)); } catch (error) { /* local-only fallback */ }
  }

  function switchView(view) {
    cancelAutoAdvance();
    if (state.revealed && !$('#nextBtn').hidden) {
      state.autoAdvancing = false;
    } else if (state.revealed) {
      state.revealed = false;
      renderCard();
    }
    $$('.tab').forEach(tab => tab.classList.toggle('is-active', tab.dataset.view === view));
    $$('.view').forEach(section => section.classList.remove('is-active'));
    $(`#${view}View`)?.classList.add('is-active');
    if (view === 'memorize') loadUnit(state.unit);
    if (view === 'cloze' && !state.quiz.length) newQuiz();
    if (view === 'library') renderLibrary();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderUnits() {
    $('#unitList').innerHTML = units.map(([unit, play]) => {
      const unitWords = words.filter(word => word.unit === unit);
      const count = unitWords.filter(word => !isMastered(word)).length;
      const mastered = unitWords.length - count;
      return `<button class="unit-item${unit === state.unit ? ' is-active' : ''}" data-unit="${unit}">
        <span class="unit-no">${String(unit).padStart(2, '0')}</span>
        <span class="unit-copy"><strong>${play}</strong><small>待学 ${count} · 已掌握 ${mastered}</small></span>
      </button>`;
    }).join('');
  }

  function loadUnit(unit, randomize = false) {
    cancelAutoAdvance();
    state.unit = Number(unit);
    const source = words.filter(word => word.unit === state.unit && !isMastered(word));
    state.deck = randomize ? shuffle(source) : source;
    state.index = 0;
    state.reviewed = 0;
    state.revealed = false;
    state.autoAdvancing = false;
    state.answered = false;
    state.cardShownAt = Date.now();
    state.recentIds = [];
    renderUnits();
    renderCard();
  }

  function renderCard() {
    const word = state.deck[state.index];
    $('#activeUnitTag').textContent = `UNIT ${state.unit}`;
    $('#activeSection').textContent = `待学习 · ${state.deck.length} 词`;
    if (!word) {
      $('#cardCounter').textContent = '完成';
      $('#playLabel').textContent = 'UNIT COMPLETE';
      $('#wordText').textContent = '本专题已全部掌握';
      $('#phoneticText').textContent = '可在单词表库中取消“完全掌握”';
      $('#revealPanel').hidden = true;
      $('#decisionButtons').hidden = true;
      $('#nextBtn').hidden = true;
      $('#progressPercent').textContent = '100%';
      $('.ring-value').style.strokeDashoffset = '0';
      return;
    }
    $('#cardCounter').textContent = `${String(Math.min(state.reviewed + 1, state.deck.length)).padStart(2, '0')} / ${state.deck.length}`;
    $('#playLabel').textContent = word.play.toUpperCase();
    $('#wordText').textContent = word.word;
    $('#phoneticText').textContent = word.phonetic || '　';
    $('#meaningText').textContent = word.meaning;
    $('#detailText').innerHTML = word.notes.length
      ? word.notes.map(note => `<p>• ${escapeHtml(note)}</p>`).join('')
      : '<p>来自课程原词表</p>';
    $('#revealPanel').hidden = !state.revealed;
    $('#decisionButtons').hidden = state.revealed;
    $('#nextBtn').hidden = !state.revealed || state.autoAdvancing;
    updateProgress();
  }

  function updateProgress() {
    const percent = state.deck.length ? Math.min(100, Math.round((state.reviewed / state.deck.length) * 100)) : 100;
    $('#progressPercent').textContent = `${percent}%`;
    $('.ring-value').style.strokeDashoffset = String(314 - (314 * percent / 100));
  }

  function advance() {
    cancelAutoAdvance();
    if (!state.deck.length) return;
    const currentId = state.deck[state.index]?.id;
    state.reviewed = Math.min(state.reviewed + 1, state.deck.length);
    state.deck = state.deck.filter(word => !isMastered(word));
    state.index = pickNextIndex(currentId);
    state.revealed = false;
    state.autoAdvancing = false;
    state.answered = false;
    state.cardShownAt = Date.now();
    renderCard();
  }

  function pickNextIndex(excludeId = state.deck[state.index]?.id) {
    if (state.deck.length < 2) return 0;
    const candidates = state.deck
      .map((word, index) => ({ word, index, weight: wordWeight(word) }))
      .filter(entry => entry.word.id !== excludeId);
    const freshCandidates = candidates.filter(entry => !state.recentIds.includes(entry.word.id));
    const pool = freshCandidates.length > Math.min(8, state.deck.length / 2) ? freshCandidates : candidates;
    const total = pool.reduce((sum, entry) => sum + entry.weight, 0);
    let target = Math.random() * total;
    let selected = pool[pool.length - 1];
    for (const entry of pool) {
      target -= entry.weight;
      if (target <= 0) { selected = entry; break; }
    }
    state.recentIds = [excludeId, ...state.recentIds].filter(Boolean).slice(0, 5);
    return selected.index;
  }

  function isMastered(word) {
    return Boolean(state.learning[word.id]?.mastered);
  }

  function wordWeight(word) {
    const stat = state.learning[word.id];
    if (!stat) return 2.2;
    const attempts = (stat.known || 0) + (stat.unknown || 0);
    const missRate = attempts ? (stat.unknown || 0) / attempts : 0;
    const slowBonus = Math.min(3, Math.max(0, ((stat.avgMs || 0) - 3500) / 2500));
    const mistakeBonus = stat.mistake ? 2.5 : 0;
    const masteryReduction = Math.min(1.2, (stat.known || 0) * .12);
    return Math.max(.45, 1 + missRate * 5 + slowBonus + mistakeBonus - masteryReduction);
  }

  function reveal(autoAdvance = false) {
    state.revealed = true;
    state.autoAdvancing = autoAdvance;
    renderCard();
  }

  function cancelAutoAdvance() {
    if (state.advanceTimer) {
      clearTimeout(state.advanceTimer);
      state.advanceTimer = null;
    }
    state.autoAdvancing = false;
  }

  function knowAndPause() {
    if (state.revealed || state.advanceTimer) return;
    recordAnswer('known');
    reveal(true);
    state.advanceTimer = window.setTimeout(advance, 3000);
  }

  function dontKnow() {
    if (state.revealed) return;
    recordAnswer('unknown');
    reveal(false);
  }

  function recordAnswer(result, word = state.deck[state.index], elapsedOverride = null) {
    if (!word || (state.answered && word === state.deck[state.index])) return;
    const elapsed = elapsedOverride ?? Math.max(250, Date.now() - state.cardShownAt);
    const old = state.learning[word.id] || { seen: 0, known: 0, unknown: 0, totalMs: 0, avgMs: 0, mistake: false };
    old.seen += 1;
    old[result] = (old[result] || 0) + 1;
    old.totalMs = (old.totalMs || 0) + elapsed;
    old.avgMs = Math.round(old.totalMs / old.seen);
    old.lastSeen = Date.now();
    if (result === 'unknown') old.mistake = true;
    if (result === 'known' && old.known >= 4) {
      old.mastered = true;
      old.masteredAt = Date.now();
      old.mistake = false;
    }
    state.learning[word.id] = old;
    if (old.mastered) renderUnits();
    if (word === state.deck[state.index]) state.answered = true;
    saveLearning();
    updateMistakeCounts();
  }

  function buildQuestion(item, index) {
    const word = item.word.toLowerCase();
    const raw = `${item.meaning} ${item.notes.join(' ')}`.toLowerCase();
    const seed = [...word].reduce((sum, char) => sum + char.charCodeAt(0), index);
    const adjective = /\badj\.?\b|形容词|形~/.test(raw)
      || /(ous|ful|less|ive|able|ible|al|ic|ical|ent|ant|ary|ory|ed|ing)$/.test(word);
    const adverb = /\badv\.?\b|副词/.test(raw) || /ly$/.test(word);
    const verb = /\b(v|vt|vi)\.?\b|动词|\(v[ti/]?\)/.test(raw)
      || /(ize|ise|ify|ate)$/.test(word)
      || (word.includes(' ') && !/^(in|on|at|from|out of|as good as|wheels)/.test(word));

    const adjectiveSentences = [
      'Her unusually ______ response surprised everyone in the room.',
      'The critic described the final decision as deeply ______.',
      'At first the plan sounded reasonable, but it soon appeared completely ______.',
      'His ______ manner made the tense conversation even harder to continue.',
      'The audience found the leading character both memorable and strangely ______.'
    ];
    const adverbSentences = [
      'The witness answered the question ______ before leaving the courtroom.',
      'She spoke ______, making her position clear to everyone present.',
      'The two sides reacted ______ when the unexpected news reached them.',
      'He ______ accepted the offer after several days of careful thought.',
      'The actor moved ______ across the stage as the lights began to fade.'
    ];
    const verbSentences = [
      'After a long debate, the committee decided to ______ the proposal.',
      'Under growing pressure, the officials refused to ______ their original position.',
      'In the final scene, the main character must ______ before it is too late.',
      'The new evidence may ______ the way people understand the entire case.',
      'Although the task was difficult, they managed to ______ before nightfall.'
    ];
    const nounSentences = [
      'The unexpected event brought the issue of ______ back into public discussion.',
      'During the hearing, several witnesses spoke openly about ______.',
      'The novel explores how ______ can shape a person’s choices and relationships.',
      'The report offered convincing new evidence concerning ______.',
      'The conflict began with a serious disagreement over ______.'
    ];

    const templates = adverb
      ? adverbSentences
      : adjective
        ? adjectiveSentences
        : verb
          ? verbSentences
          : nounSentences;

    return {
      sentence: templates[seed % templates.length],
      note: `${item.play} · Unit ${item.unit}`
    };
  }

  function newQuiz() {
    state.quizGraded = false;
    state.quiz = shuffle(words).slice(0, 5).map((item, index) => ({
      ...item,
      prompt: buildQuestion(item, index)
    }));
    const bank = shuffle(state.quiz);
    $('#wordBank').innerHTML = bank.map(item =>
      `<div class="bank-word"><strong>${escapeHtml(item.word)}</strong><small>UNIT ${item.unit}</small></div>`
    ).join('');
    const options = ['<option value="">选择单词…</option>']
      .concat(bank.map(item => `<option value="${escapeAttr(item.id)}">${escapeHtml(item.word)}</option>`))
      .join('');
    $('#clozeForm').innerHTML = state.quiz.map((item, index) =>
      `<div class="question" data-answer="${escapeAttr(item.id)}">
        <span class="question-number">${String(index + 1).padStart(2, '0')}</span>
        <p>${escapeHtml(item.prompt.sentence)}<span class="context-note">${escapeHtml(item.prompt.note)}</span></p>
        <select aria-label="第 ${index + 1} 题">${options}</select>
      </div>`
    ).join('');
    $('#scoreCard').hidden = true;
    $('#quizHint').textContent = '完成全部 5 题后提交';
    $('#submitQuiz').disabled = false;
  }

  function gradeQuiz() {
    if (state.quizGraded) return;
    let correct = 0;
    $$('.question').forEach((question, index) => {
      const selected = question.querySelector('select').value;
      const answer = question.dataset.answer;
      const isCorrect = selected === answer;
      correct += isCorrect ? 1 : 0;
      question.classList.toggle('is-correct', isCorrect);
      question.classList.toggle('is-wrong', !isCorrect);
      question.querySelector('.correction')?.remove();
      if (!isCorrect) {
        const answerWord = state.quiz.find(item => item.id === answer)?.word || '';
        const answerItem = state.quiz.find(item => item.id === answer);
        const chosenWord = words.find(item => item.id === selected)?.word || '未作答';
        if (answerItem) recordQuizMistake(answerItem);
        question.insertAdjacentHTML('beforeend',
          `<div class="correction">错误词：<strong>${escapeHtml(chosenWord)}</strong>　正确答案：<strong>${escapeHtml(answerWord)}</strong></div>`);
      }
    });
    $('#scoreCard').innerHTML = `<strong>${correct} / 5</strong>${correct === 5 ? '全部正确，漂亮！' : `答错 ${5 - correct} 题，错误单词已标红。`}`;
    $('#scoreCard').hidden = false;
    $('#quizHint').textContent = `本轮得分 ${correct} / 5`;
    state.quizGraded = true;
    $('#scoreCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function recordQuizMistake(word) {
    const old = state.learning[word.id] || { seen: 0, known: 0, unknown: 0, totalMs: 0, avgMs: 0, mistake: false };
    old.seen += 1;
    old.unknown += 1;
    old.totalMs += 5000;
    old.avgMs = Math.round(old.totalMs / old.seen);
    old.lastSeen = Date.now();
    old.mistake = true;
    state.learning[word.id] = old;
    saveLearning();
    updateMistakeCounts();
  }

  function mistakeWords() {
    return words.filter(word => state.learning[word.id]?.mistake && !state.learning[word.id]?.mastered);
  }

  function updateMistakeCounts() {
    const count = mistakeWords().length;
    $('#mistakeCount').textContent = count;
    $('#mistakeBadge').textContent = count;
  }

  function renderLibraryUnits() {
    $('#libraryUnits').hidden = state.libraryScope === 'mistakes';
    $('#libraryUnits').innerHTML = units.map(([unit, play]) =>
      `<button class="library-unit${unit === state.libraryUnit ? ' is-active' : ''}" data-library-unit="${unit}">
        <strong>${escapeHtml(play)}</strong><small>UNIT ${unit} · 80 WORDS</small>
      </button>`
    ).join('');
  }

  function renderLibrary() {
    updateMistakeCounts();
    renderLibraryUnits();
    $$('.scope-button').forEach(button => button.classList.toggle('is-active', button.dataset.scope === state.libraryScope));
    const query = state.librarySearch.trim().toLowerCase();
    const play = units.find(([unit]) => unit === state.libraryUnit)?.[1] || '全部专题';
    let list = state.libraryScope === 'mistakes'
      ? mistakeWords()
      : words.filter(word => word.unit === state.libraryUnit);
    if (query) list = list.filter(word => word.word.toLowerCase().includes(query));
    $('#libraryUnitTag').textContent = state.libraryScope === 'mistakes' ? 'REVIEW' : `UNIT ${state.libraryUnit}`;
    $('#libraryPlay').textContent = state.libraryScope === 'mistakes' ? '错题库' : play;
    $('#libraryResultCount').textContent = `${list.length} 个词`;
    $('#vocabTableBody').innerHTML = list.map(word => {
      const stat = state.learning[word.id];
      const notes = word.notes.length ? word.notes.map(note => `<span>• ${escapeHtml(note)}</span>`).join('') : '—';
      const status = stat?.mastered ? '完全掌握' : stat?.mistake ? '待复习' : stat?.seen ? '已学习' : '未学习';
      const meta = stat?.seen ? `会 ${stat.known || 0} · 不会 ${stat.unknown || 0} · 平均 ${formatTime(stat.avgMs)}` : '暂无记录';
      return `<tr>
        <td><span class="vocab-word">${escapeHtml(word.word)}</span></td>
        <td><span class="vocab-phonetic">${escapeHtml(word.phonetic || '—')}</span></td>
        <td>${escapeHtml(word.meaning)}</td>
        <td><span class="vocab-notes">${notes}</span></td>
        <td><span class="learning-status${stat?.mistake && !stat?.mastered ? ' is-mistake' : ''}">${status}</span><div class="learning-meta">${meta}</div></td>
        <td><button class="master-button${stat?.mastered ? ' is-mastered' : ''}" data-master-word="${escapeAttr(word.id)}" aria-pressed="${stat?.mastered ? 'true' : 'false'}">${stat?.mastered ? '✓ 已掌握' : '设为掌握'}<small>${stat?.mastered ? '点击取消' : `${Math.min(stat?.known || 0, 4)}/4 次会`}</small></button></td>
      </tr>`;
    }).join('');
    $('#emptyLibrary').hidden = list.length > 0;
    $('.vocab-table').hidden = list.length === 0;
  }

  function formatTime(ms = 0) {
    if (!ms) return '—';
    return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
  }

  function toggleMastery(wordId) {
    const word = words.find(item => item.id === wordId);
    if (!word) return;
    const old = state.learning[word.id] || { seen: 0, known: 0, unknown: 0, totalMs: 0, avgMs: 0, mistake: false };
    if (old.mastered) {
      old.mastered = false;
      old.masteredAt = null;
      old.known = 0;
    } else {
      old.mastered = true;
      old.masteredAt = Date.now();
      old.mistake = false;
    }
    state.learning[word.id] = old;
    saveLearning();
    renderUnits();
    renderLibrary();
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[char]));
  }
  function escapeAttr(value) { return escapeHtml(value); }

  $$('.tab').forEach(tab => tab.addEventListener('click', () => switchView(tab.dataset.view)));
  $('#unitList').addEventListener('click', event => {
    const button = event.target.closest('[data-unit]');
    if (button) loadUnit(button.dataset.unit);
  });
  $('#knowBtn').addEventListener('click', knowAndPause);
  $('#dontKnowBtn').addEventListener('click', dontKnow);
  $('#nextBtn').addEventListener('click', advance);
  $('#shuffleDeck').addEventListener('click', () => loadUnit(state.unit, true));
  $('#submitQuiz').addEventListener('click', gradeQuiz);
  $('#newRoundTop').addEventListener('click', newQuiz);
  $('#newRoundBottom').addEventListener('click', newQuiz);
  $('#libraryUnits').addEventListener('click', event => {
    const button = event.target.closest('[data-library-unit]');
    if (!button) return;
    state.libraryUnit = Number(button.dataset.libraryUnit);
    renderLibrary();
  });
  $$('.scope-button').forEach(button => button.addEventListener('click', () => {
    state.libraryScope = button.dataset.scope;
    renderLibrary();
  }));
  $('#librarySearch').addEventListener('input', event => {
    state.librarySearch = event.target.value;
    renderLibrary();
  });
  $('#vocabTableBody').addEventListener('click', event => {
    const button = event.target.closest('[data-master-word]');
    if (button) toggleMastery(button.dataset.masterWord);
  });
  document.addEventListener('keydown', event => {
    if (!$('#memorizeView').classList.contains('is-active')) return;
    if (event.key === 'ArrowLeft' && !state.revealed) dontKnow();
    if (event.key === 'ArrowRight' && !state.revealed) knowAndPause();
    if (event.code === 'Space' && state.revealed) {
      event.preventDefault();
      cancelAutoAdvance();
      advance();
    }
  });

  $('#totalWords').textContent = words.length;
  updateMistakeCounts();
  renderUnits();
  loadUnit(1);
})();
