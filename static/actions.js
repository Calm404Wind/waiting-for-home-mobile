import { ASSET_QUERY, el as makeElement, ensureStylesheet } from './dom.js?v=43.3&rev=2';
import { ICONS } from './icons.js?v=43.3&rev=2';
import { dismissSheet } from './motion.js?v=43.3&rev=2';

let qrModulePromise = null;
function loadQrCode() {
  if (!qrModulePromise) {
    qrModulePromise = import(`./qr.js?${ASSET_QUERY}`)
      .then(mod => mod.default)
      .catch(error => {
        qrModulePromise = null;
        throw error;
      });
  }
  return qrModulePromise;
}

const SPECIES = { cat: '貓咪', dog: '狗狗', other: '其他動物' };
const HISTORY_KEY = 'waitingForHomePetAction';
const PREPARATION = [
  '已預留長期糧食、高齡牙科與突發醫療費',
  '已妥善安排外遊、出差期間的每日照護',
  '能包容掉毛抓咬，並調整地毯或易碎擺設',
  '已裝妥穩固窗網防護，並獲家人及業主同意',
];

let activeSheet;
let pendingApplication;
let sheetSequence = 0;

function button(text, variant, onClick) {
  const control = makeElement('button', `pet-action-button ${variant}`.trim(), text);
  control.type = 'button';
  control.addEventListener('click', onClick);
  return control;
}

function safeUrl(value, media = false) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = media ? new URL(value, location.origin) : new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    if (media && (url.origin !== location.origin || !url.pathname.startsWith('/media/'))) return null;
    return url.href;
  } catch {
    return null;
  }
}

function makeSheet(title) {
  ensureStylesheet('/static/actions.css', 'pet-action-styles').catch(() => {});
  const previousFocus = document.activeElement;
  activeSheet?.close();
  const dialog = makeElement('dialog', 'pet-action-sheet');
  let entry = `${Date.now()}-${++sheetSequence}`;
  try {
    const prior = history.state;
    const next = { ...prior, [HISTORY_KEY]: entry };
    if (prior?.[HISTORY_KEY]) history.replaceState(next, '');
    else history.pushState(next, '');
  } catch {
    entry = null;
  }
  let returning = false;
  const onPopState = event => {
    if (event.state?.[HISTORY_KEY] !== entry) dismissSheet(dialog);
  };
  function dismiss() {
    if (!entry || history.state?.[HISTORY_KEY] !== entry) {
      dismissSheet(dialog);
      return;
    }
    if (!returning) {
      returning = true;
      history.back();
    }
  }
  const heading = makeElement('h2', '', title);
  heading.id = 'pet-action-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  const close = makeElement('button', 'pet-action-dismiss', '×');
  close.type = 'button';
  close.setAttribute('aria-label', '關閉');
  close.autofocus = true;
  close.addEventListener('click', dismiss);
  const header = makeElement('header', 'pet-action-head');
  const body = makeElement('div', 'pet-action-body');
  header.append(heading, close);
  dialog.append(header, body);
  if (entry) window.addEventListener('popstate', onPopState);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismiss();
  });
  dialog.addEventListener(
    'close',
    () => {
      window.removeEventListener('popstate', onPopState);
      dialog.remove();
      if (activeSheet === dialog) {
        activeSheet = null;
        if (previousFocus?.isConnected) previousFocus.focus?.({ preventScroll: true });
      }
    },
    { once: true },
  );
  document.body.append(dialog);
  activeSheet = dialog;
  return { dialog, body, dismiss };
}

function qrCanvas(qrCode, url, cellSize = 5) {
  const matrix = qrCode(0, 'M');
  matrix.addData(url);
  matrix.make();
  const blocks = matrix.getModuleCount();
  const canvas = makeElement('canvas', 'pet-share-qr');
  canvas.width = (blocks + 8) * cellSize;
  canvas.height = canvas.width;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '掃描 QR Code 開啟動物檔案');
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#4a3b32';
  for (let y = 0; y < blocks; y += 1) {
    for (let x = 0; x < blocks; x += 1) {
      if (matrix.isDark(y, x)) {
        context.fillRect((x + 4) * cellSize, (y + 4) * cellSize, cellSize, cellSize);
      }
    }
  }
  return canvas;
}

async function copyUrl(url, feedback, manual) {
  try {
    await navigator.clipboard.writeText(url);
    manual.hidden = true;
    feedback.textContent = '已複製連結。';
  } catch {
    manual.value = url;
    manual.hidden = false;
    manual.focus();
    manual.select();
    feedback.textContent = '可手動複製下方連結。';
  }
}

function drawPhoto(context, photo, width, height) {
  if (!photo?.naturalWidth) return;
  const ratio = Math.max(width / photo.naturalWidth, height / photo.naturalHeight);
  const cropWidth = width / ratio;
  const cropHeight = height / ratio;
  context.drawImage(
    photo,
    (photo.naturalWidth - cropWidth) / 2,
    (photo.naturalHeight - cropHeight) / 2,
    cropWidth,
    cropHeight,
    0,
    0,
    width,
    height,
  );
}

async function savePoster({ name, facts, organisation, photo, code }, feedback) {
  try {
    if (photo && !photo.complete) await photo.decode().catch(() => {});
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    const photoHeight = photo?.complete && photo.naturalWidth ? 540 : 0;
    canvas.height = photoHeight + 330;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff3e0';
    context.fillRect(0, 0, canvas.width, canvas.height);
    if (photoHeight) drawPhoto(context, photo, canvas.width, photoHeight);
    context.drawImage(code, 624, photoHeight + 40, 240, 240);
    context.fillStyle = '#c8581d';
    context.font = '700 26px sans-serif';
    context.fillText('等一個家 · 動物專屬資料卡', 36, photoHeight + 66, 560);
    context.fillStyle = '#4a3b32';
    context.font = '900 54px sans-serif';
    context.fillText(name, 36, photoHeight + 140, 560);
    context.fillStyle = '#766255';
    context.font = '600 32px sans-serif';
    if (facts) context.fillText(facts, 36, photoHeight + 202, 560);
    if (organisation) context.fillText(organisation, 36, photoHeight + 254, 560);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('poster export');
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    const filename = name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 50) || '動物';
    anchor.download = `等一個家-${filename}.png`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    feedback.textContent = '已開始下載海報。';
  } catch {
    feedback.textContent = '暫時無法儲存海報，你仍可複製下方檔案連結。';
  }
}

let pendingShare = false;
export async function openShare(item) {
  if (typeof item?.id !== 'string' || !/^listing_[\w-]{1,200}$/.test(item.id)) return false;
  if (pendingShare) return false;
  pendingShare = true;
  let qrCode;
  try {
    qrCode = await loadQrCode();
  } finally {
    pendingShare = false;
  }
  const demoUrl = new URL('/', location.origin);
  demoUrl.searchParams.set('animal', item.id);
  const name = item.name || '名稱未公佈';
  const facts = [SPECIES[item.species], item.age_label, item.breed].filter(Boolean).join(' · ');
  const agency = item.organisation || '';
  const original = safeUrl(item.source_url) || safeUrl(item.official_action_url);
  const imageUrl =
    safeUrl(item.photo_url, true) || (item.photos || []).map(p => safeUrl(p.url, true)).find(Boolean);
  const onThisDevice = /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(location.hostname);
  const code = qrCanvas(qrCode, onThisDevice && original ? original : demoUrl.href);

  const { dialog, body } = makeSheet('分享資料卡');
  const poster = makeElement('div', 'pet-share-poster');

  const brand = makeElement('p', 'poster-brand-row');
  const pawHolder = makeElement('span');
  pawHolder.innerHTML = ICONS.paw;
  brand.append(pawHolder.firstElementChild, document.createTextNode('等一個家'));
  poster.append(brand);

  const photoWrap = makeElement('div', 'pet-share-photo-wrap');
  const fallbackPaw = makeElement('span');
  fallbackPaw.innerHTML = ICONS.paw;
  photoWrap.append(fallbackPaw.firstElementChild);

  let photo;
  if (imageUrl) {
    photo = makeElement('img', 'pet-share-photo');
    photo.alt = `${name} 的機構照片`;
    photo.referrerPolicy = 'no-referrer';
    photo.decoding = 'async';
    photo.addEventListener('load', async () => {
      await photo.decode?.().catch(() => {});
      if (photo.isConnected && photo.naturalWidth) photo.classList.add('is-ready');
    }, { once: true });
    photo.addEventListener('error', () => {
      photo.hidden = true;
    }, { once: true });
    photo.src = imageUrl;
    photoWrap.append(photo);
  }
  poster.append(photoWrap);

  const details = makeElement('div', 'pet-share-details');
  const meta = makeElement('div', 'pet-share-meta');
  meta.append(makeElement('h3', '', name));
  for (const field of [facts, agency]) {
    if (field) meta.append(makeElement('p', '', field));
  }
  details.append(meta, code);
  poster.append(details);

  const actions = makeElement('div', 'pet-action-buttons');
  const feedback = makeElement('p', 'pet-action-feedback');
  feedback.setAttribute('role', 'status');
  const manual = makeElement('input', 'pet-share-fallback');
  manual.hidden = true;
  manual.readOnly = true;
  manual.setAttribute('aria-label', '可手動複製的連結');

  actions.append(
    button('複製連結', 'primary', () => copyUrl(demoUrl.href, feedback, manual)),
    button('下載海報', '', () => savePoster({ name, facts, organisation: agency, photo, code }, feedback)),
  );
  if (original) {
    actions.append(button('官網連結', '', () => copyUrl(original, feedback, manual)));
  }

  body.append(poster, actions, feedback, manual);
  dialog.showModal();
  return true;
}

function showChecklist(item, official) {
  const { dialog, body, dismiss } = makeSheet('申請前確認');
  const name = item.name || '這隻動物';
  body.append(makeElement('p', 'pet-action-note', `前往官網了解 ${name} 前，請確認：`));
  const progressWrap = makeElement('div', 'pet-apply-progress');
  const progress = makeElement('progress');
  progress.max = PREPARATION.length;
  progress.setAttribute('aria-label', '領養準備確認進度');
  const track = makeElement('div', 'wfh-progress-track');
  track.append(progress);
  const count = makeElement('span');
  count.setAttribute('aria-live', 'polite');
  progressWrap.append(track, count);
  body.append(progressWrap);

  const choices = PREPARATION.map(text => {
    const label = makeElement('label', 'pet-apply-check');
    const input = document.createElement('input');
    input.type = 'checkbox';
    const mark = makeElement('span', 'pet-apply-mark');
    mark.append(input);
    mark.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M4 10l4 4 8-8" pathLength="1"/></svg>');
    label.append(mark, makeElement('span', '', text));
    body.append(label);
    return input;
  });

  const confirm = button('確認並前往機構官網 ↗', 'primary wide', () => {
    if (confirm.disabled) return;
    const out = document.createElement('a');
    out.href = official;
    out.target = '_blank';
    out.rel = 'noopener noreferrer';
    out.click();
    dismiss();
  });
  confirm.insertAdjacentHTML('afterbegin', ICONS.paw);

  function update() {
    const completed = choices.filter(input => input.checked).length;
    progress.value = completed;
    track.style.setProperty('--progress', completed / PREPARATION.length);
    count.textContent = `${completed} / ${PREPARATION.length} 項已確認`;
    confirm.disabled = completed !== PREPARATION.length;
  }
  for (const choice of choices) choice.addEventListener('change', update);
  update();
  body.append(confirm);
  dialog.showModal();
  return true;
}

export async function startApplication(item, { requireUser, requireQuestionnaire } = {}) {
  const official = safeUrl(item?.official_action_url) || safeUrl(item?.source_url);
  if (!official || item?.in_current_catalogue === false || !['listed', 'foster_option'].includes(item?.status) || !requireUser || !requireQuestionnaire) {
    return false;
  }
  if (pendingApplication) return false;
  pendingApplication = true;
  try {
    if (!(await requireUser('申請領養'))) return false;
    if (!(await requireQuestionnaire())) return false;
    return showChecklist(item, official);
  } finally {
    pendingApplication = false;
  }
}
