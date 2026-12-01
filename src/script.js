(function () {
  'use strict';

  const FALLBACK = window.CLASS_DATA;
  if (!FALLBACK || !Array.isArray(FALLBACK.students) || !Array.isArray(FALLBACK.subjects)) {
    console.error('Не удалось загрузить данные класса: window.CLASS_DATA отсутствует.');
    return;
  }

  const OFFLINE = true;
  const SHEET_ID = '';
  const SUMMARY_GID = '';
  const CSV_BASE = SHEET_ID ? 'https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/export?format=csv&gid=' : '';
  const GVIZ_BASE = SHEET_ID ? 'https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/gviz/tq?tqx=out:json&gid=' : '';
  const AUTO_REFRESH_MS = 5 * 60 * 1000;

  const STORAGE = {
    summary: 'class-live-summary-v1',
    subjects: 'class-live-subjects-v1',
    lastSnapshot: 'class-last-snapshot-v1',
    history: 'class-history-v1',
    theme: 'class-theme',
  };

  const SUBJECT_FILES = {
    russian: 'data/russian.csv',
    literature: 'data/literature.csv',
    english1: 'data/english1.csv',
    english2: 'data/english2.csv',
    art: 'data/art.csv',
    history: 'data/history.csv',
    world: 'data/world.csv',
    math: 'data/math.csv',
    music: 'data/music.csv',
  };

  const EXCLUDED_FROM_ACADEMIC = ['pzhsh', 'sport'];
  const ACADEMIC_FALLBACK_KEYS = ['music', 'russian', 'literature', 'english1', 'english2', 'art', 'history', 'world', 'math'];
  const RADAR_SHORT = {
    music: 'Муз',
    russian: 'Рус',
    literature: 'Лит',
    english1: 'Англ1',
    english2: 'Англ2',
    art: 'Изо',
    history: 'Ист',
    world: 'Окр',
    math: 'Мат',
  };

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

  function sum(values) {
    return values.reduce(function (total, value) {
      return value != null && Number.isFinite(value) ? total + value : total;
    }, 0);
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

  function plural(count, one, few, many) {
    const mod10 = count % 10;
    const mod100 = count % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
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
    return Math.round(5 + clamp(((value == null ? 60 : value) - 60) / 40, 0, 1) * 155);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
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
    return String(value == null ? '' : value).toLowerCase().replace(/ё/g, 'е').trim();
  }

  function initials(name) {
    const parts = String(name).trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }

  function parseNumber(value) {
    if (value == null || value === '') return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const normalized = String(value).trim().replace(/\s/g, '').replace(',', '.');
    if (!normalized) return null;
    const number = Number(normalized);
    return Number.isFinite(number) ? number : null;
  }

  function parseMark(value) {
    const text = String(value == null ? '' : value).trim();
    if (!text) return null;
    if (/^\d+([.,]\d+)?$/.test(text)) {
      return { type: 'grade', value: Number(text.replace(',', '.')) };
    }
    const lower = text.toLowerCase();
    if (lower === 'у') return { type: 'absent' };
    if (lower === 'н') return { type: 'notdone' };
    return { type: 'text', value: text };
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    const source = String(text).replace(/^\uFEFF/, '');

    for (let index = 0; index < source.length; index += 1) {
      const character = source[index];

      if (quoted) {
        if (character === '"') {
          if (source[index + 1] === '"') {
            field += '"';
            index += 1;
          } else {
            quoted = false;
          }
        } else {
          field += character;
        }
      } else if (character === '"') {
        quoted = true;
      } else if (character === ',') {
        row.push(field);
        field = '';
      } else if (character === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (character !== '\r') {
        field += character;
      }
    }

    if (field.length || row.length) {
      row.push(field);
      rows.push(row);
    }

    return rows;
  }

  function parseGviz(text) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end < 0) throw new Error('Некорректный ответ Google');
    const json = JSON.parse(text.slice(start, end + 1));
    if (!json.table || !Array.isArray(json.table.rows)) throw new Error('В ответе нет таблицы');
    return json.table.rows;
  }

  function cellValue(row, index) {
    if (Array.isArray(row)) return row[index];
    const cell = row.c && row.c[index];
    return cell ? cell.v : null;
  }

  function readGroup(row, group) {
    const start = group.index != null ? group.index : group.groupIndex;
    return {
      year: parseNumber(cellValue(row, start)),
      i: parseNumber(cellValue(row, start + 1)),
      ii: parseNumber(cellValue(row, start + 2)),
    };
  }

  function formatTime(value) {
    if (value == null || value === '') return 'только что';
    if (typeof value === 'string' && /^\d{2}\.\d{2}\.\d{4}$/.test(value)) return value;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return 'только что';
    return date.toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function formatDateShort(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  }

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function findStudentByName(name) {
    return state.model ? state.model.students.find(function (student) {
      return student.name === name;
    }) : null;
  }

  const ICONS = {
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19V9M10 19V5M16 19v-7M22 19V3"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/></svg>',
    trend: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 17 6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg>',
  };

  const state = {
    data: null,
    model: null,
    subjectReports: null,
    subjectErrors: [],
    subjectStatus: 'idle',
    problemTopics: null,
    query: '',
    sortKey: 'official',
    sortDir: 'desc',
    subjectSort: 'score',
    diff: [],
    diffStatus: 'idle',
    history: [],
    openStudentIndex: null,
    reportView: null,
    lastFocused: null,
    lastRefreshAt: null,
    refreshInFlight: false,
    autoTimer: null,
  };

  /* =========================================================
     Модель
     ========================================================= */
  function buildModel(data) {
    const subjectsAll = Array.isArray(data.subjects) ? data.subjects : [];
    const behaviorSubject = subjectsAll.find(function (subject) { return subject.key === 'pzhsh'; }) || null;
    const sportSubject = subjectsAll.find(function (subject) { return subject.key === 'sport'; }) || null;

    const academicSubjects = subjectsAll.filter(function (subject) {
      if (EXCLUDED_FROM_ACADEMIC.indexOf(subject.key) !== -1) return false;
      return data.students.some(function (student) {
        return student.scores && student.scores[subject.key] && student.scores[subject.key].ii != null;
      });
    });

    const students = data.students.map(function (raw, index) {
      const scores = {};
      subjectsAll.forEach(function (subject) {
        const source = raw.scores && raw.scores[subject.key] ? raw.scores[subject.key] : {};
        scores[subject.key] = {
          year: parseNumber(source.year),
          i: parseNumber(source.i),
          ii: parseNumber(source.ii),
        };
      });

      const academicValuesII = academicSubjects.map(function (subject) {
        const value = scores[subject.key] ? scores[subject.key].ii : null;
        return value != null && value >= 0 && value <= 120 ? value : null;
      }).filter(function (value) { return value != null; });

      const academicValuesI = academicSubjects.map(function (subject) {
        const value = scores[subject.key] ? scores[subject.key].i : null;
        return value != null && value >= 0 && value <= 120 ? value : null;
      }).filter(function (value) { return value != null; });

      const allActiveValuesII = subjectsAll.map(function (subject) {
        if (!subject.active && EXCLUDED_FROM_ACADEMIC.indexOf(subject.key) === -1) return null;
        return scores[subject.key] ? scores[subject.key].ii : null;
      }).filter(function (value) { return value != null && value >= 0; });

      const allActiveValuesI = subjectsAll.map(function (subject) {
        if (!subject.active && EXCLUDED_FROM_ACADEMIC.indexOf(subject.key) === -1) return null;
        return scores[subject.key] ? scores[subject.key].i : null;
      }).filter(function (value) { return value != null && value >= 0; });

      const academicII = mean(academicValuesII);
      const academicI = mean(academicValuesI);
      const officialRawII = raw.overall && raw.overall.ii != null ? parseNumber(raw.overall.ii) : null;
      const officialRawI = raw.overall && raw.overall.i != null ? parseNumber(raw.overall.i) : null;
      const officialII = officialRawII != null && officialRawII >= 0 ? officialRawII : mean(allActiveValuesII);
      const officialI = officialRawI != null && officialRawI >= 0 ? officialRawI : mean(allActiveValuesI);
      const behavior = scores.pzhsh && scores.pzhsh.ii != null && scores.pzhsh.ii >= 0 ? scores.pzhsh.ii : null;
      const behaviorI = scores.pzhsh && scores.pzhsh.i != null && scores.pzhsh.i >= 0 ? scores.pzhsh.i : null;
      const sport = scores.sport && scores.sport.ii != null && scores.sport.ii >= 0 ? scores.sport.ii : null;

      return {
        index: index,
        name: raw.name,
        scores: scores,
        academicII: academicII,
        academicI: academicI,
        officialII: officialII,
        officialI: officialI,
        behavior: behavior,
        behaviorI: behaviorI,
        sport: sport,
        deltaAcademic: academicII != null && academicI != null ? academicII - academicI : null,
        deltaOfficial: officialII != null && officialI != null ? officialII - officialI : null,
        deltaBehavior: behavior != null && behaviorI != null ? behavior - behaviorI : null,
        available: academicValuesII.length,
        academicRank: null,
        officialRank: null,
        rankI: null,
        officialRankI: null,
        rankChange: null,
        rankChangeOfficial: null,
      };
    });

    const byAcademic = students.slice().sort(function (a, b) {
      return (b.academicII == null ? -Infinity : b.academicII) - (a.academicII == null ? -Infinity : a.academicII);
    });
    byAcademic.forEach(function (student, index) {
      student.academicRank = index + 1;
    });

    const byOfficial = students.slice().sort(function (a, b) {
      return (b.officialII == null ? -Infinity : b.officialII) - (a.officialII == null ? -Infinity : a.officialII);
    });
    byOfficial.forEach(function (student, index) {
      student.officialRank = index + 1;
    });

    const byAcademicI = students.slice().sort(function (a, b) {
      return (b.academicI == null ? -Infinity : b.academicI) - (a.academicI == null ? -Infinity : a.academicI);
    });
    byAcademicI.forEach(function (student, index) {
      student.rankI = index + 1;
    });

    const byOfficialI = students.slice().sort(function (a, b) {
      return (b.officialI == null ? -Infinity : b.officialI) - (a.officialI == null ? -Infinity : a.officialI);
    });
    byOfficialI.forEach(function (student, index) {
      student.officialRankI = index + 1;
    });

    students.forEach(function (student) {
      student.rankChange = student.rankI != null && student.academicRank != null
        ? student.rankI - student.academicRank
        : null;
      student.rankChangeOfficial = student.officialRankI != null && student.officialRank != null
        ? student.officialRankI - student.officialRank
        : null;
    });

    const subjectStats = academicSubjects.map(function (subject) {
      const valuesII = students.map(function (student) {
        const value = student.scores[subject.key] ? student.scores[subject.key].ii : null;
        return value != null && value >= 0 && value <= 120 ? value : null;
      }).filter(function (value) { return value != null; });

      const valuesI = students.map(function (student) {
        const value = student.scores[subject.key] ? student.scores[subject.key].i : null;
        return value != null && value >= 0 && value <= 120 ? value : null;
      }).filter(function (value) { return value != null; });

      const avgII = mean(valuesII);
      const avgI = mean(valuesI);

      return {
        key: subject.key,
        name: subject.name,
        short: subject.short || subject.name,
        max: subject.max || 100,
        avgII: avgII,
        avgI: avgI,
        delta: avgII != null && avgI != null ? avgII - avgI : null,
        count: valuesII.length,
      };
    });

    const classStats = {
      academicAvgII: mean(students.map(function (student) { return student.academicII; })),
      academicAvgI: mean(students.map(function (student) { return student.academicI; })),
      officialAvgII: mean(students.map(function (student) { return student.officialII; })),
      officialAvgI: mean(students.map(function (student) { return student.officialI; })),
      behaviorAvg: mean(students.map(function (student) { return student.behavior; })),
      behaviorAvgI: mean(students.map(function (student) { return student.behaviorI; })),
      sportAvg: mean(students.map(function (student) { return student.sport; })),
    };

    classStats.academicDelta = classStats.academicAvgII != null && classStats.academicAvgI != null
      ? classStats.academicAvgII - classStats.academicAvgI
      : null;
    classStats.officialDelta = classStats.officialAvgII != null && classStats.officialAvgI != null
      ? classStats.officialAvgII - classStats.officialAvgI
      : null;
    classStats.behaviorDelta = classStats.behaviorAvg != null && classStats.behaviorAvgI != null
      ? classStats.behaviorAvg - classStats.behaviorAvgI
      : null;

    const outliers = [];
    students.forEach(function (student) {
      academicSubjects.forEach(function (subject) {
        const value = student.scores[subject.key] ? student.scores[subject.key].ii : null;
        if (value != null && value > 120) {
          outliers.push({ student: student, subject: subject, value: value });
        }
      });
    });

    const missing = [];
    const missingBoth = [];
    students.forEach(function (student) {
      academicSubjects.forEach(function (subject) {
        const score = student.scores[subject.key];
        if (score && score.i != null && score.ii == null) {
          missing.push({ student: student, subject: subject });
        }
        const isEnglish = subject.key === 'english1' || subject.key === 'english2';
        if (!isEnglish && score && score.i == null && score.ii == null) {
          missingBoth.push({ student: student, subject: subject });
        }
      });
    });

    function hasAnyScore(student, key) {
      const score = student.scores[key];
      return !!score && (score.i != null || score.ii != null);
    }

    const missingI = [];
    const negativeScores = [];
    const aboveHundred = [];
    students.forEach(function (student) {
      academicSubjects.forEach(function (subject) {
        const score = student.scores[subject.key];
        const valueII = score ? score.ii : null;
        const valueI = score ? score.i : null;
        if (valueII != null && valueI == null) {
          missingI.push({ student: student, subject: subject });
        }
        [valueI, valueII].forEach(function (value) {
          if (value == null) return;
          if (value < 0) negativeScores.push({ student: student, subject: subject, value: value });
          else if (value > 100 && value <= 120) aboveHundred.push({ student: student, subject: subject, value: value });
        });
      });
    });

    const duplicateNames = [];
    const nameCounts = new Map();
    students.forEach(function (student) {
      const key = String(student.name || '').trim().toLowerCase();
      if (!key) return;
      nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
    });
    nameCounts.forEach(function (count, key) {
      if (count > 1) duplicateNames.push({ name: key, count: count });
    });

    const emptyNames = students.filter(function (student) { return !String(student.name || '').trim(); });
    const noAcademic = students.filter(function (student) { return student.academicII == null; });

    const englishSubjects = academicSubjects.filter(function (subject) {
      return subject.key === 'english1' || subject.key === 'english2';
    });
    const englishGroups = englishSubjects.map(function (subject) {
      return {
        subject: subject,
        students: students.filter(function (student) { return hasAnyScore(student, subject.key); }),
      };
    });
    const bothEnglish = students.filter(function (student) {
      return englishSubjects.every(function (subject) { return hasAnyScore(student, subject.key); });
    });
    const noEnglish = students.filter(function (student) {
      return englishSubjects.every(function (subject) { return !hasAnyScore(student, subject.key); });
    });

    const inactiveSubjects = subjectsAll.filter(function (subject) {
      if (EXCLUDED_FROM_ACADEMIC.indexOf(subject.key) !== -1) return false;
      return !academicSubjects.some(function (item) { return item.key === subject.key; });
    });

    const withoutI = students.filter(function (student) {
      return student.academicI == null;
    });

    const topStudent = byAcademic[0] || null;
    const topGrowth = students.slice().sort(function (a, b) {
      return (b.deltaAcademic == null ? -Infinity : b.deltaAcademic) - (a.deltaAcademic == null ? -Infinity : a.deltaAcademic);
    })[0] || null;

    return {
      data: data,
      students: students,
      rankedAcademic: byAcademic,
      subjectsAll: subjectsAll,
      academicSubjects: academicSubjects,
      behaviorSubject: behaviorSubject,
      sportSubject: sportSubject,
      subjectStats: subjectStats,
      classStats: classStats,
      outliers: outliers,
      missing: missing,
      missingBoth: missingBoth,
      missingI: missingI,
      negativeScores: negativeScores,
      aboveHundred: aboveHundred,
      duplicateNames: duplicateNames,
      emptyNames: emptyNames,
      noAcademic: noAcademic,
      englishGroups: englishGroups,
      bothEnglish: bothEnglish,
      noEnglish: noEnglish,
      inactiveSubjects: inactiveSubjects,
      withoutI: withoutI,
      topStudent: topStudent,
      topGrowth: topGrowth,
    };
  }

  /* =========================================================
     Загрузка данных
     ========================================================= */
  async function fetchText(url) {
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, 15000);
    try {
      const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response.text();
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchSummaryLive() {
    const csvText = await fetchText(CSV_BASE + SUMMARY_GID);
    const csvRows = parseCsv(csvText);
    if (!csvRows.length) throw new Error('Пустой ответ Google');

    let gvizRows = null;
    try {
      gvizRows = parseGviz(await fetchText(GVIZ_BASE + SUMMARY_GID));
    } catch (error) {
      console.warn('Не удалось получить точные значения, использую CSV Google.', error);
    }

    const header = csvRows[0];
    const groups = [];
    header.forEach(function (name, index) {
      if (index === 0) return;
      const clean = String(name == null ? '' : name).trim();
      if (clean) groups.push({ name: clean, index: index });
    });

    if (!groups.length) throw new Error('В таблице не найдены столбцы предметов');

    const overallGroup = groups.find(function (group) {
      return normalize(group.name) === 'общий рейтинг';
    }) || groups[0];

    const subjectGroups = groups.filter(function (group) {
      return group !== overallGroup && !/^\d+$/.test(group.name);
    });

    const knownSubjects = new Map(FALLBACK.subjects.map(function (subject) {
      return [normalize(subject.name), subject];
    }));

    const subjects = subjectGroups.map(function (group, index) {
      const known = knownSubjects.get(normalize(group.name));
      return {
        key: known ? known.key : 'subject-' + index,
        name: known ? known.name : group.name,
        short: known ? known.short : group.name,
        max: known ? known.max : (normalize(group.name) === 'пжш' ? 120 : 100),
        active: true,
        groupIndex: group.index,
      };
    });

    const rows = gvizRows ? gvizRows.slice(2) : csvRows.slice(1);
    const students = [];

    rows.forEach(function (row) {
      const name = String(cellValue(row, 0) == null ? '' : cellValue(row, 0)).trim();
      if (!name) return;

      const overall = readGroup(row, overallGroup);
      const scores = {};
      subjects.forEach(function (subject) {
        scores[subject.key] = readGroup(row, subject);
      });

      students.push({ name: name, overall: overall, scores: scores });
    });

    if (!students.length) throw new Error('В таблице не найдены ученики');

    subjects.forEach(function (subject) {
      const hasII = students.some(function (student) {
        return student.scores[subject.key] && student.scores[subject.key].ii != null;
      });
      const known = knownSubjects.get(normalize(subject.name));
      subject.active = hasII || (known ? Boolean(known.active) : false);
    });

    return {
      meta: {
        title: FALLBACK.meta.title,
        subtitle: FALLBACK.meta.subtitle,
        source: FALLBACK.meta.source,
        sourceUrl: FALLBACK.meta.sourceUrl,
        updated: FALLBACK.meta.updated,
        updatedAt: new Date().toISOString(),
        live: true,
      },
      subjects: subjects,
      students: students,
    };
  }

  function parseSubjectCsv(key, text) {
    const rows = parseCsv(text);
    const fallbackSubject = FALLBACK.subjects.find(function (subject) { return subject.key === key; });
    const name = fallbackSubject ? fallbackSubject.name : key;
    const short = fallbackSubject ? fallbackSubject.short : name;

    let razIndex = -1;
    for (let index = 0; index < rows.length; index += 1) {
      if (rows[index].length && String(rows[index][0]).trim() === 'Разыграно') {
        razIndex = index;
        break;
      }
    }

    if (razIndex < 0) {
      return {
        key: key,
        name: name,
        short: short,
        planned: null,
        conducted: null,
        topics: [],
        assessmentTypes: [],
        students: [],
        error: null,
      };
    }

    const homeworkRow = rows[razIndex - 3] || [];
    const titleRow = rows[razIndex - 2] || [];
    const dateRow = rows[razIndex - 1] || [];
    const playedRow = rows[razIndex] || [];

    const topicCols = [];
    dateRow.forEach(function (cell, index) {
      if (/^\d{1,2}\.\d{1,2}$/.test(String(cell == null ? '' : cell).trim())) {
        topicCols.push(index);
      }
    });

    const firstTopic = topicCols.length ? topicCols[0] : -1;
    const assessmentTypes = [];
    const seenLabels = {};

    if (firstTopic > 8) {
      for (let column = 8; column < firstTopic; column += 1) {
        const label = String(titleRow[column] == null ? '' : titleRow[column]).trim();
        if (!label || /доп/i.test(label) || seenLabels[label]) continue;
        seenLabels[label] = true;
        assessmentTypes.push({
          key: key + '-type-' + column,
          label: label,
          column: column,
        });
      }
    }

    const topics = topicCols.map(function (column, index) {
      const title = String(titleRow[column] == null ? '' : titleRow[column]).trim();
      return {
        id: key + '-topic-' + index,
        date: String(dateRow[column] == null ? '' : dateRow[column]).trim(),
        title: title || 'Тема ' + (index + 1),
        homework: String(homeworkRow[column] == null ? '' : homeworkRow[column]).trim(),
        maxPoints: parseNumber(playedRow[column]),
        column: column,
      };
    });

    const students = [];
    for (let index = razIndex + 1; index < rows.length; index += 1) {
      const row = rows[index];
      const studentName = String(row[0] == null ? '' : row[0]).trim();
      if (!studentName) continue;
      if (/среднее|разыграно/i.test(studentName) || /^\d+([.,]\d+)?$/.test(studentName)) continue;

      const topicValues = {};
      topics.forEach(function (topic) {
        topicValues[topic.id] = parseMark(row[topic.column]);
      });

      const assessmentValues = {};
      assessmentTypes.forEach(function (type) {
        assessmentValues[type.key] = parseMark(row[type.column]);
      });

      students.push({
        name: studentName,
        year: parseNumber(row[2]),
        i: parseNumber(row[3]),
        ii: parseNumber(row[4]),
        extraPoints: parseNumber(row[5]),
        absences: parseNumber(row[6]),
        missedWorks: parseNumber(row[7]),
        topicValues: topicValues,
        assessmentValues: assessmentValues,
      });
    }

    return {
      key: key,
      name: name,
      short: short,
      planned: parseNumber(titleRow[0]),
      conducted: parseNumber(titleRow[1]),
      topics: topics,
      assessmentTypes: assessmentTypes,
      students: students,
      error: null,
    };
  }

  async function fetchSubjectReportsLive() {
    const entries = Object.keys(SUBJECT_FILES).map(function (key) {
      return [key, SUBJECT_FILES[key]];
    });

    const results = await Promise.all(entries.map(async function (entry) {
      const key = entry[0];
      const file = entry[1];
      try {
        const text = await fetchText(file);
        return { key: key, report: parseSubjectCsv(key, text), error: null };
      } catch (error) {
        return { key: key, report: null, error: error.message || 'Не удалось загрузить лист' };
      }
    }));

    const reports = {};
    const errors = [];

    results.forEach(function (result) {
      if (result.report) {
        reports[result.key] = result.report;
      } else {
        const subject = FALLBACK.subjects.find(function (item) { return item.key === result.key; });
        errors.push({
          key: result.key,
          name: subject ? subject.name : result.key,
          error: result.error,
        });
      }
    });

    return { reports: reports, errors: errors };
  }

  function saveLiveSummary(data) {
    try {
      localStorage.setItem(STORAGE.summary, JSON.stringify(data));
    } catch (error) {
      /* localStorage может быть недоступен */
    }
  }

  function loadLiveSummary() {
    try {
      const raw = localStorage.getItem(STORAGE.summary);
      const data = raw ? JSON.parse(raw) : null;
      return data && Array.isArray(data.students) && Array.isArray(data.subjects) ? data : null;
    } catch (error) {
      return null;
    }
  }

  function saveSubjectReports(reports) {
    try {
      localStorage.setItem(STORAGE.subjects, JSON.stringify(reports));
    } catch (error) {
      /* localStorage может быть переполнен */
    }
  }

  function loadSubjectReports() {
    try {
      const raw = localStorage.getItem(STORAGE.subjects);
      const reports = raw ? JSON.parse(raw) : null;
      return reports && typeof reports === 'object' ? reports : null;
    } catch (error) {
      return null;
    }
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(STORAGE.history);
      const history = raw ? JSON.parse(raw) : [];
      return Array.isArray(history) ? history.filter(function (item) {
        return item && Number.isFinite(item.academic);
      }) : [];
    } catch (error) {
      return [];
    }
  }

  function saveHistory(history) {
    try {
      localStorage.setItem(STORAGE.history, JSON.stringify(history));
    } catch (error) {
      /* ignore */
    }
  }

  function loadLastSnapshot() {
    try {
      const raw = localStorage.getItem(STORAGE.lastSnapshot);
      const snapshot = raw ? JSON.parse(raw) : null;
      return snapshot && Array.isArray(snapshot.students) ? snapshot : null;
    } catch (error) {
      return null;
    }
  }

  function saveLastSnapshot(snapshot) {
    try {
      localStorage.setItem(STORAGE.lastSnapshot, JSON.stringify(snapshot));
    } catch (error) {
      /* ignore */
    }
  }

  /* =========================================================
     Рендер
     ========================================================= */
  function renderAll() {
    renderKpis();
    renderSubjects();
    renderBehavior();
    renderTable();
    renderInsights();
    renderDynamics();
    renderQuality();
    renderProblems();
    renderUpdates();
    renderDataWarning();
    renderFooter();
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
    const stats = state.model.classStats;
    const growth = state.model.topGrowth;

    const items = [
      {
        tone: 'primary',
        icon: ICONS.chart,
        label: 'Общий рейтинг',
        value: fmt1(stats.officialAvgII),
        sub: '<span class="delta ' + deltaClass(stats.officialDelta) + '">' + fmtDelta(stats.officialDelta) + '</span>' +
          '<span>к 1-й четверти</span><span>учебный ' + fmt1(stats.academicAvgII) + '</span>',
      },
      {
        tone: 'accent',
        icon: ICONS.users,
        label: 'Учеников в классе',
        value: String(state.model.students.length),
        sub: '<span>у всех есть учебный рейтинг</span>',
      },
      {
        tone: 'primary',
        icon: ICONS.book,
        label: 'Учебных предметов',
        value: String(state.model.academicSubjects.length),
        sub: '<span>ПЖШ и физкультура — отдельно</span>',
      },
      {
        tone: 'success',
        icon: ICONS.trend,
        label: 'Самый большой рост',
        value: growth ? fmtDelta(growth.deltaAcademic) : '—',
        sub: growth
          ? '<strong>' + escapeHtml(growth.name) + '</strong><span>' + fmt1(growth.academicI) + ' → ' + fmt1(growth.academicII) + '</span>'
          : '<span>нет данных</span>',
      },
    ];

    $('#kpi-grid').innerHTML = items.map(kpiCard).join('');
  }

  function renderSubjects() {
    const sorted = state.model.subjectStats.slice().sort(function (a, b) {
      if (state.subjectSort === 'name') return a.name.localeCompare(b.name, 'ru');
      return (b.avgII == null ? -Infinity : b.avgII) - (a.avgII == null ? -Infinity : a.avgII);
    });

    $('#subject-bars').innerHTML = sorted.map(function (subject) {
      const pctII = clamp(subject.avgII == null ? 0 : subject.avgII, 0, 100);
      const pctI = subject.avgI == null ? null : clamp(subject.avgI, 0, 100);

      return '<div class="subject-row" data-subject="' + subject.key + '" role="button" tabindex="0" ' +
        'aria-label="Открыть отчёт по предмету ' + escapeHtml(subject.name) + '">' +
          '<div class="subject-row__name">' + escapeHtml(subject.name) +
            '<span class="subject-row__count">' + subject.count + ' уч.</span>' +
          '</div>' +
          '<div class="subject-row__track" role="img" aria-label="' + escapeHtml(subject.name) + ': I четверть ' + fmt1(subject.avgI) + ', II четверть ' + fmt1(subject.avgII) + '">' +
            (pctI == null ? '' : '<span class="marker marker--i" style="left: ' + pctI + '%" title="I четверть: ' + fmt1(subject.avgI) + '"></span>') +
            '<span class="bar bar--ii" style="width: ' + pctII + '%"></span>' +
          '</div>' +
          '<div class="subject-row__value">' +
            '<strong>' + fmt1(subject.avgII) + '</strong>' +
            '<span class="delta ' + deltaClass(subject.delta) + '">' + fmtDelta(subject.delta) + '</span>' +
          '</div>' +
        '</div>';
    }).join('');

    const leader = sorted.slice().sort(function (a, b) {
      return (b.avgII == null ? -Infinity : b.avgII) - (a.avgII == null ? -Infinity : a.avgII);
    })[0];

    $('#subject-leader').textContent = leader
      ? 'Лидер по среднему баллу — ' + leader.name + ': ' + fmt1(leader.avgII)
      : 'Нет данных по предметам';
  }

  function renderBehavior() {
    const behaviorPanel = $('#behavior-panel');
    const sportPanel = $('#sport-panel');
    const stats = state.model.classStats;

    if (behaviorPanel) {
      const chips = state.model.students.slice().sort(function (a, b) {
        return (b.behavior == null ? -Infinity : b.behavior) - (a.behavior == null ? -Infinity : a.behavior);
      }).map(function (student) {
        const low = student.behavior != null && student.behavior < 100;
        return '<button type="button" class="behavior-chip' + (low ? ' behavior-chip--low' : '') + '" data-student="' + student.index + '" ' +
          'title="Открыть карточку: ' + escapeHtml(student.name) + '">' +
          escapeHtml(student.name) + ' <strong>' + fmt1(student.behavior) + '</strong></button>';
      }).join('');

      behaviorPanel.innerHTML = '<p class="panel__kicker">ПЖШ · поведение</p>' +
        '<div class="behavior-summary">' +
          '<div class="behavior-average">' + fmt1(stats.behaviorAvg) + '<small> / 120</small></div>' +
          '<div class="behavior-meta"><span class="delta ' + deltaClass(stats.behaviorDelta) + '">' + fmtDelta(stats.behaviorDelta) + '</span><span class="behavior-meta__label">к 1-й четверти</span></div>' +
        '</div>' +
        '<p class="panel__footnote">Поведение не входит в учебный рейтинг. В списке — все ученики, ниже 100 баллов выделены.</p>' +
        '<div class="behavior-chips">' + chips + '</div>';
    }

    if (sportPanel) {
      sportPanel.innerHTML = '<p class="panel__kicker">Физкультура</p>' +
        '<div class="sport-big">' + fmt1(stats.sportAvg) + '<small>%</small></div>' +
        '<div class="sport-bar"><span></span></div>' +
        '<p class="panel__footnote">Физкультура — 100 у всех ' + state.model.students.length + ' учеников. Она не входит в учебный рейтинг.</p>';
    }
  }

  function ariaSort(key) {
    if (state.sortKey !== key) return 'none';
    return state.sortDir === 'asc' ? 'ascending' : 'descending';
  }

  function renderTable() {
    renderTableHead();
    renderTableBody();
  }

  function renderTableHead() {
    const cells = [
      '<th scope="col">№</th>',
      '<th scope="col" aria-sort="' + ariaSort('name') + '"><button type="button" class="th-sort" data-sort-key="name">Ученик</button></th>',
      '<th scope="col" aria-sort="' + ariaSort('official') + '"><button type="button" class="th-sort" data-sort-key="official">Общий</button></th>',
      '<th scope="col" aria-sort="' + ariaSort('academic') + '"><button type="button" class="th-sort" data-sort-key="academic">Учебный</button></th>',
      '<th scope="col" aria-sort="' + ariaSort('rankChange') + '"><button type="button" class="th-sort" data-sort-key="rankChange">Δ места</button></th>',
    ];

    state.model.academicSubjects.forEach(function (subject) {
      cells.push('<th scope="col" aria-sort="' + ariaSort(subject.key) + '">' +
        '<button type="button" class="th-sort" data-sort-key="' + subject.key + '" title="' + escapeHtml(subject.name) + '">' +
        escapeHtml(subject.short) +
        '</button></th>');
    });

    $('#grades-head').innerHTML = cells.join('');
  }

  function sortValue(student, key) {
    if (key === 'name') return student.name;
    if (key === 'academic') return student.academicII;
    if (key === 'official') return student.officialII;
    if (key === 'rankChange') return student.rankChangeOfficial;
    return student.scores[key] ? student.scores[key].ii : null;
  }

  function renderTableBody() {
    const query = normalize(state.query);
    const filtered = state.model.students.filter(function (student) {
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
    const emptyColspan = 5 + state.model.academicSubjects.length;

    if (!sorted.length) {
      tbody.innerHTML = '<tr><td class="empty-row" colspan="' + emptyColspan + '">Никого не нашли. Попробуйте другое имя.</td></tr>';
    } else {
      tbody.innerHTML = sorted.map(function (student) {
        const cells = state.model.academicSubjects.map(function (subject) {
          const score = student.scores[subject.key] || {};
          const value = score.ii;
          const outlier = value != null && value > 120;
          const delta = value != null && score.i != null ? value - score.i : null;
          const title = value == null
            ? subject.name + ': нет оценки за II четверть'
            : subject.name + ' · II четверть: ' + fmt1(value) + ' · I четверть: ' + fmt1(score.i) + ' · изменение: ' + fmtDelta(delta) +
              (outlier ? ' · выше 120, не учитывается в учебном рейтинге' : '');

          return '<td class="score ' + scoreClass(value) + (outlier ? ' score--outlier' : '') + '" title="' + escapeHtml(title) + '">' +
            (value == null ? '—' : fmt0(value)) +
            (outlier ? '<span class="outlier-mark">*</span>' : '') +
            '</td>';
        }).join('');

        const rankChange = student.rankChangeOfficial;
        const rankTone = rankChange > 0 ? 'up' : rankChange < 0 ? 'down' : 'flat';

        return '<tr data-student="' + student.index + '">' +
          '<td class="cell-rank" title="Место по общему рейтингу">' + (student.officialRank == null ? '—' : student.officialRank) + '</td>' +
          '<td><button type="button" class="student-link" data-student="' + student.index + '">' + escapeHtml(student.name) + '</button></td>' +
          '<td class="cell-official cell-overall">' +
            '<span class="overall-value">' + fmt1(student.officialII) + '</span>' +
            '<span class="delta ' + deltaClass(student.deltaOfficial) + ' overall-delta">' + fmtDelta(student.deltaOfficial) + '</span>' +
          '</td>' +
          '<td class="cell-academic cell-overall">' +
            '<span class="overall-value">' + fmt1(student.academicII) + '</span>' +
            '<span class="delta ' + deltaClass(student.deltaAcademic) + ' overall-delta">' + fmtDelta(student.deltaAcademic) + '</span>' +
          '</td>' +
          '<td><span class="rank-change rank-change--' + rankTone + '">' +
            (rankChange == null ? '—' : (rankChange > 0 ? '+' : rankChange < 0 ? '−' : '') + Math.abs(rankChange)) +
          '</span></td>' +
          cells +
          '</tr>';
      }).join('');
    }

    $('#visible-count').textContent = 'Показано ' + sorted.length + ' из ' + state.model.students.length;
    renderStudentCards(sorted);
  }

  function renderStudentCards(students) {
    const container = $('#student-cards');
    if (!container) return;

    if (!students.length) {
      container.innerHTML = '<div class="report-empty">Никого не нашли. Попробуйте другое имя.</div>';
      return;
    }

    container.innerHTML = students.map(function (student) {
      const rankChange = student.rankChangeOfficial;
      const rankText = rankChange == null ? 'Δ —' : rankChange === 0 ? 'Δ 0' : 'Δ ' + (rankChange > 0 ? '+' : '−') + Math.abs(rankChange);
      return '<button type="button" class="student-card" data-student="' + student.index + '" style="--hue: ' + hueFor(student.officialII) + '">' +
        '<span class="student-card__avatar">' + escapeHtml(initials(student.name)) + '</span>' +
        '<span class="student-card__body">' +
          '<span class="student-card__name">' + escapeHtml(student.name) + '</span>' +
          '<span class="student-card__meta">Место ' + student.officialRank + ' · ' + rankText + '</span>' +
        '</span>' +
        '<span class="student-card__rating">' + fmt1(student.officialII) +
          '<small>учебный ' + fmt1(student.academicII) + '</small>' +
        '</span>' +
      '</button>';
    }).join('');
  }

  function renderInsights() {
    const stats = state.model.classStats;
    const top = state.model.topStudent;
    const growth = state.model.topGrowth;

    const items = [
      {
        tone: 'primary',
        label: 'Лидер по общему рейтингу',
        value: top ? fmt1(top.officialII) : '—',
        name: top ? top.name : 'Нет данных',
        notes: top ? [
          'Учебный рейтинг: ' + fmt1(top.academicII),
          'Прирост к 1-й четверти: ' + fmtDelta(top.deltaAcademic),
        ] : [],
      },
      {
        tone: 'success',
        label: 'Самый большой рост',
        value: growth ? fmtDelta(growth.deltaAcademic) : '—',
        name: growth ? growth.name : 'Нет данных',
        notes: growth ? [
          'Учебный рейтинг: было ' + fmt1(growth.academicI) + ' · стало ' + fmt1(growth.academicII),
          'Общий рейтинг: ' + fmt1(growth.officialII),
        ] : [],
      },
      {
        tone: 'accent',
        label: 'Средний балл класса',
        value: fmt1(stats.academicAvgII),
        name: 'Учебный рейтинг',
        notes: [
          'Общий рейтинг: ' + fmt1(stats.officialAvgII),
          'Прирост к 1-й четверти: ' + fmtDelta(stats.academicDelta),
        ],
      },
    ];

    $('#insight-grid').innerHTML = items.map(function (item) {
      return '<article class="insight-card insight-card--' + item.tone + '">' +
        '<span class="insight-card__label">' + item.label + '</span>' +
        '<strong class="insight-card__value">' + item.value + '</strong>' +
        '<span class="insight-card__name">' + escapeHtml(item.name) + '</span>' +
        item.notes.map(function (note) {
          return '<p class="insight-card__note">' + note + '</p>';
        }).join('') +
        '</article>';
    }).join('');
  }

  function renderDynamics() {
    const sorted = state.model.students.slice().sort(function (a, b) {
      return (b.academicII == null ? -Infinity : b.academicII) - (a.academicII == null ? -Infinity : a.academicII);
    });

    $('#dynamics-chart').innerHTML = sorted.map(function (student) {
      const academicI = student.academicI == null ? student.academicII : student.academicI;
      const posI = clamp(((academicI - 60) / 40) * 100, 0, 100);
      const posII = clamp(((student.academicII - 60) / 40) * 100, 0, 100);
      const start = Math.min(posI, posII);
      const width = Math.abs(posII - posI);
      const tone = student.deltaAcademic > 0.05 ? 'var(--success)' : student.deltaAcademic < -0.05 ? 'var(--warning)' : 'var(--muted)';

      return '<div class="dumbbell__row" title="' + escapeHtml(student.name) + ': I четверть ' + fmt1(student.academicI) + ', II четверть ' + fmt1(student.academicII) + '">' +
        '<span class="dumbbell__name">' + escapeHtml(student.name) + '</span>' +
        '<span class="dumbbell__track">' +
          '<span class="dumbbell__line" style="left: ' + start + '%; width: ' + width + '%; --line: ' + tone + '"></span>' +
          '<span class="dumbbell__dot dumbbell__dot--i" style="left: ' + posI + '%" title="I четверть: ' + fmt1(student.academicI) + '"></span>' +
          '<span class="dumbbell__dot dumbbell__dot--ii" style="left: ' + posII + '%; --line: ' + tone + '" title="II четверть: ' + fmt1(student.academicII) + '"></span>' +
        '</span>' +
        '<span class="dumbbell__delta delta ' + deltaClass(student.deltaAcademic) + '">' + fmtDelta(student.deltaAcademic) + '</span>' +
        '</div>';
    }).join('');
  }

  function collectTopicQualityIssues() {
    const result = { overMax: [], missingMax: [], negative: [], badAssessment: [], noTopics: [] };
    if (!state.subjectReports) return result;

    Object.keys(state.subjectReports).forEach(function (key) {
      const report = state.subjectReports[key];
      if (!report.topics.length) result.noTopics.push(report);

      report.topics.forEach(function (topic) {
        report.students.forEach(function (student) {
          const mark = student.topicValues ? student.topicValues[topic.id] : null;
          if (!mark || mark.type !== 'grade') return;
          if (mark.value < 0) {
            result.negative.push({ report: report, topic: topic, student: student, value: mark.value });
          }
          if (topic.maxPoints == null || topic.maxPoints <= 0) {
            result.missingMax.push({ report: report, topic: topic, student: student, value: mark.value });
          } else if (mark.value > topic.maxPoints + 0.01) {
            result.overMax.push({ report: report, topic: topic, student: student, value: mark.value, max: topic.maxPoints });
          }
        });
      });

      report.assessmentTypes.forEach(function (type) {
        report.students.forEach(function (student) {
          const mark = student.assessmentValues ? student.assessmentValues[type.key] : null;
          if (mark && mark.type === 'grade' && (mark.value < 0 || mark.value > 100)) {
            result.badAssessment.push({ report: report, type: type, student: student, value: mark.value });
          }
        });
      });
    });

    return result;
  }

  function collectAttendanceQuality() {
    const summary = { u: 0, n: 0, perSubject: [], excess: [] };
    if (!state.subjectReports) return summary;

    Object.keys(state.subjectReports).forEach(function (key) {
      const report = state.subjectReports[key];
      let u = 0;
      let n = 0;

      report.students.forEach(function (student) {
        const absences = student.absences || 0;
        u += absences;
        let notdone = 0;
        Object.keys(student.topicValues || {}).forEach(function (topicId) {
          const mark = student.topicValues[topicId];
          if (mark && mark.type === 'notdone') notdone += 1;
        });
        n += notdone;
        if (report.conducted != null && absences > report.conducted) {
          summary.excess.push({ report: report, student: student, value: absences, conducted: report.conducted });
        }
      });

      if (u || n) summary.perSubject.push({ report: report, u: u, n: n });
      summary.u += u;
      summary.n += n;
    });

    return summary;
  }

  function renderQuality() {
    const container = $('#quality-grid');
    if (!container) return;

    const model = state.model;
    const cards = [];
    const topicIssues = state.subjectReports ? collectTopicQualityIssues() : null;
    const attendance = state.subjectReports ? collectAttendanceQuality() : null;

    const scoreIssues = [];
    model.outliers.forEach(function (item) {
      scoreIssues.push({
        title: item.student.name + ' · ' + item.subject.name,
        value: fmt1(item.value),
        note: 'выше 120 — не входит в учебный рейтинг',
        warn: true,
      });
    });
    model.aboveHundred.forEach(function (item) {
      scoreIssues.push({
        title: item.student.name + ' · ' + item.subject.name,
        value: fmt1(item.value),
        note: 'выше 100, но ниже 120 — учитывается',
        warn: false,
      });
    });
    model.negativeScores.forEach(function (item) {
      scoreIssues.push({
        title: item.student.name + ' · ' + item.subject.name,
        value: fmt1(item.value),
        note: 'отрицательный балл',
        warn: true,
      });
    });

    if (scoreIssues.length) {
      cards.push('<article class="quality-card quality-card--warn">' +
        '<h3>Аномалии в оценках</h3>' +
        '<ul class="quality-list">' + scoreIssues.slice(0, 8).map(function (item) {
          return '<li><span>' + escapeHtml(item.title) + '<small>' + escapeHtml(item.note) + '</small></span><strong>' + item.value + '</strong></li>';
        }).join('') + '</ul>' +
        (scoreIssues.length > 8 ? '<p class="quality-empty">Ещё ' + (scoreIssues.length - 8) + ' ' + plural(scoreIssues.length - 8, 'значение', 'значения', 'значений') + '.</p>' : '') +
        '<p class="quality-empty">Баллы выше 120 исключаются из учебного рейтинга. Баллы 100–120 учитываются, но проверьте их в первоисточнике.</p>' +
        '</article>');
    } else {
      cards.push('<article class="quality-card"><h3>Аномалии в оценках</h3><p class="quality-empty">Баллов выше 100, отрицательных значений и пропусков в шкале не найдено.</p></article>');
    }

    const gapRows = [];
    const missingByStudent = new Map();
    model.missing.forEach(function (item) {
      if (!missingByStudent.has(item.student.name)) missingByStudent.set(item.student.name, []);
      missingByStudent.get(item.student.name).push(item.subject.short || item.subject.name);
    });
    missingByStudent.forEach(function (subjects, name) {
      gapRows.push({ title: name, value: subjects.join(', '), note: 'есть I четверть, нет II' });
    });
    model.missingI.forEach(function (item) {
      gapRows.push({ title: item.student.name, value: item.subject.short || item.subject.name, note: 'есть II четверть, нет I' });
    });
    model.missingBoth.forEach(function (item) {
      gapRows.push({ title: item.student.name, value: item.subject.short || item.subject.name, note: 'нет оценок за I и II четверть' });
    });
    model.noAcademic.forEach(function (student) {
      gapRows.push({ title: student.name, value: '—', note: 'нет ни одной учебной оценки' });
    });
    model.withoutI.forEach(function (student) {
      gapRows.push({ title: student.name, value: '—', note: 'нет данных за I четверть' });
    });

    if (gapRows.length) {
      cards.push('<article class="quality-card quality-card--warn">' +
        '<h3>Пропуски и пустые поля</h3>' +
        '<ul class="quality-list">' + gapRows.slice(0, 8).map(function (item) {
          return '<li><span>' + escapeHtml(item.title) + '<small>' + escapeHtml(item.note) + '</small></span><strong>' + escapeHtml(item.value) + '</strong></li>';
        }).join('') + '</ul>' +
        (gapRows.length > 8 ? '<p class="quality-empty">Ещё ' + (gapRows.length - 8) + ' ' + plural(gapRows.length - 8, 'запись', 'записи', 'записей') + '.</p>' : '') +
        '<p class="quality-empty">Пустое поле не заменяется нулём: ученик не участвует в среднем по этому предмету.</p>' +
        '</article>');
    } else {
      cards.push('<article class="quality-card"><h3>Пропуски и пустые поля</h3><p class="quality-empty">Не найдено: у всех учеников есть оценки за I и II по своим предметам, пустых имён и дублей нет.</p></article>');
    }

    if (model.duplicateNames.length || model.emptyNames.length) {
      const nameRows = model.duplicateNames.map(function (item) {
        return '<li><span>' + escapeHtml(item.name) + '<small>встречается несколько раз</small></span><strong>' + item.count + '</strong></li>';
      }).concat(model.emptyNames.map(function (student) {
        return '<li><span>Без имени<small>проверьте строку в таблице</small></span><strong>' + (student.index + 1) + '</strong></li>';
      })).join('');
      cards.push('<article class="quality-card quality-card--warn"><h3>Имена и дубли</h3><ul class="quality-list">' + nameRows + '</ul>' +
        '<p class="quality-empty">Дубли и пустые имена могут склеить или потерять ученика при расчёте рейтинга.</p></article>');
    }

    if (model.englishGroups.length) {
      const groupList = model.englishGroups.map(function (group) {
        return '<li><span>' + escapeHtml(group.subject.name) + '<small>отдельная группа</small></span><strong>' + group.students.length + ' уч.</strong></li>';
      }).join('');
      const groupWarnings = [];
      if (model.bothEnglish.length) groupWarnings.push('В обеих группах: ' + model.bothEnglish.map(function (s) { return s.name; }).join(', ') + '.');
      if (model.noEnglish.length) groupWarnings.push('Ни в одной группе: ' + model.noEnglish.map(function (s) { return s.name; }).join(', ') + '.');
      cards.push('<article class="quality-card' + (groupWarnings.length ? ' quality-card--warn' : '') + '">' +
        '<h3>Английский: две группы</h3><ul class="quality-list">' + groupList + '</ul>' +
        '<p class="quality-empty">Класс делится на две группы. Ученик оценивается только в своей группе; отсутствие второго английского не считается пропуском и не влияет на учебный рейтинг.</p>' +
        (groupWarnings.length ? '<p class="quality-empty">' + escapeHtml(groupWarnings.join(' ')) + '</p>' : '') +
        '</article>');
    }

    if (topicIssues) {
      const topicRows = [];
      topicIssues.overMax.forEach(function (item) {
        topicRows.push({ title: item.student.name + ' · ' + item.report.name, value: fmt1(item.value) + ' / ' + fmt1(item.max), note: 'балл выше максимума за тему: ' + item.topic.title, warn: true });
      });
      topicIssues.missingMax.forEach(function (item) {
        topicRows.push({ title: item.student.name + ' · ' + item.report.name, value: fmt1(item.value), note: 'нет максимума за тему: ' + item.topic.title, warn: true });
      });
      topicIssues.negative.forEach(function (item) {
        topicRows.push({ title: item.student.name + ' · ' + item.report.name, value: fmt1(item.value), note: 'отрицательный балл за тему: ' + item.topic.title, warn: true });
      });
      topicIssues.badAssessment.forEach(function (item) {
        topicRows.push({ title: item.student.name + ' · ' + item.report.name, value: fmt1(item.value), note: 'тип работы «' + item.type.label + '» вне шкалы 0–100', warn: true });
      });
      topicIssues.noTopics.forEach(function (report) {
        topicRows.push({ title: report.name, value: '—', note: 'в листе нет тем уроков', warn: false });
      });

      if (topicRows.length) {
        cards.push('<article class="quality-card quality-card--warn"><h3>Темы и баллы</h3><ul class="quality-list">' +
          topicRows.slice(0, 8).map(function (item) {
            return '<li><span>' + escapeHtml(item.title) + '<small>' + escapeHtml(item.note) + '</small></span><strong>' + escapeHtml(item.value) + '</strong></li>';
          }).join('') + '</ul>' +
          (topicRows.length > 8 ? '<p class="quality-empty">Ещё ' + (topicRows.length - 8) + ' ' + plural(topicRows.length - 8, 'запись', 'записи', 'записей') + '.</p>' : '') +
          '<p class="quality-empty">Балл выше максимума или отсутствие максимума искажает процент по теме.</p></article>');
      } else {
        cards.push('<article class="quality-card"><h3>Темы и баллы</h3><p class="quality-empty">В темах не найдено баллов выше максимума, отрицательных значений и ошибок шкалы.</p></article>');
      }
    }

    if (attendance) {
      const attendanceRows = attendance.perSubject.slice(0, 8).map(function (item) {
        return '<li><span>' + escapeHtml(item.report.name) + '<small>«у» — уважительная причина, «н» — без уважительной</small></span><strong>' + item.u + ' у · ' + item.n + ' н</strong></li>';
      }).join('');
      const excessRows = attendance.excess.slice(0, 5).map(function (item) {
        return '<li><span>' + escapeHtml(item.student.name) + ' · ' + escapeHtml(item.report.name) + '<small>пропусков больше, чем проведено уроков (' + item.conducted + ')</small></span><strong>' + item.value + '</strong></li>';
      }).join('');
      cards.push('<article class="quality-card' + (attendance.excess.length ? ' quality-card--warn' : '') + '">' +
        '<h3>Посещаемость</h3>' +
        '<p class="quality-empty">Сумма по загруженным предметам: <strong>' + attendance.u + ' у</strong> и <strong>' + attendance.n + ' н</strong>. Одно и то же отсутствие может учитываться в нескольких предметах. «у» — по уважительной причине, «н» — без уважительной.</p>' +
        (attendanceRows ? '<ul class="quality-list">' + attendanceRows + '</ul>' : '') +
        (excessRows ? '<ul class="quality-list">' + excessRows + '</ul>' : '') +
        '</article>');
    }

    if (model.inactiveSubjects.length) {
      cards.push('<article class="quality-card">' +
        '<h3>Без оценок за II четверть</h3>' +
        '<ul class="quality-list">' + model.inactiveSubjects.map(function (subject) {
          return '<li><span>' + escapeHtml(subject.name) + '</span><strong>нет данных</strong></li>';
        }).join('') + '</ul>' +
        '<p class="quality-empty">Эти предметы не входят в учебный рейтинг, пока по ним нет оценок.</p>' +
        '</article>');
    }

    if (state.subjectStatus === 'loading' && !state.subjectReports) {
      cards.push('<article class="quality-card"><h3>Предметные листы</h3><p class="quality-empty">Загружаем темы уроков…</p></article>');
    } else if (state.subjectErrors.length) {
      cards.push('<article class="quality-card quality-card--warn">' +
        '<h3>Ошибки загрузки тем</h3><ul class="quality-list">' + state.subjectErrors.map(function (item) {
          return '<li><span>' + escapeHtml(item.name) + '</span><strong>ошибка</strong></li>';
        }).join('') + '</ul>' +
        '<p class="quality-empty">Сводные оценки при этом работают; темы можно обновить позже.</p>' +
        '</article>');
    }

    if (!cards.length) {
      cards.push('<article class="quality-card"><h3>Проверка пройдена</h3><p class="quality-empty">Аномалий и пропусков не найдено.</p></article>');
    }

    container.innerHTML = cards.join('');
  }

  function renderProblems() {
    const container = $('#problem-topics');
    if (!container) return;

    if (!state.subjectReports) {
      if (state.subjectStatus === 'loading') {
        container.innerHTML = '<div class="report-empty">Загружаем темы уроков…</div>';
      } else if (state.subjectStatus === 'error') {
        container.innerHTML = '<div class="report-empty">Не удалось загрузить темы. Проверьте интернет и нажмите «Обновить».</div>';
      } else {
        container.innerHTML = '<div class="report-empty">Темы ещё не загружены. Нажмите «Обновить» в шапке.</div>';
      }
      return;
    }

    state.problemTopics = computeProblemTopics();
    if (!state.problemTopics.length) {
      container.innerHTML = '<div class="report-empty">Проблемных тем не найдено.</div>';
      return;
    }

    container.innerHTML = state.problemTopics.map(function (item) {
      return '<button type="button" class="problem-card" data-subject="' + item.subjectKey + '" data-topic="' + item.topic.id + '">' +
        '<span class="problem-card__subject">' + escapeHtml(item.subjectName) + '</span>' +
        '<span class="problem-card__title">' + escapeHtml(item.topic.title) + '</span>' +
        '<span class="problem-card__meta">' +
          '<span class="problem-card__value">' + (item.stats.avg == null ? '—' : fmt1(item.stats.avg) + '%') + '</span>' +
          '<span>' + item.stats.grades + ' раб. · ' + item.stats.absent + ' у · ' + item.stats.notdone + ' н</span>' +
        '</span>' +
      '</button>';
    }).join('');
  }

  function computeProblemTopics() {
    if (!state.subjectReports) return [];
    const candidates = [];

    Object.keys(state.subjectReports).forEach(function (key) {
      const report = state.subjectReports[key];
      report.topics.forEach(function (topic) {
        const stats = topicStats(report, topic);
        if (stats.grades >= 3 && stats.avg != null) {
          candidates.push({
            subjectKey: key,
            subjectName: report.name,
            topic: topic,
            stats: stats,
          });
        }
      });
    });

    const byAverage = candidates.slice().sort(function (a, b) { return a.stats.avg - b.stats.avg; }).slice(0, 9);
    const byAbsence = candidates.slice()
      .filter(function (item) { return item.stats.absent + item.stats.notdone >= 5; })
      .sort(function (a, b) { return (b.stats.absent + b.stats.notdone) - (a.stats.absent + a.stats.notdone); })
      .slice(0, 3);

    const result = [];
    const seen = {};
    byAverage.concat(byAbsence).forEach(function (item) {
      const id = item.subjectKey + ':' + item.topic.id;
      if (seen[id]) return;
      seen[id] = true;
      result.push(item);
    });

    return result.slice(0, 10);
  }

  function isProblemTopic(subjectKey, topicId) {
    return state.problemTopics ? state.problemTopics.some(function (item) {
      return item.subjectKey === subjectKey && item.topic.id === topicId;
    }) : false;
  }

  function renderDataWarning() {
    const node = $('#data-warning');
    if (!node) return;

    const outliers = state.model.outliers;
    if (!outliers.length) {
      node.hidden = true;
      return;
    }

    node.hidden = false;
    node.textContent = 'Проверьте исходные данные: ' + outliers.map(function (item) {
      return 'в строке «' + item.student.name + '» по предмету «' + item.subject.name + '» указано ' + fmt1(item.value);
    }).join('; ') + '. Значение выше 120 не учитывается в учебном рейтинге, но входит в общий.';
  }

  function renderUpdates() {
    const diffPanel = $('#diff-panel');
    const historyPanel = $('#history-panel');

    if (diffPanel) {
      let html = '<p class="panel__kicker">С прошлого обновления</p>';

      if (state.diffStatus === 'idle') {
        html += '<p class="quality-empty">Нажмите «Обновить», чтобы проверить изменения.</p>';
      } else if (state.diffStatus === 'first') {
        html += '<p class="quality-empty">Первый запуск — история начнётся со следующего обновления.</p>';
      } else if (state.diffStatus === 'none') {
        html += '<p class="quality-empty">Изменений нет.</p>';
      } else {
        html += '<ul class="diff-list">' + state.diff.map(function (item) {
          return '<li class="diff-item diff-item--' + item.type + '">' +
            '<span>' + escapeHtml(item.text) + '</span>' +
            (item.value ? '<strong>' + escapeHtml(item.value) + '</strong>' : '') +
            '</li>';
        }).join('') + '</ul>';
      }

      if (state.lastRefreshAt) {
        html += '<p class="history-value">Проверено: ' + formatTime(state.lastRefreshAt) + '</p>';
      }

      diffPanel.innerHTML = html;
    }

    if (historyPanel) {
      const points = state.history.slice(-12);
      let html = '<p class="panel__kicker">История среднего балла</p>';

      if (points.length < 2) {
        html += '<p class="quality-empty">История начнёт собираться после нескольких обновлений с изменениями.</p>';
      } else {
        const values = points.map(function (point) { return point.academic; });
        const min = Math.min.apply(null, values) - 1;
        const max = Math.max.apply(null, values) + 1;
        const range = Math.max(max - min, 1);

        html += '<div class="history-bars">' + points.map(function (point) {
          const height = 40 + ((point.academic - min) / range) * 100;
          return '<div class="history-bar" style="height: ' + height + 'px" title="' +
            escapeHtml(formatTime(point.at)) + ': ' + fmt1(point.academic) + '">' +
            '<span>' + escapeHtml(formatDateShort(point.at)) + '</span></div>';
        }).join('') + '</div>';
      }

      historyPanel.innerHTML = html;
    }
  }

  function renderFooter() {
    const node = $('#footer-updated');
    if (!node) return;

    const updated = state.data && state.data.meta ? state.data.meta.updated : FALLBACK.meta.updated;
    node.textContent = 'Данные на ' + updated + ' · обезличенная версия';
  }

  /* =========================================================
     Карточка ученика
     ========================================================= */
  function renderStudentCard(student) {
    const model = state.model;
    const stats = model.classStats;
    const subjects = model.academicSubjects.map(function (subject) {
      const score = student.scores[subject.key] || {};
      const stat = model.subjectStats.find(function (item) { return item.key === subject.key; });
      return {
        key: subject.key,
        name: subject.name,
        short: subject.short || subject.name,
        i: score.i,
        ii: score.ii,
        delta: score.ii != null && score.i != null ? score.ii - score.i : null,
        classAvg: stat ? stat.avgII : null,
      };
    });

    const withScores = subjects.filter(function (subject) {
      return subject.ii != null && subject.ii >= 0 && subject.ii <= 120;
    });
    const strengths = withScores.slice().sort(function (a, b) { return b.ii - a.ii; }).slice(0, 3);
    const weaknesses = withScores.slice().sort(function (a, b) { return a.ii - b.ii; }).slice(0, 3);
    const growth = withScores.filter(function (subject) {
      return subject.delta != null && subject.delta > 0.05;
    }).sort(function (a, b) { return b.delta - a.delta; }).slice(0, 3);

    const strengthChips = strengths.map(function (subject) {
      return '<span class="chip chip--strength">' + escapeHtml(subject.name) + ' · ' + fmt1(subject.ii) + '</span>';
    }).join('');

    const weakChips = weaknesses.map(function (subject) {
      return '<span class="chip chip--subject">' + escapeHtml(subject.name) + ' · ' + fmt1(subject.ii) + '</span>';
    }).join('');

    const growthChips = growth.length
      ? growth.map(function (subject) {
        return '<span class="chip chip--growth">' + escapeHtml(subject.name) + ' · ' + fmtDelta(subject.delta) + '</span>';
      }).join('')
      : '<span class="chip chip--muted">Пока без заметного роста</span>';

    const englishCount = model.englishGroups.filter(function (group) {
      return group.students.some(function (item) { return item.index === student.index; });
    }).length;
    const expectedSubjects = model.academicSubjects.length - (englishCount === 1 ? 1 : 0);

    const rows = subjects.map(function (subject) {
      if (subject.ii == null) {
        const isEnglish = subject.key === 'english1' || subject.key === 'english2';
        const otherGroup = isEnglish && englishCount === 1;
        return '<div class="profile-subject">' +
          '<div class="profile-subject__top">' +
            '<span class="profile-subject__name">' + escapeHtml(subject.name) + '</span>' +
            '<span class="profile-subject__value">—</span>' +
          '</div>' +
          '<p class="profile-subject__empty">' + (otherGroup ? 'Другая группа английского' : 'Нет оценки за II четверть') + '</p>' +
        '</div>';
      }

      const pct = clamp(subject.ii, 0, 100);
      const avgPct = subject.classAvg == null ? 0 : clamp(subject.classAvg, 0, 100);
      const overflow = subject.ii > 120;

      return '<div class="profile-subject">' +
        '<div class="profile-subject__top">' +
          '<span class="profile-subject__name">' + escapeHtml(subject.name) + '</span>' +
          '<span class="profile-subject__value">' + fmt1(subject.ii) + (overflow ? '<span class="overflow-badge">аномалия</span>' : '') + '</span>' +
        '</div>' +
        '<div class="profile-subject__track" role="img" aria-label="' + escapeHtml(subject.name) + ': ' + fmt1(subject.ii) + ' баллов, средний балл класса ' + fmt1(subject.classAvg) + '">' +
          '<span class="profile-subject__bar' + (overflow ? ' is-overflow' : '') + '" style="width: ' + pct + '%"></span>' +
          '<span class="profile-subject__avg" style="left: ' + avgPct + '%"></span>' +
        '</div>' +
        '<div class="profile-subject__meta">' +
          '<span>1-я четверть: ' + fmt1(subject.i) + '</span>' +
          '<span class="delta ' + deltaClass(subject.delta) + '">' + fmtDelta(subject.delta) + '</span>' +
          '<span>класс: ' + fmt1(subject.classAvg) + '</span>' +
        '</div>' +
        '</div>';
    }).join('');

    const outlier = subjects.find(function (subject) { return subject.ii != null && subject.ii > 120; });
    const outlierWarning = outlier
      ? '<p class="profile-warning">В исходных данных по предмету «' + escapeHtml(outlier.name) + '» указано ' + fmt1(outlier.ii) +
        ' — выше обычной шкалы. Возможно, это бонусные баллы или опечатка; значение показано как есть и не участвует в учебном рейтинге.</p>'
      : '';

    const topicsHtml = renderStudentTopics(student);
    const rankTone = student.rankChangeOfficial > 0 ? 'up' : student.rankChangeOfficial < 0 ? 'down' : 'flat';
    const rankText = student.rankChangeOfficial == null ? '—' : (student.rankChangeOfficial > 0 ? '+' : student.rankChangeOfficial < 0 ? '−' : '') + Math.abs(student.rankChangeOfficial);
    const deltaTone = valueTone(student.deltaOfficial);

    return '<div class="profile">' +
        '<div class="profile__avatar" style="--hue: ' + hueFor(student.academicII) + '" aria-hidden="true">' + escapeHtml(initials(student.name)) + '</div>' +
        '<div>' +
          '<p class="profile__meta">' + student.officialRank + '-е место в общем рейтинге · ' + student.academicRank + '-е по учебному · ' +
            student.available + ' из ' + expectedSubjects + ' предметов</p>' +
          '<h2 class="profile__name">' + escapeHtml(student.name) + '</h2>' +
        '</div>' +
        '<div class="profile__actions">' +
          '<button type="button" class="btn--soft" data-print-student>Печать / PDF</button>' +
        '</div>' +
      '</div>' +
      '<div class="profile-stats">' +
        '<div class="profile-stat"><span class="profile-stat__label">Общий</span><strong class="profile-stat__value">' + fmt1(student.officialII) + '</strong></div>' +
        '<div class="profile-stat"><span class="profile-stat__label">Учебный</span><strong class="profile-stat__value">' + fmt1(student.academicII) + '</strong></div>' +
        '<div class="profile-stat"><span class="profile-stat__label">Динамика</span><strong class="profile-stat__value profile-stat__value--' + deltaTone + '">' + fmtDelta(student.deltaOfficial) + '</strong></div>' +
        '<div class="profile-stat"><span class="profile-stat__label">Место</span><strong class="profile-stat__value">' + student.officialRank + ' из ' + model.students.length + '</strong></div>' +
        '<div class="profile-stat"><span class="profile-stat__label">Δ места</span><strong class="profile-stat__value profile-stat__value--' + rankTone + '">' + rankText + '</strong></div>' +
        '<div class="profile-stat"><span class="profile-stat__label">Поведение</span><strong class="profile-stat__value">' + fmt1(student.behavior) + '</strong></div>' +
      '</div>' +
      renderRadar(student) +
      '<section class="profile-section"><h3>Сильные стороны</h3><div class="chip-list">' + strengthChips + '</div></section>' +
      '<section class="profile-section"><h3>Быстрый рост</h3><div class="chip-list">' + growthChips + '</div></section>' +
      '<section class="profile-section"><h3>Где есть запас</h3><div class="chip-list">' + weakChips + '</div></section>' +
      renderStudentWeakTopics(student) +
      renderStudentAbsences(student) +
      '<section class="profile-section"><h3>Предметы и темы</h3>' + topicsHtml + '</section>' +
      '<section class="profile-section"><h3>Все учебные предметы</h3><div class="profile-subjects">' + rows + '</div></section>' +
      outlierWarning +
      '<p class="profile-note">Полоса — балл ученика, вертикальная метка — средний балл класса. Шкала 0–100; ПЖШ и физкультура не входят в учебный рейтинг. Английский 1 и 2 — две группы: ученик оценивается только в своей. Физкультура: ' + fmt1(student.sport) + '.</p>';
  }

  function renderStudentTopics(student) {
    if (!state.subjectReports) {
      if (state.subjectStatus === 'loading') {
        return '<p class="quality-empty">Загружаем темы уроков…</p>';
      }
      return '<p class="quality-empty">Темы ещё не загружены. Нажмите «Обновить» в шапке.</p>';
    }

    const rows = state.model.academicSubjects.map(function (subject) {
      const report = state.subjectReports[subject.key];
      if (!report) {
        return '<div class="topic-link"><span>' + escapeHtml(subject.name) + '</span><span>нет листа</span><span>—</span></div>';
      }

      const reportStudent = report.students.find(function (item) { return item.name === student.name; });
      if (!reportStudent) {
        const isEnglish = subject.key === 'english1' || subject.key === 'english2';
        return '<div class="topic-link"><span>' + escapeHtml(subject.name) + '</span><span>' + (isEnglish ? 'другая группа' : 'нет в этом листе') + '</span><span>—</span></div>';
      }

      const values = Object.keys(reportStudent.topicValues).map(function (key) { return reportStudent.topicValues[key]; });
      const grades = values.filter(function (mark) { return mark && mark.type === 'grade'; }).length;
      const absences = reportStudent.absences || 0;
      const notdone = countNotdone(reportStudent);
      const extras = [];
      if (absences) extras.push(absences + ' у');
      if (notdone) extras.push(notdone + ' н');

      return '<button type="button" class="topic-link" data-subject="' + subject.key + '" data-student-name="' + escapeHtml(student.name) + '" data-from-student="true">' +
        '<span>' + escapeHtml(subject.name) + '</span>' +
        '<span>' + report.topics.length + ' ' + plural(report.topics.length, 'тема', 'темы', 'тем') + ' · ' + grades + ' ' + plural(grades, 'работа', 'работы', 'работ') + (extras.length ? ' · ' + extras.join(' · ') : '') + '</span>' +
        '<span>→</span>' +
        '</button>';
    }).join('');

    return '<div class="student-topics">' + rows + '</div>';
  }

  function studentSubjectReports(student) {
    if (!state.subjectReports) return null;
    return state.model.academicSubjects.map(function (subject) {
      const report = state.subjectReports[subject.key];
      const reportStudent = report && report.students.find(function (item) { return item.name === student.name; });
      return reportStudent ? { subject: subject, report: report, reportStudent: reportStudent } : null;
    }).filter(Boolean);
  }

  function countNotdone(reportStudent) {
    return Object.keys(reportStudent.topicValues || {}).filter(function (topicId) {
      const mark = reportStudent.topicValues[topicId];
      return mark && mark.type === 'notdone';
    }).length;
  }

  function renderStudentAbsences(student) {
    if (!state.subjectReports) {
      return '<section class="profile-section"><h3>Пропуски</h3>' +
        '<p class="quality-empty">' + (state.subjectStatus === 'loading' ? 'Загружаем данные о пропусках…' : 'Данные о пропусках не загружены. Нажмите «Обновить» в шапке.') + '</p></section>';
    }

    const rows = studentSubjectReports(student).map(function (item) {
      return {
        subject: item.subject,
        u: item.reportStudent.absences || 0,
        n: countNotdone(item.reportStudent),
      };
    }).filter(function (item) {
      return item.u > 0 || item.n > 0;
    }).sort(function (a, b) {
      return (b.u + b.n) - (a.u + a.n);
    });

    const totalU = sum(rows.map(function (item) { return item.u; }));
    const totalN = sum(rows.map(function (item) { return item.n; }));
    const list = rows.length
      ? '<div class="absence-list">' + rows.map(function (item) {
        return '<div class="absence-row"><span>' + escapeHtml(item.subject.name) + '</span><strong>' +
          fmt0(item.u) + ' у · ' + fmt0(item.n) + ' н</strong></div>';
      }).join('') + '</div>'
      : '<p class="quality-empty">Пропусков нет.</p>';

    return '<section class="profile-section"><h3>Пропуски</h3>' +
      '<div class="absence-total"><strong>' + fmt0(totalU) + '</strong><span>у</span>' +
      '<span class="absence-total__sep">·</span><strong>' + fmt0(totalN) + '</strong><span>н за четверть</span></div>' +
      list +
      '<p class="profile-section__hint">«у» — пропуск по уважительной причине, «н» — без уважительной.</p>' +
      '</section>';
  }

  function renderStudentWeakTopics(student) {
    if (!state.subjectReports) {
      return '<section class="profile-section"><h3>Плохо усвоенные темы</h3>' +
        '<p class="quality-empty">' + (state.subjectStatus === 'loading' ? 'Загружаем темы уроков…' : 'Темы не загружены. Нажмите «Обновить» в шапке.') + '</p></section>';
    }

    const weak = [];
    studentSubjectReports(student).forEach(function (item) {
      item.report.topics.forEach(function (topic) {
        const mark = item.reportStudent.topicValues ? item.reportStudent.topicValues[topic.id] : null;
        const percentage = markPercentage(mark, topic);
        if (percentage != null && percentage < 70) {
          weak.push({ subject: item.subject, report: item.report, topic: topic, percentage: percentage });
        }
      });
    });

    weak.sort(function (a, b) {
      return a.percentage - b.percentage;
    });

    const items = weak.slice(0, 8);
    const list = items.length
      ? '<div class="weak-topics">' + items.map(function (item) {
        return '<button type="button" class="weak-topic" data-subject="' + item.report.key + '" data-topic="' + item.topic.id + '" ' +
          'data-student-name="' + escapeHtml(student.name) + '" data-from-student="true">' +
          '<span class="weak-topic__subject">' + escapeHtml(item.subject.name) + '</span>' +
          '<span class="weak-topic__value">' + fmt1(item.percentage) + '%</span>' +
          '<span class="weak-topic__title">' + escapeHtml(item.topic.title) + '</span>' +
          '</button>';
      }).join('') + '</div>'
      : '<p class="quality-empty">Тем с баллом ниже 70% нет.</p>';

    return '<section class="profile-section"><h3>Плохо усвоенные темы</h3>' +
      '<p class="profile-section__hint">Балл ниже 70% от максимума за тему — от худшего к лучшему.</p>' +
      list +
      '</section>';
  }

  function renderRadar(student) {
    const entries = state.model.academicSubjects.map(function (subject) {
      const score = student.scores[subject.key] || {};
      const value = score.ii;
      if (value == null || value > 120) return null;
      const stat = state.model.subjectStats.find(function (item) { return item.key === subject.key; });
      return {
        label: RADAR_SHORT[subject.key] || subject.short || subject.name,
        value: clamp(value, 0, 100),
        classAvg: stat && stat.avgII != null ? clamp(stat.avgII, 0, 100) : 0,
      };
    }).filter(Boolean);

    if (entries.length < 3) {
      return '<p class="quality-empty">Недостаточно данных для радара.</p>';
    }

    const size = 340;
    const height = 320;
    const cx = 170;
    const cy = 155;
    const radius = 105;
    const count = entries.length;

    function point(value, index) {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
      const distance = (radius * value) / 100;
      return {
        x: cx + Math.cos(angle) * distance,
        y: cy + Math.sin(angle) * distance,
      };
    }

    function polygon(values) {
      return values.map(function (value, index) {
        const p = point(value, index);
        return p.x.toFixed(1) + ',' + p.y.toFixed(1);
      }).join(' ');
    }

    const levels = [25, 50, 75, 100];
    const grid = levels.map(function (level) {
      return '<polygon points="' + polygon(new Array(count).fill(level)) + '" fill="none" stroke="var(--border)" stroke-width="1"/>';
    }).join('');

    const axes = entries.map(function (entry, index) {
      const p = point(100, index);
      return '<line x1="' + cx + '" y1="' + cy + '" x2="' + p.x.toFixed(1) + '" y2="' + p.y.toFixed(1) + '" stroke="var(--border)" stroke-width="1"/>';
    }).join('');

    const labels = entries.map(function (entry, index) {
      const p = point(118, index);
      const anchor = p.x < cx - 8 ? 'end' : p.x > cx + 8 ? 'start' : 'middle';
      return '<text x="' + p.x.toFixed(1) + '" y="' + p.y.toFixed(1) + '" fill="var(--muted)" font-size="9" text-anchor="' + anchor + '" dominant-baseline="middle">' +
        escapeHtml(entry.label) + '</text>';
    }).join('');

    const studentPoints = polygon(entries.map(function (entry) { return entry.value; }));
    const classPoints = polygon(entries.map(function (entry) { return entry.classAvg; }));

    const dots = entries.map(function (entry, index) {
      const p = point(entry.value, index);
      return '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="2.5" fill="var(--primary)"/>';
    }).join('');

    return '<div class="radar-wrap">' +
      '<svg class="radar-chart" viewBox="0 0 ' + size + ' ' + height + '" role="img" aria-label="Радар по учебным предметам: ученик и средний балл класса">' +
        grid + axes +
        '<polygon points="' + classPoints + '" fill="none" stroke="var(--muted)" stroke-width="1.4" stroke-dasharray="4 4" opacity="0.8"/>' +
        '<polygon points="' + studentPoints + '" fill="var(--primary)" fill-opacity="0.16" stroke="var(--primary)" stroke-width="2"/>' +
        dots + labels +
      '</svg>' +
      '<div class="radar-legend">' +
        '<span><span class="radar-swatch"></span> ученик</span>' +
        '<span><span class="radar-swatch radar-swatch--class"></span> средний балл класса</span>' +
      '</div>' +
    '</div>';
  }

  /* =========================================================
     Отчёты по предметам и темам
     ========================================================= */
  function markPercentage(mark, topic) {
    if (!mark || mark.type !== 'grade' || mark.value < 0) return null;
    if (topic && topic.maxPoints && topic.maxPoints > 0) {
      return Math.min(100, (mark.value / topic.maxPoints) * 100);
    }
    return mark.value <= 100 ? mark.value : null;
  }

  function topicStats(report, topic) {
    const values = report.students.map(function (student) {
      return student.topicValues ? student.topicValues[topic.id] : null;
    });
    const numericMarks = values.filter(function (mark) { return mark && mark.type === 'grade' && mark.value >= 0; });
    const percentages = numericMarks.map(function (mark) {
      return markPercentage(mark, topic);
    }).filter(function (value) { return value != null; });
    const absent = values.filter(function (mark) { return mark && mark.type === 'absent'; }).length;
    const notdone = values.filter(function (mark) { return mark && mark.type === 'notdone'; }).length;
    const notEmpty = values.filter(function (mark) { return mark != null; }).length;
    return {
      avg: mean(percentages),
      grades: numericMarks.length,
      absent: absent,
      notdone: notdone,
      blank: Math.max(report.students.length - notEmpty, 0),
      values: values,
      percentages: percentages,
    };
  }

  function assessmentStats(report, type) {
    const values = report.students.map(function (student) {
      return student.assessmentValues ? student.assessmentValues[type.key] : null;
    });
    const grades = values.filter(function (mark) {
      return mark && mark.type === 'grade' && mark.value >= 0 && mark.value <= 100;
    }).map(function (mark) { return mark.value; });
    const absent = values.filter(function (mark) { return mark && mark.type === 'absent'; }).length;
    return {
      avg: mean(grades),
      grades: grades.length,
      absent: absent,
    };
  }

  function markTone(percentage) {
    if (percentage == null) return 'mark--empty';
    if (percentage >= 85) return 'mark--5';
    if (percentage >= 70) return 'mark--4';
    if (percentage >= 50) return 'mark--3';
    return 'mark--2';
  }

  function topicMarkLabel(mark, topic) {
    if (!mark) return '—';
    if (mark.type === 'grade') {
      return fmt1(mark.value) + (topic && topic.maxPoints ? ' / ' + fmt0(topic.maxPoints) : '');
    }
    if (mark.type === 'absent') return 'у';
    if (mark.type === 'notdone') return 'н';
    return mark.value;
  }

  function topicMarkClass(mark, topic) {
    if (!mark) return 'mark--empty';
    if (mark.type === 'absent' || mark.type === 'notdone') return 'mark--absent';
    return markTone(markPercentage(mark, topic));
  }

  function renderReport() {
    const content = $('#report-content');
    if (!content) return;

    const view = state.reportView;
    if (!view) {
      content.innerHTML = '<div class="report-empty">Отчёт не выбран.</div>';
      return;
    }

    const report = state.subjectReports ? state.subjectReports[view.subjectKey] : null;
    if (!report) {
      content.innerHTML = '<div class="report-empty">' +
        (state.subjectStatus === 'loading' ? 'Загружаем темы уроков…' : 'Нет данных по темам. Проверьте интернет и нажмите «Обновить».') +
        '</div>';
      return;
    }

    if (view.type === 'topic') {
      const topic = report.topics.find(function (item) { return item.id === view.topicId; });
      if (topic) {
        content.innerHTML = renderTopicReport(report, topic, view);
        return;
      }
    }

    content.innerHTML = renderSubjectReport(report, view);
  }

  function renderSubjectReport(report, view) {
    const stat = state.model.subjectStats.find(function (item) { return item.key === report.key; });
    const avgII = stat && stat.avgII != null ? stat.avgII : mean(report.students.map(function (student) { return student.ii; }));
    const avgI = stat && stat.avgI != null ? stat.avgI : mean(report.students.map(function (student) { return student.i; }));
    const delta = avgII != null && avgI != null ? avgII - avgI : null;
    const extraAvg = mean(report.students.map(function (student) { return student.extraPoints; }));
    const absences = sum(report.students.map(function (student) { return student.absences; }));
    const missed = sum(report.students.map(function (student) { return student.missedWorks; }));
    const studentName = view.studentName || null;
    const studentRow = studentName ? report.students.find(function (student) { return student.name === studentName; }) : null;

    const assessmentCards = report.assessmentTypes.map(function (type) {
      const stats = assessmentStats(report, type);
      return '<div class="assessment-card">' +
        '<span class="assessment-card__label">' + escapeHtml(type.label) + '</span>' +
        '<span class="assessment-card__value">' + (stats.avg == null ? '—' : fmt1(stats.avg) + '%') + '</span>' +
        '<span class="assessment-card__label">' + stats.grades + ' раб. · ' + stats.absent + ' у</span>' +
        '</div>';
    }).join('');

    const topicsWithData = report.topics.filter(function (topic) {
      return topicStats(report, topic).grades > 0;
    });

    const topicRows = topicsWithData.map(function (topic) {
      const stats = topicStats(report, topic);
      const problem = isProblemTopic(report.key, topic.id);
      const mark = studentRow && studentRow.topicValues ? studentRow.topicValues[topic.id] : null;

      return '<button type="button" class="topic-row' + (problem ? ' topic-row--problem' : '') + (studentName ? ' topic-row--student' : '') + '" ' +
        'data-subject="' + report.key + '" data-topic="' + topic.id + '"' +
        (studentName ? ' data-student-name="' + escapeHtml(studentName) + '"' : '') + '>' +
        '<span class="topic-row__date">' + escapeHtml(topic.date) + '</span>' +
        '<span class="topic-row__title">' + escapeHtml(topic.title) + '</span>' +
        '<span class="topic-row__avg">' + (stats.avg == null ? '—' : fmt1(stats.avg) + '%') + '</span>' +
        (studentName ? '<span class="topic-row__student"><span class="mark ' + topicMarkClass(mark, topic) + '">' + escapeHtml(topicMarkLabel(mark, topic)) + '</span></span>' : '') +
        '<span class="topic-row__meta">' + stats.grades + ' раб. · ' + stats.absent + ' у</span>' +
        '</button>';
    }).join('');

    const actions = [];
    if (view.fromStudent) {
      actions.push('<button type="button" class="btn--soft" data-report-back-student>К ученику</button>');
    }
    actions.push('<button type="button" class="btn--soft" data-print-report>Печать / PDF</button>');

    return '<div class="report-head">' +
        '<div>' +
          '<p class="panel__kicker">Предмет · ' + escapeHtml(report.name) + '</p>' +
          '<h2>' + escapeHtml(report.name) + '</h2>' +
          '<p class="report-sub">' + (studentName ? 'Темы ученика: ' + escapeHtml(studentName) : 'Средние по темам и типам работ') + '</p>' +
        '</div>' +
        '<div class="report-actions">' + actions.join('') + '</div>' +
      '</div>' +
      '<div class="report-stats">' +
        '<div class="report-stat"><span class="report-stat__label">Средний балл</span><span class="report-stat__value">' + (avgII == null ? '—' : fmt1(avgII) + '%') + '</span></div>' +
        '<div class="report-stat"><span class="report-stat__label">Динамика</span><span class="report-stat__value delta ' + deltaClass(delta) + '">' + fmtDelta(delta) + '</span></div>' +
        '<div class="report-stat"><span class="report-stat__label">Уроки</span><span class="report-stat__value">' + (report.planned == null ? '—' : fmt0(report.planned)) + ' / ' + (report.conducted == null ? '—' : fmt0(report.conducted)) + '</span></div>' +
        '<div class="report-stat"><span class="report-stat__label">Пропущено уроков</span><span class="report-stat__value">' + fmt0(absences) + '</span></div>' +
      '</div>' +
      '<p class="report-sub">Доп. баллы (сред.): ' + fmt1(extraAvg) + ' · пропущено работ: ' + fmt0(missed) + '</p>' +
      (report.assessmentTypes.length
        ? '<section class="report-section"><h3>Типы работ</h3><div class="assessment-grid">' + assessmentCards + '</div></section>'
        : '') +
      '<section class="report-section"><h3>Темы уроков</h3>' +
        (report.topics.length > topicsWithData.length
          ? '<p class="report-sub">Показаны темы с оценёнными работами: ' + topicsWithData.length + ' из ' + report.topics.length + '.</p>'
          : '') +
        (topicsWithData.length
          ? '<div class="topic-list">' + topicRows + '</div>'
          : '<div class="report-empty">В этом листе пока нет работ по темам.</div>') +
      '</section>' +
      (studentName && !studentRow ? '<p class="profile-warning">Ученик не найден в этом предметном листе.</p>' : '');
  }

  function renderTopicReport(report, topic, view) {
    const stats = topicStats(report, topic);
    const total = report.students.length;
    const bands = { high: 0, good: 0, mid: 0, low: 0 };

    stats.percentages.forEach(function (percentage) {
      if (percentage >= 85) bands.high += 1;
      else if (percentage >= 70) bands.good += 1;
      else if (percentage >= 50) bands.mid += 1;
      else bands.low += 1;
    });

    const distribution = [
      { label: '85–100%', count: bands.high },
      { label: '70–84%', count: bands.good },
      { label: '50–69%', count: bands.mid },
      { label: '<50%', count: bands.low },
      { label: 'у', count: stats.absent },
      { label: 'н', count: stats.notdone },
      { label: '—', count: stats.blank },
    ].map(function (item) {
      const width = total ? (item.count / total) * 100 : 0;
      return '<div class="distribution__row"><span>' + item.label + '</span>' +
        '<span class="distribution__bar"><span style="width: ' + width + '%"></span></span>' +
        '<span>' + item.count + '</span></div>';
    }).join('');

    const sortedStudents = report.students.slice().sort(function (a, b) {
      const markA = a.topicValues ? a.topicValues[topic.id] : null;
      const markB = b.topicValues ? b.topicValues[topic.id] : null;
      const pctA = markPercentage(markA, topic);
      const pctB = markPercentage(markB, topic);
      if (pctA == null && pctB == null) return a.name.localeCompare(b.name, 'ru');
      if (pctA == null) return 1;
      if (pctB == null) return -1;
      return pctB - pctA || a.name.localeCompare(b.name, 'ru');
    });

    const studentList = sortedStudents.map(function (student) {
      const mark = student.topicValues ? student.topicValues[topic.id] : null;
      const selected = view.studentName && view.studentName === student.name;
      return '<div class="topic-student' + (selected ? ' topic-student--selected' : '') + '">' +
        '<span>' + escapeHtml(student.name) + '</span>' +
        '<span class="mark ' + topicMarkClass(mark, topic) + '">' + escapeHtml(topicMarkLabel(mark, topic)) + '</span>' +
        '</div>';
    }).join('');

    const actions = [
      '<button type="button" class="btn--soft" data-report-back-subject>К предмету</button>',
    ];
    if (view.fromStudent) {
      actions.push('<button type="button" class="btn--soft" data-report-back-student>К ученику</button>');
    }
    actions.push('<button type="button" class="btn--soft" data-print-report>Печать / PDF</button>');

    return '<div class="report-head">' +
        '<div>' +
          '<p class="panel__kicker">Тема · ' + escapeHtml(report.name) + '</p>' +
          '<h2>' + escapeHtml(topic.title) + '</h2>' +
          '<p class="report-sub">' + escapeHtml(topic.date) + (topic.homework ? ' · ' + escapeHtml(topic.homework) : '') + '</p>' +
        '</div>' +
        '<div class="report-actions">' + actions.join('') + '</div>' +
      '</div>' +
      '<div class="topic-summary">' +
        '<span class="topic-summary__item">Средний балл: <strong>' + (stats.avg == null ? '—' : fmt1(stats.avg) + '%') + '</strong></span>' +
        '<span class="topic-summary__item">Работ: <strong>' + stats.grades + '</strong></span>' +
        '<span class="topic-summary__item">У (уваж.): <strong>' + stats.absent + '</strong></span>' +
        '<span class="topic-summary__item">Н (без уваж.): <strong>' + stats.notdone + '</strong></span>' +
        '<span class="topic-summary__item">Без оценки: <strong>' + stats.blank + '</strong></span>' +
      '</div>' +
      '<p class="report-sub">Ученики отсортированы по баллу за тему — от большего к меньшему. «у» — пропуск по уважительной причине, «н» — без уважительной.</p>' +
      '<section class="report-section"><h3>Распределение</h3><div class="distribution">' + distribution + '</div></section>' +
      '<section class="report-section"><h3>Ученики</h3><div class="topic-students">' + studentList + '</div></section>';
  }

  /* =========================================================
     Диалоги
     ========================================================= */
  function cleanupDialog() {
    document.body.classList.remove('is-locked');
    if (state.lastFocused && document.contains(state.lastFocused) && typeof state.lastFocused.focus === 'function') {
      state.lastFocused.focus({ preventScroll: true });
    }
  }

  function openStudent(index) {
    const student = state.model.students.find(function (item) { return item.index === index; });
    if (!student) return;

    const dialog = $('#student-dialog');
    const content = $('#drawer-content');
    if (!dialog || !content) return;

    if (!dialog.open) {
      state.lastFocused = document.activeElement;
      state.openStudentIndex = index;
      content.innerHTML = renderStudentCard(student);
      dialog.setAttribute('aria-label', 'Карточка ученика: ' + student.name);
      dialog.showModal();
      document.body.classList.add('is-locked');
      window.requestAnimationFrame(function () {
        const closeButton = $('#drawer-close');
        if (closeButton) closeButton.focus({ preventScroll: true });
      });
    } else {
      state.openStudentIndex = index;
      content.innerHTML = renderStudentCard(student);
    }
  }

  function closeStudent() {
    const dialog = $('#student-dialog');
    if (dialog && dialog.open) dialog.close();
    state.openStudentIndex = null;
    cleanupDialog();
  }

  function openReportDialog() {
    const dialog = $('#report-dialog');
    if (!dialog) return;

    if (!dialog.open) {
      state.lastFocused = document.activeElement;
      dialog.showModal();
      document.body.classList.add('is-locked');
      window.requestAnimationFrame(function () {
        const closeButton = $('#report-close');
        if (closeButton) closeButton.focus({ preventScroll: true });
      });
    }
  }

  function closeReport() {
    const dialog = $('#report-dialog');
    if (dialog && dialog.open) dialog.close();
    state.reportView = null;
    cleanupDialog();
  }

  function openSubjectReport(subjectKey, options) {
    const settings = options || {};
    const studentDialog = $('#student-dialog');
    const wasStudentOpen = Boolean(studentDialog && studentDialog.open);
    let studentName = settings.studentName || null;
    const fromStudent = Boolean(settings.fromStudent || wasStudentOpen);

    if (wasStudentOpen && !studentName && state.openStudentIndex != null) {
      const current = state.model.students.find(function (student) { return student.index === state.openStudentIndex; });
      studentName = current ? current.name : null;
    }

    if (wasStudentOpen) closeStudent();

    state.reportView = {
      type: 'subject',
      subjectKey: subjectKey,
      studentName: studentName,
      fromStudent: fromStudent,
      returnName: studentName || null,
    };

    openReportDialog();
    renderReport();

    if (!state.subjectReports && state.subjectStatus !== 'loading') {
      refreshSubjectReports();
    }
  }

  function openTopicReport(subjectKey, topicId, options) {
    const settings = options || {};
    const previous = state.reportView || {};
    state.reportView = {
      type: 'topic',
      subjectKey: subjectKey,
      topicId: topicId,
      studentName: settings.studentName || previous.studentName || null,
      fromStudent: settings.fromStudent != null ? Boolean(settings.fromStudent) : Boolean(previous.fromStudent),
      returnName: settings.returnName || previous.returnName || null,
    };
    openReportDialog();
    renderReport();
  }

  function backToStudent() {
    const view = state.reportView;
    if (!view) return;
    const name = view.returnName || view.studentName;
    const student = name ? findStudentByName(name) : null;
    closeReport();
    if (student) openStudent(student.index);
  }

  function backToSubject() {
    const view = state.reportView;
    if (!view) return;
    state.reportView = {
      type: 'subject',
      subjectKey: view.subjectKey,
      studentName: view.studentName || null,
      fromStudent: Boolean(view.fromStudent),
      returnName: view.returnName || null,
    };
    renderReport();
  }

  function printDialog() {
    const studentDialog = $('#student-dialog');
    const reportDialog = $('#report-dialog');
    if (!(studentDialog && studentDialog.open) && !(reportDialog && reportDialog.open)) return;
    document.body.classList.add('print-dialog');
    window.print();
    setTimeout(function () {
      document.body.classList.remove('print-dialog');
    }, 1000);
  }

  function printPage() {
    if ($('#student-dialog') && $('#student-dialog').open) closeStudent();
    if ($('#report-dialog') && $('#report-dialog').open) closeReport();
    document.body.classList.remove('print-dialog');
    window.print();
  }

  function renderOpenDialog() {
    const studentDialog = $('#student-dialog');
    const reportDialog = $('#report-dialog');

    if (studentDialog && studentDialog.open && state.openStudentIndex != null) {
      const student = state.model.students.find(function (item) { return item.index === state.openStudentIndex; });
      if (student) {
        $('#drawer-content').innerHTML = renderStudentCard(student);
      } else {
        closeStudent();
      }
    }

    if (reportDialog && reportDialog.open && state.reportView) {
      renderReport();
    }
  }

  /* =========================================================
     Синхронизация
     ========================================================= */
  function setSyncStatus(type, text) {
    const dot = $('#sync-dot');
    const label = $('#sync-status');
    if (dot) dot.className = 'sync-dot sync-dot--' + type;
    if (label) label.textContent = text;
    renderFooter();
  }

  function setLoading(loading) {
    const button = $('#refresh-button');
    if (!button) return;
    button.classList.toggle('is-loading', loading);
    button.disabled = loading;
    button.setAttribute('aria-busy', loading ? 'true' : 'false');
  }

  async function refreshSubjectReports() {
    if (state.subjectStatus === 'loading') return;
    state.subjectStatus = 'loading';
    renderProblems();
    renderQuality();

    try {
      const result = await fetchSubjectReportsLive();
      state.subjectReports = result.reports;
      state.subjectErrors = result.errors;
      state.subjectStatus = 'ready';
      state.problemTopics = null;
      saveSubjectReports(result.reports);
      renderProblems();
      renderQuality();
      renderOpenDialog();
    } catch (error) {
      state.subjectStatus = 'error';
      state.subjectErrors = [{ key: 'all', name: 'Предметные листы', error: error.message || 'Ошибка загрузки' }];
      renderProblems();
      renderQuality();
    }
  }

  async function refreshData(options) {
    const settings = options || {};
    if (state.refreshInFlight) return;

    if (OFFLINE) {
      refreshSubjectReports();
      const updated = state.data && state.data.meta ? state.data.meta.updated : '';
      setSyncStatus('live', updated ? 'Данные на ' + updated : 'Данные загружены');
      return;
    }

    state.refreshInFlight = true;
    setLoading(true);
    setSyncStatus('loading', 'Обновляем данные…');

    try {
      const data = await fetchSummaryLive();
      state.data = data;
      state.model = buildModel(data);
      saveLiveSummary(data);
      state.lastRefreshAt = Date.now();
      renderAll();
      recordSnapshot(state.model);
      setSyncStatus('live', 'Данные на ' + data.meta.updated);

      if (settings.manual || !state.subjectReports) {
        refreshSubjectReports();
      }

      renderOpenDialog();
    } catch (error) {
      console.warn('Не удалось обновить данные.', error);
      setSyncStatus('error', state.model
        ? 'Не удалось обновить · показан последний снимок'
        : 'Не удалось загрузить · показан локальный снимок');
    } finally {
      state.refreshInFlight = false;
      setLoading(false);
    }
  }

  function snapshotFromModel(model) {
    return {
      at: Date.now(),
      academic: model.classStats.academicAvgII,
      official: model.classStats.officialAvgII,
      students: model.students.slice().sort(function (a, b) {
        return a.name.localeCompare(b.name, 'ru');
      }).map(function (student) {
        const subjects = {};
        model.academicSubjects.forEach(function (subject) {
          subjects[subject.key] = student.scores[subject.key] ? student.scores[subject.key].ii : null;
        });
        return {
          name: student.name,
          academic: student.academicII,
          official: student.officialII,
          behavior: student.behavior,
          sport: student.sport,
          rank: student.officialRank,
          subjects: subjects,
        };
      }),
    };
  }

  function computeDiff(previous, current) {
    const items = [];
    const previousMap = new Map((previous.students || []).map(function (student) { return [student.name, student]; }));
    const currentMap = new Map((current.students || []).map(function (student) { return [student.name, student]; }));

    currentMap.forEach(function (student, name) {
      const old = previousMap.get(name);
      if (!old) {
        items.push({ type: 'info', text: 'Добавлен ученик: ' + name });
        return;
      }

      pushRating(name, 'учебный', old.academic, student.academic);
      pushRating(name, 'общий', old.official, student.official);
      pushRating(name, 'поведение', old.behavior, student.behavior);

      if (old.rank !== student.rank) {
        items.push({ type: 'info', text: name + ': место ' + old.rank + ' → ' + student.rank });
      }

      const changedSubjects = Object.keys(student.subjects || {}).filter(function (key) {
        const before = old.subjects ? old.subjects[key] : null;
        const after = student.subjects[key];
        if (before == null && after == null) return false;
        return Math.abs((before == null ? 0 : before) - (after == null ? 0 : after)) >= 0.1;
      }).length;

      if (changedSubjects) {
        items.push({ type: 'info', text: name + ': изменены оценки по предметам: ' + changedSubjects });
      }
    });

    previousMap.forEach(function (student, name) {
      if (!currentMap.has(name)) items.push({ type: 'info', text: 'Удалён ученик: ' + name });
    });

    function pushRating(name, label, before, after) {
      if (before == null || after == null) {
        if (before !== after) items.push({ type: 'info', text: name + ': ' + label + ' — нет данных для сравнения' });
        return;
      }
      const diff = after - before;
      if (Math.abs(diff) >= 0.1) {
        items.push({
          type: diff > 0 ? 'up' : 'down',
          text: name + ': ' + label + ' ' + fmt1(before) + ' → ' + fmt1(after),
          value: fmtDelta(diff),
        });
      }
    }

    return items.slice(0, 14);
  }

  function recordSnapshot(model) {
    const snapshot = snapshotFromModel(model);
    const previous = loadLastSnapshot();

    if (previous && Array.isArray(previous.students)) {
      state.diff = computeDiff(previous, snapshot);
      state.diffStatus = state.diff.length ? 'ready' : 'none';
    } else {
      state.diff = [];
      state.diffStatus = 'first';
    }

    const changed = !previous || JSON.stringify(previous.students) !== JSON.stringify(snapshot.students);
    saveLastSnapshot(snapshot);

    if (changed && snapshot.academic != null) {
      state.history.push({
        at: snapshot.at,
        academic: snapshot.academic,
        official: snapshot.official,
      });
      state.history = state.history.slice(-30);
      saveHistory(state.history);
    }

    state.lastRefreshAt = snapshot.at;
    renderUpdates();
    renderFooter();
  }

  /* =========================================================
     Тема
     ========================================================= */
  function applyTheme(theme, persist) {
    document.documentElement.dataset.theme = theme;
    if (persist) {
      try {
        localStorage.setItem(STORAGE.theme, theme);
      } catch (error) {
        /* ignore */
      }
    }

    const button = $('#theme-toggle');
    if (button) {
      const label = theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему';
      button.setAttribute('aria-label', label);
      button.title = label;
    }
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

  /* =========================================================
     События
     ========================================================= */
  function handleDocumentClick(event) {
    if (event.target.closest('[data-print-student]') || event.target.closest('[data-print-report]')) {
      printDialog();
      return;
    }

    if (event.target.closest('[data-report-back-student]')) {
      backToStudent();
      return;
    }

    if (event.target.closest('[data-report-back-subject]')) {
      backToSubject();
      return;
    }

    const topic = event.target.closest('[data-topic]');
    if (topic) {
      openTopicReport(topic.dataset.subject, topic.dataset.topic, {
        studentName: topic.dataset.studentName || null,
        fromStudent: topic.dataset.fromStudent === 'true',
      });
      return;
    }

    const subject = event.target.closest('[data-subject]');
    if (subject) {
      openSubjectReport(subject.dataset.subject, {
        studentName: subject.dataset.studentName || null,
        fromStudent: subject.dataset.fromStudent === 'true',
      });
      return;
    }

    const link = event.target.closest('.student-link');
    if (link && link.dataset.student) {
      openStudent(Number(link.dataset.student));
      return;
    }

    const card = event.target.closest('.student-card');
    if (card && card.dataset.student) {
      openStudent(Number(card.dataset.student));
      return;
    }

    const behaviorChip = event.target.closest('.behavior-chip');
    if (behaviorChip && behaviorChip.dataset.student) {
      openStudent(Number(behaviorChip.dataset.student));
      return;
    }

    const row = event.target.closest('#grades-body tr[data-student]');
    if (row && row.dataset.student) {
      openStudent(Number(row.dataset.student));
    }
  }

  function handleDocumentKeydown(event) {
    if (event.key === 'Escape') {
      const reportDialog = $('#report-dialog');
      const studentDialog = $('#student-dialog');
      if (reportDialog && reportDialog.open) {
        closeReport();
      } else if (studentDialog && studentDialog.open) {
        closeStudent();
      }
      return;
    }

    if (event.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
      event.preventDefault();
      const search = $('#student-search');
      if (search) search.focus();
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      const subjectRow = event.target.closest('.subject-row[data-subject]');
      if (subjectRow) {
        event.preventDefault();
        openSubjectReport(subjectRow.dataset.subject, {});
      }
    }
  }

  function attachEvents() {
    const refreshButton = $('#refresh-button');
    const themeButton = $('#theme-toggle');
    const printButton = $('#print-button');
    const search = $('#student-search');
    const tableHead = $('#grades-table thead');

    if (refreshButton) {
      refreshButton.addEventListener('click', function () {
        refreshData({ manual: true });
      });
    }

    if (themeButton) {
      themeButton.addEventListener('click', function () {
        const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
        applyTheme(current === 'dark' ? 'light' : 'dark', true);
      });
    }

    if (printButton) {
      printButton.addEventListener('click', printPage);
    }

    if (search) {
      search.addEventListener('input', function (event) {
        state.query = event.target.value;
        renderTableBody();
      });
    }

    if (tableHead) {
      tableHead.addEventListener('click', function (event) {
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
    }

    $$('[data-subject-sort]').forEach(function (button) {
      button.addEventListener('click', function () {
        state.subjectSort = button.dataset.subjectSort;
        $$('[data-subject-sort]').forEach(function (item) {
          item.classList.toggle('is-active', item === button);
        });
        renderSubjects();
      });
    });

    document.addEventListener('click', handleDocumentClick);
    document.addEventListener('keydown', handleDocumentKeydown);

    const studentDialog = $('#student-dialog');
    if (studentDialog) {
      studentDialog.addEventListener('click', function (event) {
        if (event.target === studentDialog) closeStudent();
      });
      studentDialog.addEventListener('cancel', function (event) {
        event.preventDefault();
        closeStudent();
      });
      studentDialog.addEventListener('close', cleanupDialog);
    }

    const reportDialog = $('#report-dialog');
    if (reportDialog) {
      reportDialog.addEventListener('click', function (event) {
        if (event.target === reportDialog) closeReport();
      });
      reportDialog.addEventListener('cancel', function (event) {
        event.preventDefault();
        closeReport();
      });
      reportDialog.addEventListener('close', cleanupDialog);
    }

    const drawerClose = $('#drawer-close');
    if (drawerClose) drawerClose.addEventListener('click', closeStudent);

    const reportClose = $('#report-close');
    if (reportClose) reportClose.addEventListener('click', closeReport);

    window.addEventListener('afterprint', function () {
      document.body.classList.remove('print-dialog');
    });

    window.addEventListener('online', function () {
      refreshData({ manual: true });
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      if (!state.lastRefreshAt || Date.now() - state.lastRefreshAt > AUTO_REFRESH_MS) {
        refreshData({ manual: false });
      }
    });
  }

  /* =========================================================
     Старт
     ========================================================= */
  function init() {
    const cached = OFFLINE ? null : loadLiveSummary();
    state.data = cached || FALLBACK;
    state.model = buildModel(state.data);
    state.subjectReports = OFFLINE ? null : loadSubjectReports();
    state.subjectStatus = 'idle';
    state.history = loadHistory();
    if (state.subjectReports) state.problemTopics = computeProblemTopics();

    applyTheme(document.documentElement.dataset.theme || 'dark', false);
    renderAll();
    initReveal();
    attachEvents();

    const updated = state.data && state.data.meta ? state.data.meta.updated : '';
    setSyncStatus('live', updated ? 'Данные на ' + updated : 'Данные загружены');

    if (OFFLINE) {
      const refreshButton = $('#refresh-button');
      if (refreshButton) refreshButton.hidden = true;
      refreshSubjectReports();
      return;
    }

    setSyncStatus('cached', cached ? 'Последний снимок · обновляем…' : 'Локальный снимок · обновляем…');
    refreshData({ manual: true });

    state.autoTimer = setInterval(function () {
      if (document.visibilityState === 'visible') {
        refreshData({ manual: false });
      }
    }, AUTO_REFRESH_MS);
  }

  init();
})();
