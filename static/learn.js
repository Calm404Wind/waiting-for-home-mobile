import { dismissSheet, play } from './motion.js?v=43.0&rev=1';

const AFCD = 'https://www.pets.gov.hk/tc_chi/proper_care_of_pets/before_getting_a_pet.html';
const PROCESS = 'https://www.spca.org.hk/adoption/adoption-services/adoption-process/';
const CAT_CARE = 'https://www.pets.gov.hk/tc_chi/proper_care_of_pets/cats/proper-care.html';
const DOG_CARE = 'https://www.pets.gov.hk/tc_chi/proper_care_of_pets/dogs/proper_care.html';
const ADOPTION = 'https://pets.gov.hk/english/animal_health_and_welfare/adoption.html';

const ARTWORKS = {
  budget: `<svg viewBox="0 0 360 140" fill="none" aria-hidden="true">
    <circle cx="290" cy="28" r="64" fill="#FFF3E0" fill-opacity="0.45"/>
    <circle cx="64" cy="118" r="52" fill="#E07630" fill-opacity="0.16"/>
    <rect x="122" y="26" width="116" height="88" rx="22" fill="#FFFDF9" fill-opacity="0.92"/>
    <path d="M156 68c0-13.3 10.7-24 24-24s24 10.7 24 24" stroke="#D66A24" stroke-width="4" stroke-linecap="round"/>
    <ellipse cx="180" cy="80" rx="14" ry="11" fill="#F4A261"/>
    <circle cx="163" cy="64" r="5" fill="#E07630"/>
    <circle cx="197" cy="64" r="5" fill="#E07630"/>
    <circle cx="173" cy="54" r="4.5" fill="#E07630"/>
    <circle cx="187" cy="54" r="4.5" fill="#E07630"/>
  </svg>`,
  match: `<svg viewBox="0 0 360 140" fill="none" aria-hidden="true">
    <circle cx="72" cy="30" r="58" fill="#FFF3E0" fill-opacity="0.48"/>
    <circle cx="296" cy="114" r="56" fill="#C8581D" fill-opacity="0.14"/>
    <rect x="122" y="26" width="116" height="88" rx="22" fill="#FFFDF9" fill-opacity="0.92"/>
    <path d="M198.5 58.2c-4.7-4.8-12.3-4.8-17 0l-1.5 1.5-1.5-1.5c-4.7-4.8-12.3-4.8-17 0-5 5.1-5 13.3 0 18.4L180 95l18.5-18.4c5-5.1 5-13.3 0-18.4Z" fill="#FAD4B4" stroke="#C8581D" stroke-width="3.4" stroke-linejoin="round"/>
  </svg>`,
  home: `<svg viewBox="0 0 360 140" fill="none" aria-hidden="true">
    <circle cx="284" cy="34" r="60" fill="#FFF3E0" fill-opacity="0.46"/>
    <circle cx="68" cy="112" r="50" fill="#E07630" fill-opacity="0.16"/>
    <rect x="122" y="26" width="116" height="88" rx="22" fill="#FFFDF9" fill-opacity="0.92"/>
    <path d="M154 68 180 46l26 22" stroke="#C8581D" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M161 63v30h38V63" fill="#FDE8CF" stroke="#C8581D" stroke-width="3.2" stroke-linejoin="round"/>
    <rect x="174.5" y="74" width="11" height="19" rx="3" fill="#E07630"/>
  </svg>`,
};

const articles = [
  {
    kicker: '開支預算',
    art: 'budget',
    title: '養寵長期開支估算',
    summary: '日常糧食、定期疫苗與突發醫療儲備。',
    sections: [
      ['每月與年度固定開支', '預算飼料、日用品、每年體檢疫苗及外遊代照顧；同時確認機構領養費涵蓋的絕育或晶片項目。'],
      ['為中老年的醫療留一筆錢', '從受訪者 Bess 的領養經驗看，領養省下了購買費，照護預算仍要算到毛孩年老。在香港，中老年貓狗若需要洗牙、牙科手術或長期治療慢性病，一年的醫療開支可能達數萬港元。領養前可先向義工了解病歷，再預留醫療儲備。'],
    ],
    source: ['漁護署｜飼養寵物前須知 ↗', AFCD],
  },
  {
    kicker: '性格配對',
    art: 'match',
    title: '品種與年齡之外看甚麼？',
    summary: '從活動量、性格與家庭作息找到合拍夥伴。',
    sections: [
      ['品種與健康', '有些經人工選育的特徵會影響健康，例如摺耳貓較易出現骨骼及關節問題，短鼻犬也較易有呼吸道問題。本地混種唐狗和短毛家貓之中，有不少體格健壯的個體。選擇時可先問義工牠平日的活動量和已知病歷。'],
      ['預約見面與溝通作息', '親身相處時，留意牠會主動靠近，還是需要安靜的角落。告訴暫養家庭你每天能陪伴多久、家中有沒有其他寵物。這些細節比品種標籤更能看出彼此是否合拍。'],
    ],
    source: ['漁護署｜領養動物資訊 ↗', ADOPTION],
  },
  {
    kicker: '居家安全',
    art: 'home',
    title: '公契、家訪與防護須知',
    summary: '確認住處規定與門窗、散步準備，安心迎接貓狗新成員。',
    sections: [
      ['核對大廈公契與租約', '與家人談好照顧分工，並核對公契和租約是否允許飼養。機構可能會查閱住址證明或安排家訪，確認動物有穩定的住處，避免日後因住房限制而要再次搬家。'],
      ['家訪前後可以準備甚麼？', '按機構要求裝好穩固窗網。如果住村屋或有露台，先問清楚哪些範圍需要全封網，防止動物走失或墮樓。養狗也要備妥胸背帶和牽繩，有原住寵物就預留分隔空間。領養後按約定回傳進食、休息等生活近況，讓義工了解牠是否安全適應新家。'],
    ],
    source: ['愛護動物協會｜領養程序 ↗', PROCESS],
  },
];

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function source(title, url) {
  const anchor = node('a', title, 'learn-source');
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

function sheet(kickerText, title, render) {
  const dialog = node('dialog', '', 'learn-modal');
  const bar = node('header', '', 'learn-bar');
  const close = node('button', '‹ 返回', 'app-action app-action-soft');
  close.type = 'button';
  close.autofocus = true;
  close.onclick = () => dismissSheet(dialog);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismissSheet(dialog);
  });
  bar.append(node('strong', kickerText), close);
  const body = node('div', '', 'learn-body');
  const heading = node('h2', title);
  heading.id = 'learn-dialog-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  body.append(heading);
  render(body);
  dialog.append(bar, body);
  document.body.append(dialog);
  const before = document.activeElement;
  dialog.addEventListener(
    'close',
    () => {
      dialog.remove();
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    },
    { once: true },
  );
  dialog.showModal();
}

function openArticle(article) {
  sheet(article.kicker || '領養前閱讀', article.title, body => {
    for (const [heading, copy] of article.sections) {
      body.append(node('h3', heading), node('p', copy));
    }
    body.append(source(...article.source));
  });
}

let stopActiveCarousel = null;

export function mountArticles(root) {
  if (stopActiveCarousel) {
    stopActiveCarousel();
    stopActiveCarousel = null;
  }
  root.replaceChildren();
  if (!articles.length) return;

  const carousel = node('div', '', 'learn-carousel');
  carousel.setAttribute('role', 'region');
  carousel.setAttribute('aria-roledescription', '播片');
  carousel.setAttribute('aria-label', '領養前必讀輪播');

  const viewport = node('div', '', 'learn-viewport');
  const track = node('div', '', 'learn-track');

  let index = 0;
  let paused = false;
  let swiped = false;
  let gesture = null;
  let settling = null;
  // Keep the current slide centred between its two neighbours. Wrapping from
  // the last article to the first then travels one card, with no cloned links.
  track.style.transition = 'none';
  track.style.transform = 'translateX(-100%)';
  viewport.style.userSelect = 'none';

  const slides = articles.map((article, i) => {
    const slide = node('button', '', `learn-slide learn-slide-${article.art}`);
    slide.type = 'button';
    slide.setAttribute('aria-label', `${article.kicker}：${article.title}`);

    const art = node('div', '', 'article-art');
    art.innerHTML = ARTWORKS[article.art] || '';

    const body = node('div', '', 'learn-slide-body');
    const copy = node('div', '', 'learn-slide-copy');
    copy.append(
      node('span', article.kicker, 'article-kicker'),
      node('h3', article.title),
      node('p', article.summary),
    );
    const chevron = node('span', '›', 'learn-slide-chevron');
    chevron.setAttribute('aria-hidden', 'true');
    body.append(copy, chevron);

    slide.append(art, body);
    slide.addEventListener('click', event => {
      if (swiped && event.detail) {
        swiped = false;
        event.preventDefault();
        return;
      }
      openArticle(article);
    });
    slide.dataset.slideIndex = String(i);
    track.append(slide);
    return slide;
  });

  viewport.append(track);

  const controls = node('div', '', 'learn-controls');
  const dotsWrap = node('div', '', 'learn-dots');
  const dots = articles.map((article, i) => {
    const dotBtn = node('button', '', 'learn-dot-btn');
    dotBtn.type = 'button';
    dotBtn.setAttribute('aria-label', `切換至第 ${i + 1} 篇：${article.title}`);
    const pill = node('span', '', 'learn-dot-pill');
    pill.setAttribute('aria-hidden', 'true');
    dotBtn.append(pill);
    dotBtn.onclick = () => {
      goToSlide(i);
      restartTimer();
    };
    dotsWrap.append(dotBtn);
    return dotBtn;
  });

  const arrowsWrap = node('div', '', 'learn-arrows');
  const prevBtn = node('button', '‹', 'learn-arrow-btn');
  prevBtn.type = 'button';
  prevBtn.setAttribute('aria-label', '上一篇領養須知');
  prevBtn.onclick = () => {
    goToSlide(index - 1);
    restartTimer();
  };

  const nextBtn = node('button', '›', 'learn-arrow-btn');
  nextBtn.type = 'button';
  nextBtn.setAttribute('aria-label', '下一篇領養須知');
  nextBtn.onclick = () => {
    goToSlide(index + 1);
    restartTimer();
  };
  arrowsWrap.append(prevBtn, nextBtn);
  controls.append(dotsWrap, arrowsWrap);

  carousel.append(viewport, controls);
  root.append(carousel);

  function goToSlide(nextIndex, offset = 0) {
    const total = articles.length;
    const previous = index;
    index = ((nextIndex % total) + total) % total;
    const delta = previous === index ? 0 : (previous + 1) % total === index ? 1 : -1;
    settling?.cancel();
    track.style.transform = 'translateX(-100%)';
    slides.forEach((slide, i) => {
      const active = i === index;
      slide.style.order = (i - index + total + 1) % total;
      slide.inert = !active;
      slide.tabIndex = active ? 0 : -1;
      slide.setAttribute('aria-hidden', String(!active));
    });
    dots.forEach((dot, i) => {
      const active = i === index;
      dot.classList.toggle('is-active', active);
      if (active) dot.setAttribute('aria-current', 'true');
      else dot.removeAttribute('aria-current');
    });
    if (delta || offset) {
      settling = play(track, [
        { transform: `translateX(calc(${(delta - 1) * 100}% + ${offset}px))` },
        { transform: 'translateX(-100%)' },
      ], { duration: 320 });
    }
  }

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let timerId = 0;

  function canAutoPlay() {
    if (gesture || paused || reducedMotion.matches || document.hidden) return false;
    const homeScreen = document.getElementById('home');
    if (homeScreen && homeScreen.hidden) return false;
    if (document.querySelector('dialog[open]')) return false;
    return true;
  }

  function restartTimer() {
    if (timerId) clearInterval(timerId);
    timerId = window.setInterval(() => {
      if (canAutoPlay()) goToSlide(index + 1);
    }, 3800);
  }

  viewport.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, width: viewport.clientWidth, offset: 0 };
    swiped = false;
  });

  viewport.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    if (!swiped) {
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(event.clientY - gesture.y) * 1.2) return;
      swiped = true;
      viewport.setPointerCapture(event.pointerId);
      settling?.cancel();
    }
    gesture.offset = Math.max(-gesture.width, Math.min(gesture.width, dx));
    track.style.transform = `translateX(calc(-100% + ${gesture.offset}px))`;
  });

  function endGesture(event) {
    if (gesture?.id !== event.pointerId) return;
    const { offset } = gesture;
    gesture = null;
    if (!swiped) return;
    const advance = event.type === 'pointerup' && Math.abs(offset) > 36;
    goToSlide(advance ? index - Math.sign(offset) : index, offset);
    restartTimer();
  }
  viewport.addEventListener('pointerup', endGesture);
  viewport.addEventListener('pointercancel', endGesture);
  viewport.addEventListener('lostpointercapture', event => {
    if (event.target === viewport) endGesture(event);
  });
  viewport.addEventListener('pointerleave', event => { if (!swiped) endGesture(event); });

  carousel.addEventListener('mouseenter', () => { paused = true; });
  carousel.addEventListener('mouseleave', () => { paused = false; });
  carousel.addEventListener('focusin', () => { paused = true; });
  carousel.addEventListener('focusout', event => {
    if (!carousel.contains(event.relatedTarget)) paused = false;
  });

  goToSlide(0);
  restartTimer();

  stopActiveCarousel = () => {
    if (timerId) clearInterval(timerId);
    settling?.cancel();
  };
}

export function openGuide() {
  sheet('領養流程', '四步完成領養', body => {
    const stepsWrap = node('div', '', 'process-steps');
    const steps = [
      ['01', '確認住處與共識', '查閱公契或租約，與家人確認照顧分工與預算。'],
      ['02', '篩選公開名錄', '滑動瀏覽貓狗檔案，核對官網連結與觀察紀錄。'],
      ['03', '預約見面與家訪', '與義工見面前先核對公契或租約，確認住處能養寵。家訪時一起檢查窗網是否穩固，村屋或露台按機構要求全封網，防止走失或墮樓。約好回家後如何回傳生活近況，讓義工跟進適應情況。'],
      ['04', '辦理手續回家', '完成審核後接回新成員，預留首兩週安靜適應。'],
    ];
    for (const [num, title, copy] of steps) {
      const card = node('article', '', 'process-step-card');
      const badge = node('span', num, 'process-step-num');
      const content = node('div');
      content.append(node('h3', title), node('p', copy));
      card.append(badge, content);
      stepsWrap.append(card);
    }
    body.append(
      stepsWrap,
      source('機構領養程序示例 ↗', PROCESS),
      source('貓隻照顧指南 ↗', CAT_CARE),
      source('狗隻照顧指南 ↗', DOG_CARE),
    );
  });
}
