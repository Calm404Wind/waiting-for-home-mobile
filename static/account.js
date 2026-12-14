import { el, ensureStylesheet } from './dom.js?v=43.2&rev=1';
import { ICONS as SVGS } from './icons.js?v=43.2&rev=1';
import { dismissSheet, play } from './motion.js?v=43.2&rev=1';

const QUESTIONS = [
  ['budget', '長期照顧預算', '', ['已有固定預算及儲備', '正在規劃開支', '尚未評估']],
  ['time', '日常陪伴與照顧時間', '', ['每日已有固定時間', '可調整生活作息', '尚未確定']],
  ['screens', '居家門窗安全防護', '', ['已裝妥窗網／防護', '計劃安裝中', '尚未檢查']],
  ['housing', '住處規定與同住共識', '', ['公契／租約及家人均同意', '正在確認中', '尚未確認']],
  ['travel', '離家或外遊代照顧', '', ['已有可靠代照顧人選', '初步安排中', '尚未安排']],
  ['furniture', '家居與生活習慣調整', '', ['已準備好接受調整', '願意逐步適應', '尚不確定']],
];
const ANSWERS = ['ready', 'planned', 'unsure'];
const PREFERENCES = [
  ['preferredSpecies', '想領養的動物', [['either', '貓狗都可以'], ['cat', '貓'], ['dog', '狗']]],
  ['preferredSize', '體型偏好', [['either', '不限體型'], ['small', '小型'], ['medium', '中型'], ['large', '大型']]],
];

function button(text, action, className = '') {
  const control = el('button', `wfa-button ${className}`.trim(), text);
  control.type = 'button';
  if (action) control.addEventListener('click', action);
  return control;
}

function installStyle() {
  return ensureStylesheet('/static/account.css', 'waiting-for-home-account-style').catch(() => {});
}

function userLabel(provider) {
  return { google: 'Google 登入', apple: 'Apple 登入' }[provider] || '本機帳戶';
}

function readiness(questionnaire) {
  const score = questionnaire?.score;
  if (Number.isFinite(score) && score >= 0 && score <= 100) return Math.round(score);
  const answers = questionnaire?.answers;
  if (!answers || !QUESTIONS.every(([key]) => ANSWERS.includes(answers[key]))) return null;
  const weight = { ready: 2, planned: 1, unsure: 0 };
  const points = QUESTIONS.reduce((sum, [key]) => sum + weight[answers[key]], 0);
  return Math.round((points * 100) / (QUESTIONS.length * 2));
}

function hasQuestionnaire(user) {
  return Boolean(user?.questionnaire && readiness(user.questionnaire) !== null);
}

function describeError(error, fallback) {
  return error instanceof Error && error.message && error.message !== 'Failed to fetch' ? error.message : fallback;
}

async function openModal(label, build) {
  await installStyle();
  const previousFocus = document.activeElement;
  return new Promise(resolve => {
    let active = true;
    let locked = false;
    let result = null;
    const modal = el('dialog', 'wfa-dialog');
    modal.setAttribute('aria-label', label);
    const bar = el('div', 'wfa-top');
    const content = el('div', 'wfa-body');
    const close = button('‹ 返回', () => finish(), 'wfa-button-clear');
    bar.append(el('span', 'wfa-kicker', label), close);
    modal.append(bar, content);
    const finish = answer => {
      if (!active || locked) return;
      result = answer ?? null;
      active = false;
      if (answer == null) dismissSheet(modal);
      else modal.close();
    };
    modal.addEventListener('cancel', event => {
      event.preventDefault();
      finish();
    });
    modal.addEventListener(
      'close',
      () => {
        modal.remove();
        if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
        resolve(result);
      },
      { once: true },
    );
    const lock = value => {
      locked = value;
      for (const control of bar.querySelectorAll('button')) control.disabled = value;
      content.toggleAttribute('inert', value);
      modal.setAttribute('aria-busy', String(value));
    };
    build({ content, bar, close, finish, lock });
    document.body.append(modal);
    modal.showModal();
  });
}

export function createAccount({ api, onChange, navigate }) {
  let user = null;
  let loadRequest = null;
  let loaded = false;
  let accountView = null;
  let logoutView = null;
  let loginRequest = null;
  let quizRequest = null;
  let quizDraft = {};

  function setUser(value) {
    const oldId = user?.id;
    user = value ?? null;
    if (oldId && oldId !== user?.id) quizDraft = {};
    loaded = true;
    renderAccount();
    onChange?.(user, oldId);
    return user;
  }

  function loginPromptCopy(reason) {
    if (reason === '申請領養') {
      return {
        title: '登入以繼續申請',
        intro: '申請領養前請先登入，完成準備確認後即可前往機構官網。',
      };
    }
    if (reason === '保存自評結果') {
      return {
        title: '登入以保存自評結果',
        intro: '登入後會儲存你的準備度分數和領養偏好。',
      };
    }
    if (reason === '收藏') {
      return {
        title: '登入以收藏動物',
        intro: '登入後即可將喜歡的貓狗加入收藏清單，隨時回來查看。',
      };
    }
    return {
      title: '登入「等一個家」',
      intro: reason ? `${reason}前請先登入。` : '登入以保存收藏清單與領養準備度結果。',
    };
  }

  async function saveQuestionnairePayload(payload) {
    const result = await api.put('/api/account/questionnaire', { answers: payload });
    if (!hasQuestionnaire(result.user)) throw new Error('問卷尚未儲存，請再試一次。');
    const saved = setUser(result.user);
    quizDraft = {};
    const score = accountView?.querySelector('.profile-stat-item:last-child strong');
    if (score?.getClientRects().length) {
      play(score, [{ opacity: .35, transform: 'scale(.84)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 320 });
    }
    return saved;
  }

  function load({ refresh = false } = {}) {
    if (loaded && !refresh) return Promise.resolve(user);
    if (loadRequest) return loadRequest;
    loadRequest = api
      .get('/api/account')
      .then(payload => setUser(payload.user))
      .catch(() => user)
      .finally(() => {
        loadRequest = null;
      });
    return loadRequest;
  }

  function openLogin({ reason = '', mode = 'login', onboarding = true, allowGuest = true } = {}) {
    if (loginRequest) return loginRequest;
    const copy = loginPromptCopy(reason);
    loginRequest = openModal('登入／註冊', ({ content, finish, lock }) => {
      const badge = el('div', 'wfa-brand-badge');
      badge.innerHTML = SVGS.paw;

      const heading = el('h2', 'wfa-title', copy.title);
      const intro = el('p', 'wfa-intro', copy.intro);

      const issue = el('p', 'wfa-message');
      issue.setAttribute('role', 'alert');

      const segment = el('div', 'wfa-mode');
      segment.setAttribute('aria-label', '選擇帳戶操作');
      const login = button('登入', () => setMode('login'));
      const register = button('註冊', () => setMode('register'));
      segment.append(login, register);

      const form = el('form', 'wfa-form');
      const identifier = el('input', 'wfa-field');
      identifier.name = 'identifier';
      identifier.autocomplete = 'username';
      identifier.required = true;
      identifier.maxLength = 120;
      identifier.placeholder = '8 位香港手機號或電郵';
      identifier.autofocus = true;
      const nameLabel = el('label', 'wfa-label', '手機號／電郵');
      nameLabel.append(identifier);

      const passLabel = el('label', 'wfa-label', '密碼');
      const passwordRow = el('span', 'wfa-password');
      const password = el('input', 'wfa-field');
      password.name = 'password';
      password.type = 'password';
      password.required = true;
      password.maxLength = 128;
      const toggle = button(
        '顯示密碼',
        () => {
          const visible = password.type === 'password';
          password.type = visible ? 'text' : 'password';
          toggle.textContent = visible ? '隱藏密碼' : '顯示密碼';
          toggle.setAttribute('aria-pressed', String(visible));
        },
        'wfa-button-clear',
      );
      toggle.setAttribute('aria-pressed', 'false');
      passwordRow.append(password, toggle);
      passLabel.append(passwordRow);

      const submit = el('button', 'wfa-button wfa-button-main');
      submit.type = 'submit';
      const submitLabel = el('span', '', '登入');
      const submitArrow = el('span');
      submitArrow.innerHTML = SVGS.arrow;
      submit.append(submitLabel, submitArrow.firstElementChild);

      form.append(nameLabel, passLabel, issue, submit);

      function setMode(next) {
        mode = next;
        segment.dataset.mode = mode;
        login.setAttribute('aria-pressed', String(mode === 'login'));
        register.setAttribute('aria-pressed', String(mode === 'register'));
        submitLabel.textContent = mode === 'register' ? '建立本機帳戶' : '登入';
        password.autocomplete = mode === 'register' ? 'new-password' : 'current-password';
        password.minLength = mode === 'register' ? 8 : 0;
        password.placeholder = mode === 'register' ? '設定至少 8 個字元密碼' : '輸入密碼';
        issue.textContent = '';
      }

      let busy = false;
      async function authenticate(path, payload, newAccount) {
        if (busy) return;
        busy = true;
        issue.textContent = '';
        lock(true);
        const previous = submitLabel.textContent;
        submitLabel.textContent = '連接中…';
        let authenticated;
        try {
          const result = await api.post(path, payload);
          if (!result.user) throw new Error('帳戶服務未傳回資料。');
          authenticated = setUser(result.user);
        } catch (error) {
          issue.textContent = describeError(error, '暫時無法登入，請稍後再試。');
        } finally {
          busy = false;
          submitLabel.textContent = previous;
          lock(false);
        }
        if (authenticated) {
          finish({ user: authenticated, onboarding: newAccount || Boolean(authenticated.needsOnboarding) });
        }
      }

      form.addEventListener('submit', event => {
        event.preventDefault();
        const value = identifier.value.trim();
        if (!value) {
          issue.textContent = '請輸入手機號或電郵。';
          identifier.focus();
          return;
        }
        authenticate(`/api/auth/${mode}`, { identifier: value, password: password.value }, mode === 'register');
      });

      const choices = el('div', 'wfa-button-grid');
      for (const [provider, display, svg] of [
        ['google', 'Google 模擬', SVGS.google],
        ['apple', 'Apple 模擬', SVGS.apple],
      ]) {
        const providerBtn = button('', () => authenticate('/api/auth/demo-provider', { provider }, true));
        const iconHolder = el('span');
        iconHolder.innerHTML = svg;
        providerBtn.append(iconHolder.firstElementChild, el('span', '', display));
        choices.append(providerBtn);
      }

      const privacy = el('div', 'wfa-privacy');
      const privacyLink = el('a', '', '資料與隱私');
      privacyLink.href = '#privacy-policy';
      privacyLink.addEventListener('click', () => finish());
      const terms = button(
        '用戶協議',
        () =>
          openModal('Demo 使用約定', ({ content: termsBody }) => {
            termsBody.append(
              el('h2', 'wfa-title', '使用約定'),
              el('p', 'wfa-intro', '本專案展示香港公開救援機構的動物檔案及領養準備流程。動物最新狀態、中心地址及申請要求均以各機構官方網站公布為準。'),
              el('p', 'wfa-intro', '本機帳戶用於保存收藏清單與準備度問卷。點擊領養按鈕將帶你前往機構官方頁面查閱正式申請方式。'),
            );
          }),
        'wfa-terms',
      );
      privacy.append(el('span', '', '登入即代表同意'), terms, privacyLink);

      content.append(badge, heading, intro, segment, form, el('p', 'wfa-divider', '或模擬登入'), choices);
      if (allowGuest) {
        const guest = el('div', 'wfa-guest-row');
        guest.append(button('訪客瀏覽 ›', () => finish(), 'wfa-button-clear'));
        content.append(guest);
      }
      content.append(privacy);
      setMode(mode === 'register' ? 'register' : 'login');
    })
      .then(async result => {
        if (!result) return null;
        if (onboarding && result.onboarding && !hasQuestionnaire(result.user)) {
          await openQuestionnaire();
        }
        const card = accountView?.querySelector('.user-profile-card');
        if (card?.getClientRects().length) {
          play(card, [{ opacity: .25, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 250 });
        }
        return user;
      })
      .finally(() => {
        loginRequest = null;
      });
    return loginRequest;
  }

  async function requireUser(reason = '繼續') {
    const active = await load();
    if (active) return active;
    return openLogin({ reason, onboarding: !String(reason).includes('領養'), allowGuest: false });
  }

  function buildPayload(source) {
    return Object.fromEntries([
      ...QUESTIONS.map(([key]) => [key, source[key]]),
      ...PREFERENCES.map(([key, , options]) => [
        key,
        options.some(([value]) => value === source[key]) ? source[key] : 'either',
      ]),
    ]);
  }

  function preferenceLabel(key, value) {
    const pref = PREFERENCES.find(([id]) => id === key);
    if (!pref) return '';
    const match = pref[2].find(([id]) => id === value);
    return match ? `${pref[1]}：${match[1]}` : '';
  }

  function exploreButton(answers, close) {
    return button('依偏好前往探索', () => {
      close?.();
      const species = answers?.preferredSpecies;
      navigate?.(species === 'cat' || species === 'dog' ? `discover?species=${species}` : 'discover');
    }, 'wfa-explore');
  }

  function openQuestionnaire({ required = false } = {}) {
    if (required && !user) return Promise.resolve(null);
    if (quizRequest) return quizRequest;
    const original = user?.questionnaire?.answers ?? {};
    const answers = { ...original, ...quizDraft };
    let step = QUESTIONS.findIndex(([key]) => !ANSWERS.includes(answers[key]));
    if (step < 0) {
      if (user) step = hasQuestionnaire(user) ? 0 : QUESTIONS.length;
      else step = QUESTIONS.length + 1;
    }
    const modalPromise = openModal(required ? '領養前準備評估' : '領養準備度自評', ({ content, bar, close, finish, lock }) => {
      if (!required) bar.append(button('稍後再填', () => finish(), 'wfa-button-clear'));
      close.textContent = required ? '‹ 返回檔案' : '‹ 返回';
      const error = el('p', 'wfa-message');
      error.setAttribute('role', 'alert');
      let busy = false;

      // Keep the progress track mounted when the question changes. A quick
      // advance must not restart the fill animation or lose the latest answer.
      const headRow = el('div', 'wfa-quiz-head');
      const stepBadge = el('span', 'wfa-step-badge');
      const label = el('span', 'wfa-progress-label');
      headRow.append(stepBadge, label);
      const track = el('div', 'wfh-progress-track wfa-quiz-track');
      const progress = el('progress', 'wfa-progress');
      progress.max = QUESTIONS.length;
      progress.setAttribute('aria-label', '準備問卷完成進度');
      track.append(progress);
      const stage = el('div', 'wfa-quiz-stage');
      let previousStep = step;

      const updateProgress = () => {
        const answered = QUESTIONS.filter(([name]) => ANSWERS.includes(answers[name])).length;
        progress.value = answered;
        track.style.setProperty('--progress', answered / QUESTIONS.length);
        label.textContent = step === QUESTIONS.length
          ? `已完成 ${answered} 項準備題` : `已完成 ${answered} / ${QUESTIONS.length} 項`;
      };

      const render = (moveFocus = false) => {
        const choosingPreferences = step === QUESTIONS.length;
        const showingGuestResult = !user && step === QUESTIONS.length + 1;
        const direction = step < previousStep ? 'back' : 'next';
        previousStep = step;

        if (showingGuestResult) {
          const payload = buildPayload(answers);
          quizDraft = { ...payload };
          const score = readiness({ answers: payload }) ?? 0;
          const summaryText =
            score >= 80
              ? '你的領養準備相當充分，可前往探索，了解心儀動物的需要。'
              : score >= 50
                ? '大部分照顧條件已有規劃，建議再核對尚在考慮中的細節。'
                : '建議先閱讀首頁「領養前必讀」，做好居家與預算準備再申請。';

          const resultCard = el('div', 'wfa-result-card');
          const resultTitle = el('p', 'wfa-result-kicker', '領養準備度自評完成');
          resultTitle.insertAdjacentHTML('afterbegin', SVGS.paw);
          resultTitle.tabIndex = -1;
          const scoreNode = el('p', 'wfa-result-score', `${score}%`);
          const summaryNode = el('p', 'wfa-result-summary', summaryText);
          const prefWrap = el('div', 'wfa-result-prefs');
          for (const [key] of PREFERENCES) {
            const text = preferenceLabel(key, payload[key]);
            if (text) prefWrap.append(el('span', 'wfa-result-chip', text));
          }
          resultCard.append(resultTitle, scoreNode, summaryNode, prefWrap);

          const savePrompt = el('p', 'wfa-intro', '你可以直接前往探索，也可以登入保存這次的自評分數和偏好。');
          const resultActions = el('div', 'wfa-result-actions');
          const loginSave = button(
            '登入以保存自評結果',
            () => finish({ saveAfterLogin: true, payload }),
            'wfa-button-main',
          );
          const subActions = el('div', 'wfa-button-grid');
          subActions.append(
            button('修改答案', () => {
              step = 0;
              render(true);
            }),
            exploreButton(payload, finish),
          );
          resultActions.append(loginSave, subActions);
          content.replaceChildren(resultCard, savePrompt, error, resultActions);
          if (moveFocus) resultTitle.focus();
          return;
        }

        if (stage.parentNode !== content) content.replaceChildren(headRow, track, stage);
        stepBadge.textContent = choosingPreferences ? '偏好設定' : `0${step + 1} / 0${QUESTIONS.length}`;
        updateProgress();

        const actions = el('div', 'wfa-button-grid');
        const prev = button('上一題', () => {
          step--;
          render(true);
        });
        prev.disabled = step === 0;
        const next = button(
          choosingPreferences
            ? user
              ? '完成並儲存'
              : '查看評估結果'
            : step === QUESTIONS.length - 1
              ? '下一步：領養偏好'
              : '下一題',
          advance,
          'wfa-button-main',
        );
        actions.append(prev, next);

        function showStep(title, ...fields) {
          const page = el('div', 'wfa-quiz-step');
          if (moveFocus) page.dataset.direction = direction;
          title.tabIndex = -1;
          page.append(title, ...fields);
          stage.replaceChildren(page, error, actions);
          if (moveFocus) title.focus();
        }

        if (choosingPreferences) {
          const question = el('h2', 'wfa-title', '你想遇見怎樣的動物？');
          const preferences = el('div', 'wfa-preferences');
          for (const [key, title, options] of PREFERENCES) {
            const row = el('label', 'wfa-label', title);
            const control = el('select', 'wfa-field');
            for (const [value, name] of options) {
              const option = el('option', '', name);
              option.value = value;
              control.append(option);
            }
            control.value = options.some(([value]) => value === answers[key]) ? answers[key] : 'either';
            answers[key] = control.value;
            control.addEventListener('change', () => {
              answers[key] = control.value;
              quizDraft = { ...answers };
            });
            row.append(control);
            preferences.append(row);
          }
          const tip = el(
            'p',
            'wfa-intro',
            '完成後可依所選物種前往探索，體型偏好會記在自評中。',
          );
          showStep(question, tip, preferences);
          return;
        }

        const [key, title, tip, options] = QUESTIONS[step];
        const question = el('h2', 'wfa-title', title);
        const choices = el('fieldset', 'wfa-choices');
        choices.setAttribute('aria-label', title);
        next.disabled = !ANSWERS.includes(answers[key]);

        for (const [index, text] of options.entries()) {
          const row = el('label', 'wfa-option');
          const input = el('input');
          input.type = 'radio';
          input.name = `wfa-question-${key}`;
          input.value = ANSWERS[index];
          input.checked = answers[key] === input.value;
          input.addEventListener('change', () => {
            answers[key] = input.value;
            quizDraft = { ...answers };
            updateProgress();
            next.disabled = false;
            error.textContent = '';
          });
          row.append(input, el('span', '', text));
          choices.append(row);
        }
        showStep(question, ...(tip ? [el('p', 'wfa-intro', tip)] : []), choices);
      };

      async function advance() {
        if (busy) return;
        error.textContent = '';
        if (step < QUESTIONS.length) {
          if (!ANSWERS.includes(answers[QUESTIONS[step][0]])) return;
          step++;
          render(true);
          return;
        }
        const incomplete = QUESTIONS.findIndex(([key]) => !ANSWERS.includes(answers[key]));
        if (incomplete >= 0) {
          step = incomplete;
          render(true);
          error.textContent = '請填完餘下題目。';
          return;
        }
        const payload = buildPayload(answers);
        quizDraft = { ...payload };
        if (!user) {
          step = QUESTIONS.length + 1;
          render(true);
          return;
        }
        busy = true;
        lock(true);
        let complete;
        try {
          complete = await saveQuestionnairePayload(payload);
        } catch (issue) {
          error.textContent = describeError(issue, '暫時無法儲存問卷，請稍後再試。');
        } finally {
          busy = false;
          lock(false);
        }
        if (complete) finish(complete);
      }

      render();
    });

    quizRequest = modalPromise
      .finally(() => {
        quizRequest = null;
        // Saved results have already been rendered by setUser().
        if (!user) renderAccount();
      })
      .then(async outcome => {
        if (!outcome?.saveAfterLogin) return outcome;
        const loggedIn = await openLogin({
          reason: '保存自評結果',
          onboarding: false,
          allowGuest: false,
        });
        if (!loggedIn) return null;
        try {
          return await saveQuestionnairePayload(outcome.payload);
        } catch (failure) {
          return openModal('儲存自評結果', ({ content, lock, finish }) => {
            const error = el('p', 'wfa-message', describeError(failure, '結果尚未儲存，請再試一次。'));
            error.setAttribute('role', 'alert');
            const retry = button('重新儲存', async () => {
              lock(true);
              let saved;
              try {
                saved = await saveQuestionnairePayload(outcome.payload);
              } catch (issue) {
                error.textContent = describeError(issue, '結果尚未儲存，請再試一次。');
              } finally {
                lock(false);
              }
              if (saved) finish(saved);
            }, 'wfa-button-main');
            content.append(el('h2', 'wfa-title', '自評結果尚未儲存'), error, retry);
          });
        }
      });
    return quizRequest;
  }

  async function requireQuestionnaire() {
    const active = await requireUser('申請領養');
    if (!active) return null;
    if (hasQuestionnaire(active)) return active;
    if (readiness({ answers: quizDraft }) !== null) {
      try {
        return await saveQuestionnairePayload(buildPayload(quizDraft));
      } catch {
        // Fall back to interactive questionnaire if saving draft fails
      }
    }
    return openQuestionnaire({ required: true });
  }

  async function logout() {
    const result = await api.post('/api/auth/logout', {});
    setUser(result.user);
    navigate?.('home');
    return openLogin();
  }

  function renderAccount() {
    if (!accountView) return;
    installStyle();

    const stack = el('div', 'wfa-profile-stack');
    const profileCard = el('section', 'user-profile-card');
    const topRow = el('div', 'profile-top-row');
    const avatar = el('div', 'user-avatar');

    if (!user) {
      avatar.innerHTML = SVGS.paw;
      const identity = el('div', 'profile-identity');
      identity.append(el('h2', '', '訪客'));
      const loc = el('p', 'profile-meta');
      const pinWrap = el('span');
      pinWrap.innerHTML = SVGS.pin;
      loc.append(pinWrap.firstElementChild, el('span', '', '登入以保存收藏與自評結果'));
      identity.append(loc);

      const loginBtn = button('登入', () => openLogin(), 'wfa-button-main');
      topRow.append(avatar, identity, loginBtn);
      profileCard.append(topRow);

      const draftScore = readiness({ answers: quizDraft });
      const archiveBtn = el('button', 'match-archive-card');
      archiveBtn.type = 'button';
      archiveBtn.addEventListener('click', () => openQuestionnaire());
      const iconBox = el('span', 'match-archive-icon');
      iconBox.innerHTML = SVGS.heart;
      const copyBox = el('span', 'match-archive-copy');
      copyBox.append(
        el('strong', '', draftScore !== null ? `領養準備度自評 · ${draftScore}%` : '領養準備度自評'),
        el('p', '', draftScore !== null ? '已完成，可查看或登入保存' : '免登入填寫 6 題照顧評估'),
      );
      const ctaSpan = el('span', 'match-archive-cta');
      const arrowWrap = el('span');
      arrowWrap.innerHTML = SVGS.arrow;
      ctaSpan.append(el('span', '', draftScore !== null ? '查看' : '開始'), arrowWrap.firstElementChild);
      archiveBtn.append(iconBox, copyBox, ctaSpan);

      stack.append(profileCard, archiveBtn);
      if (draftScore !== null) stack.append(exploreButton(quizDraft));
      accountView.replaceChildren(stack);
      logoutView?.replaceChildren();
      return;
    }

    const display = user.displayName || '我的帳戶';
    const initial = display.trim().slice(0, 1).toUpperCase();
    avatar.textContent = initial || '家';

    const identity = el('div', 'profile-identity');
    identity.append(el('h2', '', display));
    identity.append(el('p', 'profile-meta', userLabel(user.provider)));

    topRow.append(avatar, identity);
    profileCard.append(topRow);

    const score = readiness(user.questionnaire);
    const favCount = Array.isArray(user.favorites) ? user.favorites.length : 0;

    const statsRow = el('div', 'profile-stats');
    const savedStat = el('a', 'profile-stat-item');
    savedStat.href = '#saved';
    savedStat.append(el('strong', '', favCount.toLocaleString('zh-HK')), el('span', '', '收藏'));
    const readinessStat = el('div', 'profile-stat-item');
    readinessStat.append(el('strong', '', score === null ? '待測' : `${score}%`), el('span', '', '準備度'));
    statsRow.append(savedStat, readinessStat);
    profileCard.append(statsRow);

    const archiveBtn = el('button', 'match-archive-card');
    archiveBtn.type = 'button';
    archiveBtn.addEventListener('click', () => openQuestionnaire());
    const iconBox = el('span', 'match-archive-icon');
    iconBox.innerHTML = SVGS.heart;
    const copyBox = el('span', 'match-archive-copy');
    copyBox.append(
      el('strong', '', '領養準備度自評'),
      el('p', '', score === null ? '6 題檢視照顧準備' : '調整偏好與重新自評'),
    );
    const ctaSpan = el('span', score === null ? 'match-archive-cta is-primary' : 'match-archive-cta');
    const arrowWrap = el('span');
    arrowWrap.innerHTML = SVGS.arrow;
    ctaSpan.append(el('span', '', score === null ? '開始自評' : '更新'), arrowWrap.firstElementChild);
    archiveBtn.append(iconBox, copyBox, ctaSpan);

    stack.append(profileCard, archiveBtn);
    if (score !== null) stack.append(exploreButton(user.questionnaire.answers));

    const issue = el('p', 'wfa-message');
    issue.setAttribute('role', 'alert');
    const out = button(
      '退出登入',
      async () => {
        out.disabled = true;
        try {
          await logout();
        } catch (problem) {
          issue.textContent = describeError(problem, '暫時無法登出，請再試一次。');
          out.disabled = false;
        }
      },
      'wfa-button-clear wfa-logout',
    );

    if (logoutView) logoutView.replaceChildren(issue, out);
    else stack.append(issue, out);
    accountView.replaceChildren(stack);
  }

  return {
    load,
    setUser,
    getUser: () => user,
    requireUser,
    requireQuestionnaire,
    openLogin,
    openQuestionnaire,
    view(root, bottom = null) {
      accountView = root;
      logoutView = bottom;
      renderAccount();
    },
  };
}
