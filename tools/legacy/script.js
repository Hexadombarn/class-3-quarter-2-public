(function () {
  'use strict';

  const DATA = window.CLASS_DATA;
  if (!DATA || !Array.isArray(DATA.students) || !Array.isArray(DATA.subjects)) {
    console.error('Не удалось загрузить данные класса: window.CLASS_DATA отсутствует.');
    return;
  }

  const ACTIVE = DATA.subjects.filter(function (subject) {
    return subject.active;
  });

  const nf1 = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const nf0 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function mean(values) {
    const clean = values.filter(function (value) {
      return value != null && Number.isFinite(value);
    });
    if (!clean.length) return null;
    return clean.reduce(function (sum, value) { return sum + value; }, 0) / clean.length;
  }

  function fmt1(value) {
    return value == null || !Number.isFinite(value) ? '—' : nf1.format(value);
  }

  function fmt0(value) {
    return value == null || !Number.isFinite(value) ? '—' : nf0.format(value);
  }

  function fmtDelta(value) {
    if (value == null || !Number.isFinite(value)) return '—';
    if (Math.abs(value) < 0.05) return '0,0';
    return (value > 0 ? '+' : '−') + nf1.format(Math.abs(value));
  }

  function deltaClass(value) {
    if (value == null || Math.abs(value) < 0.05) return 'delta--flat';
    return value > 0 ? 'delta--up' : 'delta--down';
  }

  function valueTone(value) {
    if (value == null || Math.abs(value) < 0.05) return 'flat';
    return value > 0 ? 'up' : 'down';
  }

  function scoreClass(value) {
    if (value == null) return 'score--empty';
    if (value >= 90) return 'score--high';
    if (value >= 80) return 'score--good';
    if (value >= 70) return 'score--mid';
    if (value >= 60) return 'score--low';
    return 'score--critical';
  }

  function hueFor(value) {
    return Math.round(5 + clamp((value - 60) / 40, 0, 1) * 155);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      }[character];
    });
  }

  function normalize(value) {
    return String(value).toLowerCase().replace(/ё/g, 'е').trim();
  }

  function initials(name) {
    const parts = String(name).trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  const ICONS = {
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19V9M10 19V5M16 19v-7M22 19V3"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/></svg>',
    trend: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 17 6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg>',
  };

  const students = DATA.students.map(function (raw, index) {
    const scores = {};
    DATA.subjects.forEach(function (subject) {
      const source = raw.scores && raw.scores[subject.key] ? raw.scores[subject.key] : {};
      scores[subject.key] = {
        year: source.year == null ? null : source.year,
        i: source.i == null ? null : source.i,
        ii: source.ii == null ? null : source.ii,
      };
    });

    const valuesII = ACTIVE.map(function (subject) { return scores[subject.key].ii; }).filter(function (value) { return value != null; });
    const valuesI = ACTIVE.map(function (subject) { return scores[subject.key].i; }).filter(function (value) { return value != null; });
    const overallII = raw.overall && raw.overall.ii != null ? raw.overall.ii : mean(valuesII);
    const overallI = raw.overall && raw.overall.i != null ? raw.overall.i : mean(valuesI);
    const delta = overallII != null && overallI != null ? overallII - overallI : null;

    return {
      index: index,
      name: raw.name,
      overallII: overallII,
      overallI: overallI,
      delta: delta,
      scores: scores,
      available: valuesII.length,
    };
  });

  const ranked = students.slice().sort(function (a, b) { return b.overallII - a.overallII; });
  ranked.forEach(function (student, index) {
    student.rank = index + 1;
  });

  const classAvgII = mean(students.map(function (student) { return student.overallII; }));
  const classAvgI = mean(students.map(function (student) { return student.overallI; }));
  const classDelta = classAvgII != null && classAvgI != null ? classAvgII - classAvgI : null;

  const subjectStats = ACTIVE.map(function (subject) {
    const valuesII = students.map(function (student) { return student.scores[subject.key].ii; }).filter(function (value) { return value != null; });
    const valuesI = students.map(function (student) { return student.scores[subject.key].i; }).filter(function (value) { return value != null; });
    const avgII = mean(valuesII);
    const avgI = mean(valuesI);
    return {
      key: subject.key,
      name: subject.name,
      short: subject.short,
      max: subject.max,
      avgII: avgII,
      avgI: avgI,
      delta: avgII != null && avgI != null ? avgII - avgI : null,
      count: valuesII.length,
    };
  });

  const subjectLeader = subjectStats.reduce(function (best, subject) {
    return subject.avgII > best.avgII ? subject : best;
  }, subjectStats[0]);

  const topStudent = ranked[0];
  const topGrowth = students.slice().sort(function (a, b) { return b.delta - a.delta; })[0];

  const state = {
    query: '',
    sortKey: 'overall',
    sortDir: 'desc',
    subjectSort: 'score',
    lastFocused: null,
  };

  const dialog = $('#student-dialog');
  const drawerContent = $('#drawer-content');

  function renderHero() {
    $('#hero-average').textContent = fmt1(classAvgII);
    const delta = $('#hero-delta');
    delta.className = 'delta ' + deltaClass(classDelta);
    delta.textContent = fmtDelta(classDelta);
    delta.title = 'К I четверти: ' + fmt1(classAvgI) + ' → ' + fmt1(classAvgII);
    $('#hero-note').textContent = 'II четверть · ' + students.length + ' учеников · ' + ACTIVE.length + ' предметов';
  }

  function renderClassMap() {
    const map = $('#class-map');
    map.innerHTML = ranked.map(function (student) {
      return '<button type="button" class="face" style="--hue: ' + hueFor(student.overallII) + '" data-student="' + student.index + '" ' +
        'title="' + escapeHtml(student.name) + ' · ' + fmt1(student.overallII) + '" ' +
        'aria-label="Открыть карточку: ' + escapeHtml(student.name) + ', рейтинг ' + fmt1(student.overallII) + '">' +
        escapeHtml(initials(student.name)) +
        '</button>';
    }).join('');
  }

  function kpiCard(item) {
    return '<article class="kpi kpi--' + item.tone + '">' +
      '<span class="kpi__icon" aria-hidden="true">' + item.icon + '</span>' +
      '<p class="kpi__label">' + item.label + '</p>' +
      '<p class="kpi__value">' + item.value + '</p>' +
      '<p class="kpi__sub">' + item.sub + '</p>' +
      '</article>';
  }

  function renderKpis() {
    const items = [
      {
        tone: 'primary',
        icon: ICONS.chart,
        label: 'Средний рейтинг',
        value: fmt1(classAvgII),
        sub: '<span class="delta ' + deltaClass(classDelta) + '">' + fmtDelta(classDelta) + '</span><span>к I четверти</span>',
      },
      {
        tone: 'accent',
        icon: ICONS.users,
        label: 'Учеников в классе',
        value: String(students.length),
        sub: '<span>у всех есть итоговый рейтинг</span>',
      },
      {
        tone: 'primary',
        icon: ICONS.book,
        label: 'Предметов с оценками',
        value: String(ACTIVE.length),
        sub: '<span>за II четверть</span>',
      },
      {
        tone: 'success',
        icon: ICONS.trend,
        label: 'Самый большой рост',
        value: fmtDelta(topGrowth.delta),
        sub: '<strong>' + escapeHtml(topGrowth.name) + '</strong><span>' + fmt1(topGrowth.overallI) + ' → ' + fmt1(topGrowth.overallII) + '</span>',
      },
    ];

    $('#kpi-grid').innerHTML = items.map(kpiCard).join('');
  }

  function renderSubjects() {
    const sorted = subjectStats.slice().sort(function (a, b) {
      if (state.subjectSort === 'name') return a.name.localeCompare(b.name, 'ru');
      return b.avgII - a.avgII;
    });

    $('#subject-bars').innerHTML = sorted.map(function (subject) {
      const pctII = clamp((subject.avgII / 120) * 100, 0, 100);
      const pctI = subject.avgI == null ? 0 : clamp((subject.avgI / 120) * 100, 0, 100);
      return '<div class="subject-row">' +
        '<div class="subject-row__name">' + escapeHtml(subject.name) +
          '<span class="subject-row__count">' + subject.count + ' уч.</span>' +
        '</div>' +
        '<div class="subject-row__track" role="img" aria-label="' + escapeHtml(subject.name) + ': I четверть ' + fmt1(subject.avgI) + ', II четверть ' + fmt1(subject.avgII) + '">' +
          (subject.avgI == null ? '' : '<span class="marker marker--i" style="left: ' + pctI + '%" title="I четверть: ' + fmt1(subject.avgI) + '"></span>') +
          '<span class="bar bar--ii" style="width: ' + pctII + '%"></span>' +
        '</div>' +
        '<div class="subject-row__value">' +
          '<strong>' + fmt1(subject.avgII) + '</strong>' +
          '<span class="delta ' + deltaClass(subject.delta) + '">' + fmtDelta(subject.delta) + '</span>' +
        '</div>' +
        '</div>';
    }).join('');

    $('#subject-leader').textContent = 'Лидер по среднему баллу — ' + subjectLeader.name + ': ' + fmt1(subjectLeader.avgII);
  }

  function ariaSort(key) {
    if (state.sortKey !== key) return 'none';
    return state.sortDir === 'asc' ? 'ascending' : 'descending';
  }

  function renderTableHead() {
    const cells = [
      '<th scope="col">№</th>',
      '<th scope="col" aria-sort="' + ariaSort('name') + '"><button type="button" class="th-sort" data-sort-key="name">Ученик</button></th>',
      '<th scope="col" aria-sort="' + ariaSort('overall') + '"><button type="button" class="th-sort" data-sort-key="overall">Рейтинг</button></th>',
    ];

    ACTIVE.forEach(function (subject) {
      cells.push('<th scope="col" aria-sort="' + ariaSort(subject.key) + '">' +
        '<button type="button" class="th-sort" data-sort-key="' + subject.key + '" title="' + escapeHtml(subject.name) + '">' +
        escapeHtml(subject.short) +
        '</button></th>');
    });

    $('#grades-head').innerHTML = cells.join('');
  }

  function sortValue(student, key) {
    if (key === 'name') return student.name;
    if (key === 'overall') return student.overallII;
    return student.scores[key] ? student.scores[key].ii : null;
  }

  function renderTableBody() {
    const query = normalize(state.query);
    const filtered = students.filter(function (student) {
      return normalize(student.name).indexOf(query) !== -1;
    });

    const sorted = filtered.slice().sort(function (a, b) {
      const aValue = sortValue(a, state.sortKey);
      const bValue = sortValue(b, state.sortKey);

      if (aValue == null && bValue == null) return a.name.localeCompare(b.name, 'ru');
      if (aValue == null) return 1;
      if (bValue == null) return -1;

      if (typeof aValue === 'string') {
        return aValue.localeCompare(bValue, 'ru') * (state.sortDir === 'asc' ? 1 : -1);
      }

      return (aValue - bValue) * (state.sortDir === 'asc' ? 1 : -1);
    });

    const tbody = $('#grades-body');

    if (!sorted.length) {
      tbody.innerHTML = '<tr><td class="empty-row" colspan="' + (ACTIVE.length + 3) + '">Никого не нашли. Попробуйте другое имя.</td></tr>';
    } else {
      tbody.innerHTML = sorted.map(function (student) {
        const cells = ACTIVE.map(function (subject) {
          const score = student.scores[subject.key];
          const value = score.ii;
          const delta = value != null && score.i != null ? value - score.i : null;
          const title = value == null
            ? subject.name + ': нет оценки за II четверть'
            : subject.name + ' · II четверть: ' + fmt1(value) + ' · I четверть: ' + fmt1(score.i) + ' · изменение: ' + fmtDelta(delta);
          return '<td class="score ' + scoreClass(value) + '" title="' + escapeHtml(title) + '">' +
            (value == null ? '—' : fmt0(value)) +
            '</td>';
        }).join('');

        return '<tr data-student="' + student.index + '">' +
          '<td class="cell-rank">' + student.rank + '</td>' +
          '<td><button type="button" class="student-link" data-student="' + student.index + '">' + escapeHtml(student.name) + '</button></td>' +
          '<td class="cell-overall">' +
            '<span class="overall-value">' + fmt1(student.overallII) + '</span>' +
            '<span class="delta ' + deltaClass(student.delta) + ' overall-delta">' + fmtDelta(student.delta) + '</span>' +
          '</td>' +
          cells +
          '</tr>';
      }).join('');
    }

    $('#visible-count').textContent = 'Показано ' + sorted.length + ' из ' + students.length;
  }

  function renderTable() {
    renderTableHead();
    renderTableBody();
  }

  function renderInsights() {
    const items = [
      {
        tone: 'primary',
        label: 'Лидер по рейтингу',
        value: fmt1(topStudent.overallII),
        name: topStudent.name,
        note: 'I четверть: ' + fmt1(topStudent.overallI) + ' · ' + fmtDelta(topStudent.delta),
      },
      {
        tone: 'success',
        label: 'Самый большой рост',
        value: fmtDelta(topGrowth.delta),
        name: topGrowth.name,
        note: fmt1(topGrowth.overallI) + ' → ' + fmt1(topGrowth.overallII),
      },
      {
        tone: 'accent',
        label: 'Средний балл класса',
        value: fmt1(classAvgII),
        name: 'Весь класс',
        note: fmtDelta(classDelta) + ' к I четверти',
      },
    ];

    $('#insight-grid').innerHTML = items.map(function (item) {
      return '<article class="insight-card insight-card--' + item.tone + '">' +
        '<span class="insight-card__label">' + item.label + '</span>' +
        '<strong class="insight-card__value">' + item.value + '</strong>' +
        '<span class="insight-card__name">' + escapeHtml(item.name) + '</span>' +
        '<p class="insight-card__note">' + item.note + '</p>' +
        '</article>';
    }).join('');
  }

  function renderDynamics() {
    const sorted = students.slice().sort(function (a, b) { return b.overallII - a.overallII; });

    $('#dynamics-chart').innerHTML = sorted.map(function (student) {
      const posI = clamp(((student.overallI - 60) / 40) * 100, 0, 100);
      const posII = clamp(((student.overallII - 60) / 40) * 100, 0, 100);
      const start = Math.min(posI, posII);
      const width = Math.abs(posII - posI);
      const tone = student.delta > 0.05 ? 'var(--success)' : student.delta < -0.05 ? 'var(--warning)' : 'var(--muted)';

      return '<div class="dumbbell__row" title="' + escapeHtml(student.name) + ': I четверть ' + fmt1(student.overallI) + ', II четверть ' + fmt1(student.overallII) + '">' +
        '<span class="dumbbell__name">' + escapeHtml(student.name) + '</span>' +
        '<span class="dumbbell__track">' +
          '<span class="dumbbell__line" style="left: ' + start + '%; width: ' + width + '%; --line: ' + tone + '"></span>' +
          '<span class="dumbbell__dot dumbbell__dot--i" style="left: ' + posI + '%" title="I четверть: ' + fmt1(student.overallI) + '"></span>' +
          '<span class="dumbbell__dot dumbbell__dot--ii" style="left: ' + posII + '%; --line: ' + tone + '" title="II четверть: ' + fmt1(student.overallII) + '"></span>' +
        '</span>' +
        '<span class="dumbbell__delta delta ' + deltaClass(student.delta) + '">' + fmtDelta(student.delta) + '</span>' +
        '</div>';
    }).join('');
  }

  function chip(name, text, className) {
    return '<span class="chip ' + className + '">' + escapeHtml(name) + ' · ' + text + '</span>';
  }

  function renderStudentCard(student) {
    const entries = ACTIVE.map(function (subject) {
      const score = student.scores[subject.key];
      const stat = subjectStats.find(function (item) { return item.key === subject.key; });
      return {
        key: subject.key,
        name: subject.name,
        i: score.i,
        ii: score.ii,
        delta: score.ii != null && score.i != null ? score.ii - score.i : null,
        classAvg: stat ? stat.avgII : null,
      };
    });

    const withScores = entries.filter(function (entry) { return entry.ii != null; });
    const strengths = withScores.slice().sort(function (a, b) { return b.ii - a.ii; }).slice(0, 3);
    const weaknesses = withScores.slice().sort(function (a, b) { return a.ii - b.ii; }).slice(0, 3);
    const growth = withScores.filter(function (entry) { return entry.delta != null && entry.delta > 0.05; })
      .sort(function (a, b) { return b.delta - a.delta; })
      .slice(0, 3);

    const strengthChips = strengths.map(function (entry) {
      return chip(entry.name, fmt1(entry.ii), 'chip--strength');
    }).join('');
    const weakChips = weaknesses.map(function (entry) {
      return chip(entry.name, fmt1(entry.ii), 'chip--subject');
    }).join('');
    const growthChips = growth.length
      ? growth.map(function (entry) { return chip(entry.name, fmtDelta(entry.delta), 'chip--growth'); }).join('')
      : '<span class="chip chip--muted">Пока без заметного роста</span>';

    const rows = entries.map(function (entry) {
      if (entry.ii == null) {
        return '<div class="profile-subject">' +
          '<div class="profile-subject__top">' +
            '<span class="profile-subject__name">' + escapeHtml(entry.name) + '</span>' +
            '<span class="profile-subject__value">—</span>' +
          '</div>' +
          '<p class="profile-subject__empty">Нет оценки за II четверть</p>' +
        '</div>';
      }

      const pct = clamp((entry.ii / 120) * 100, 0, 100);
      const avgPct = entry.classAvg == null ? 0 : clamp((entry.classAvg / 120) * 100, 0, 100);
      const overflow = entry.ii > 120;

      return '<div class="profile-subject">' +
        '<div class="profile-subject__top">' +
          '<span class="profile-subject__name">' + escapeHtml(entry.name) + '</span>' +
          '<span class="profile-subject__value">' + fmt1(entry.ii) + (overflow ? '<span class="overflow-badge">бонус</span>' : '') + '</span>' +
        '</div>' +
        '<div class="profile-subject__track" role="img" aria-label="' + escapeHtml(entry.name) + ': ' + fmt1(entry.ii) + ' баллов, средний балл класса ' + fmt1(entry.classAvg) + '">' +
          '<span class="profile-subject__bar' + (overflow ? ' is-overflow' : '') + '" style="width: ' + pct + '%"></span>' +
          '<span class="profile-subject__avg" style="left: ' + avgPct + '%"></span>' +
        '</div>' +
        '<div class="profile-subject__meta">' +
          '<span>I: ' + fmt1(entry.i) + '</span>' +
          '<span class="delta ' + deltaClass(entry.delta) + '">' + fmtDelta(entry.delta) + '</span>' +
          '<span>класс: ' + fmt1(entry.classAvg) + '</span>' +
        '</div>' +
        '</div>';
    }).join('');

    const tone = valueTone(student.delta);
    const outlier = entries.find(function (entry) {
      return entry.ii != null && entry.ii > 120;
    });
    const outlierWarning = outlier
      ? '<p class="profile-warning">В исходных данных по предмету «' + escapeHtml(outlier.name) + '» указано ' + fmt1(outlier.ii) + ' — выше обычной шкалы. Возможно, это бонусные баллы или опечатка; значение показано как есть и участвует в общем балле.</p>'
      : '';

    return '<div class="profile">' +
        '<div class="profile__avatar" style="--hue: ' + hueFor(student.overallII) + '" aria-hidden="true">' + escapeHtml(initials(student.name)) + '</div>' +
        '<div>' +
          '<p class="profile__meta">' + student.rank + '-е место · ' + student.available + ' из ' + ACTIVE.length + ' предметов</p>' +
          '<h2 class="profile__name">' + escapeHtml(student.name) + '</h2>' +
        '</div>' +
      '</div>' +
      '<div class="profile-stats">' +
        '<div class="profile-stat">' +
          '<span class="profile-stat__label">Общий балл</span>' +
          '<strong class="profile-stat__value">' + fmt1(student.overallII) + '</strong>' +
        '</div>' +
        '<div class="profile-stat">' +
          '<span class="profile-stat__label">Динамика</span>' +
          '<strong class="profile-stat__value profile-stat__value--' + tone + '">' + fmtDelta(student.delta) + '</strong>' +
        '</div>' +
        '<div class="profile-stat">' +
          '<span class="profile-stat__label">Место</span>' +
          '<strong class="profile-stat__value">' + student.rank + ' из ' + students.length + '</strong>' +
        '</div>' +
      '</div>' +
      '<section class="profile-section">' +
        '<h3>Сильные стороны</h3>' +
        '<div class="chip-list">' + strengthChips + '</div>' +
      '</section>' +
      '<section class="profile-section">' +
        '<h3>Быстрый рост</h3>' +
        '<div class="chip-list">' + growthChips + '</div>' +
      '</section>' +
      '<section class="profile-section">' +
        '<h3>Где есть запас</h3>' +
        '<div class="chip-list">' + weakChips + '</div>' +
      '</section>' +
      '<section class="profile-section">' +
        '<h3>Все предметы</h3>' +
        '<div class="profile-subjects">' + rows + '</div>' +
      '</section>' +
      outlierWarning +
      '<p class="profile-note">Полоса — балл ученика, вертикальная метка — средний балл класса. Шкала 0–120; баллы выше 120 отмечены как «бонус» и упираются в правый край.</p>';
  }

  function openStudent(index) {
    const student = students.find(function (item) { return item.index === index; });
    if (!student) return;

    state.lastFocused = document.activeElement;
    drawerContent.innerHTML = renderStudentCard(student);
    dialog.setAttribute('aria-label', 'Карточка ученика: ' + student.name);

    if (!dialog.open) dialog.showModal();
    document.body.classList.add('is-locked');

    window.requestAnimationFrame(function () {
      const closeButton = $('#drawer-close');
      if (closeButton) closeButton.focus({ preventScroll: true });
    });
  }

  function cleanupDrawer() {
    document.body.classList.remove('is-locked');
    if (state.lastFocused && document.contains(state.lastFocused) && typeof state.lastFocused.focus === 'function') {
      state.lastFocused.focus({ preventScroll: true });
    }
  }

  function closeDrawer() {
    if (dialog.open) dialog.close();
    cleanupDrawer();
  }

  function applyTheme(theme, persist) {
    document.documentElement.dataset.theme = theme;
    if (persist) {
      try {
        localStorage.setItem('class-theme', theme);
      } catch (error) {
        /* localStorage может быть недоступен при открытии через file:// */
      }
    }

    const button = $('#theme-toggle');
    if (button) {
      const label = theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему';
      button.setAttribute('aria-label', label);
      button.title = label;
    }
  }

  function renderDataWarning() {
    let found = null;

    students.some(function (student) {
      const subject = ACTIVE.find(function (item) {
        const value = student.scores[item.key].ii;
        return value != null && value > 120;
      });

      if (subject) {
        found = {
          student: student,
          subject: subject,
          value: student.scores[subject.key].ii,
        };
        return true;
      }

      return false;
    });

    const node = $('#data-warning');
    if (!node) return;

    if (!found) {
      node.hidden = true;
      return;
    }

    node.hidden = false;
    node.textContent = 'Проверьте исходные данные: в строке «' + found.student.name + '» по предмету «' + found.subject.name + '» указано ' + fmt1(found.value) + ' — это выше обычной шкалы. Возможно, бонусные баллы или опечатка; на сайте значение показано как есть и участвует в общем рейтинге.';
  }

  function initReveal() {
    const sections = $$('.section');

    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      sections.forEach(function (section) { section.classList.add('is-visible'); });
      return;
    }

    const observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });

    sections.forEach(function (section) {
      section.classList.add('will-reveal');
      observer.observe(section);
    });
  }

  function init() {
    renderHero();
    renderClassMap();
    renderKpis();
    renderSubjects();
    renderTable();
    renderInsights();
    renderDynamics();
    renderDataWarning();
    applyTheme(document.documentElement.dataset.theme || 'light', false);
    initReveal();

    $$('[data-subject-sort]').forEach(function (button) {
      button.addEventListener('click', function () {
        state.subjectSort = button.dataset.subjectSort;
        $$('[data-subject-sort]').forEach(function (item) {
          item.classList.toggle('is-active', item === button);
        });
        renderSubjects();
      });
    });

    $('#grades-table thead').addEventListener('click', function (event) {
      const button = event.target.closest('[data-sort-key]');
      if (!button) return;

      const key = button.dataset.sortKey;
      if (state.sortKey === key) {
        state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.sortKey = key;
        state.sortDir = key === 'name' ? 'asc' : 'desc';
      }

      renderTable();
    });

    $('#student-search').addEventListener('input', function (event) {
      state.query = event.target.value;
      renderTableBody();
    });

    document.addEventListener('click', function (event) {
      const face = event.target.closest('.face');
      if (face && face.dataset.student) {
        openStudent(Number(face.dataset.student));
        return;
      }

      const link = event.target.closest('.student-link');
      if (link && link.dataset.student) {
        openStudent(Number(link.dataset.student));
        return;
      }

      const row = event.target.closest('#grades-body tr[data-student]');
      if (row && row.dataset.student) {
        openStudent(Number(row.dataset.student));
      }
    });

    $('#drawer-close').addEventListener('click', closeDrawer);

    dialog.addEventListener('close', cleanupDrawer);

    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) closeDrawer();
    });

    dialog.addEventListener('cancel', function (event) {
      event.preventDefault();
      closeDrawer();
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && dialog.open) closeDrawer();
    });

    $('#theme-toggle').addEventListener('click', function () {
      const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
      applyTheme(current === 'dark' ? 'light' : 'dark', true);
    });

    $('#print-button').addEventListener('click', function () {
      if (dialog.open) dialog.close();
      window.print();
    });
  }

  init();
})();
