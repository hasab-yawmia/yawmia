/* حساب اليومية — منطق الحساب (نسخة الويب)
 * منقول حرفيًا من نسخة الأندرويد 7.9.0:
 *   Rules.kt, PayMath.kt, PayCalc.kt, DayLabels.kt, Summary.kt, Analytics.kt, Storage.kt
 * الملف ده مفيش فيه أي حاجة ليها علاقة بالشاشة، عشان يتحسب ويتاختبر لوحده.
 */
(function (global) {
  'use strict';

  var STATUS = {
    UNSET: 'UNSET', WORK: 'WORK', LATE: 'LATE', LATE12: 'LATE12', LATE3: 'LATE3',
    OTX: 'OTX', HALF: 'HALF', EARLY: 'EARLY', ABSENT: 'ABSENT'
  };

  var STATUS_LABEL = {
    UNSET: 'لم يُسجل', WORK: 'اشتغلت', LATE: 'سهر ٨', LATE12: 'سهر ١٢', LATE3: 'سهر ٣',
    OTX: 'سهر بساعة', HALF: 'نص يوم', EARLY: 'مشيت بدري', ABSENT: 'غايب'
  };

  function defaultRules() {
    return {
      custom: false, hours: 8, shiftStart: 8, lunchStart: 12, lunchEnd: 13, otStart: 17,
      otMult: 1.5, halfPct: 0.5, friday: true, absPaid: false, lateOn: true, lateGrace: 0
    };
  }

  /* ---------- أرقام ونصوص ---------- */

  function num(v) {
    if (v === null || v === undefined) return null;
    var x = String(v).trim().replace(/\u066B/g, '.').replace(/\u060C/g, '.');
    if (x === '') return null;
    var n = Number(x);
    return isNaN(n) || !isFinite(n) ? null : n;
  }

  // parseHour: "17", "17:30", "٥" (western digits only)
  function parseHour(t) {
    if (t === null || t === undefined) return null;
    var x = String(t).trim().replace(/\u066B/g, '.').replace(/\u060C/g, '.');
    if (x === '') return null;
    if (x.indexOf(':') >= 0) {
      var p = x.split(':');
      var h = num(p[0]);
      if (h === null) return null;
      var m = p.length > 1 ? num(p[1]) : 0;
      if (m === null) m = 0;
      return h + m / 60;
    }
    return num(x);
  }

  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }

  // paidHours: 8-12 مدفوعة (4)، 12-1 راحة مش مدفوعة، 1-5 مدفوعة (4)
  function paidHours(leave, r) {
    var v;
    if (leave <= r.lunchStart) v = leave - r.shiftStart;
    else if (leave <= r.lunchEnd) v = r.lunchStart - r.shiftStart;
    else v = leave - r.shiftStart - (r.lunchEnd - r.lunchStart);
    return clamp(v, 0, r.hours);
  }

  function otFixed(end, r) { return Math.max(0, end - r.otStart); }

  // السهر بيتقرب لنص الساعة (8:30 زي 8:00 قبل كده)
  function otHalfHours(leave, r) {
    return Math.max(0, Math.round((leave - r.otStart) * 2) / 2);
  }

  function lateDeduct(wage, hours, arrival, shiftStart, graceMin, byCar) {
    if (byCar) return 0;
    var lateH = (arrival - shiftStart) - graceMin / 60;
    if (lateH <= 0) return 0;
    return (wage / hours) * lateH * 2;
  }

  /* ---------- تقويم ---------- */

  function monthLen(y, m) { return new Date(y, m, 0).getDate(); }
  function isoDow(y, m, d) { var w = new Date(y, m - 1, d).getDay(); return w === 0 ? 7 : w; } // 1=Mon..7=Sun
  function isFridayDate(y, m, d) { return isoDow(y, m, d) === 5; }

  function ymKey(y, m) { return y + '-' + (m < 10 ? '0' + m : '' + m); }

  function addMonths(y, m, delta) {
    var t = (y * 12 + (m - 1)) + delta;
    return { y: Math.floor(t / 12), m: (t % 12) + 1 };
  }

  /* ---------- PayCalc ---------- */

  function PayCalc(o) {
    this.rules = o.rules || defaultRules();
    this.y = o.y; this.m = o.m;
    this.period = o.period;
    this.wage = o.wage || 0;
    this.statuses = o.statuses || {};
    this.arrivals = o.arrivals || {};
    this.times = o.times || {};
    this.carDelay = o.carDelay || {};
    this.prevDay = o.prevDay || function () { return STATUS.UNSET; };
    this.wageOf = o.wageOf || (function (d) { return this.wage; }).bind(this);
    this.fridayOverride = o.fridayOverride || {};
  }

  PayCalc.prototype.isFriday = function (day) { return isFridayDate(this.y, this.m, day); };

  PayCalc.prototype.full = function (s) {
    return s === STATUS.WORK || s === STATUS.LATE || s === STATUS.LATE12 || s === STATUS.LATE3 || s === STATUS.OTX;
  };

  // الضعف التلقائي: الجمعة بتتضاعف لو الستة أيام اللي قبلها (السبت للخميس) كلهم كاملين
  PayCalc.prototype.autoFriday = function (day) {
    if (!this.isFriday(day) || !this.rules.friday) return false;
    for (var d = day - 6; d < day; d++) {
      var st = d >= 1 ? (this.statuses[d] || STATUS.UNSET) : this.prevDay(d);
      if (!this.full(st)) return false;
    }
    return true;
  };

  PayCalc.prototype.fridayQualified = function (day) {
    if (!this.isFriday(day)) return false;
    var ov = this.fridayOverride[day];
    if (ov === true || ov === false) return ov;
    return this.autoFriday(day);
  };

  PayCalc.prototype.dayWage = function (day) { return this.wageOf(day); };

  PayCalc.prototype.amountRaw = function (day) {
    var w = this.dayWage(day);
    var st = this.statuses[day] || STATUS.UNSET;
    var r = this.rules;
    var perHour = w / r.hours;
    switch (st) {
      case STATUS.WORK:
        return w * (this.fridayQualified(day) ? 2 : 1);
      case STATUS.LATE:
        return w + otFixed(20, r) * r.otMult * perHour;
      case STATUS.LATE12:
        return w + otFixed(24, r) * r.otMult * perHour;
      case STATUS.LATE3:
        return w + otFixed(27, r) * r.otMult * perHour;
      case STATUS.HALF:
        return this.isFriday(day) ? w * (this.fridayQualified(day) ? 1 : r.halfPct) : w * r.halfPct;
      case STATUS.OTX: {
        var n = parseHour(this.times[day]);
        if (n === null) return w;
        return w + otHalfHours(n, r) * r.otMult * perHour;
      }
      case STATUS.EARLY: {
        var n2 = parseHour(this.times[day]);
        if (n2 === null) return 0;
        var mult = (this.isFriday(day) && this.fridayQualified(day)) ? 2 : 1;
        return perHour * paidHours(n2, r) * mult;
      }
      case STATUS.ABSENT:
        return r.absPaid ? w : 0;
      default:
        return 0;
    }
  };

  PayCalc.prototype.lateCut = function (day) {
    if (!this.rules.lateOn) return 0;
    var a = parseHour(this.arrivals[day]);
    if (a === null) return 0;
    return lateDeduct(this.dayWage(day), this.rules.hours, a, this.rules.shiftStart, this.rules.lateGrace, this.carDelay[day] === true);
  };

  PayCalc.prototype.amount = function (day) {
    var raw = this.amountRaw(day);
    var st = this.statuses[day] || STATUS.UNSET;
    var worked = st === STATUS.WORK || st === STATUS.LATE || st === STATUS.LATE12 || st === STATUS.LATE3 ||
      st === STATUS.OTX || st === STATUS.EARLY || st === STATUS.HALF;
    return worked ? Math.max(0, raw - this.lateCut(day)) : raw;
  };

  PayCalc.prototype.otHours = function (day) {
    var st = this.statuses[day] || STATUS.UNSET;
    var r = this.rules;
    switch (st) {
      case STATUS.LATE: return otFixed(20, r);
      case STATUS.LATE12: return otFixed(24, r);
      case STATUS.LATE3: return otFixed(27, r);
      case STATUS.OTX: {
        var n = parseHour(this.times[day]);
        return n === null ? 0 : otHalfHours(n, r);
      }
      default: return 0;
    }
  };

  PayCalc.prototype.workHours = function (day) {
    var st = this.statuses[day] || STATUS.UNSET;
    var r = this.rules;
    switch (st) {
      case STATUS.WORK: return r.hours;
      case STATUS.LATE: case STATUS.LATE12: case STATUS.LATE3: case STATUS.OTX:
        return r.hours + this.otHours(day);
      case STATUS.HALF: return r.hours * r.halfPct;
      case STATUS.EARLY: {
        var n = parseHour(this.times[day]);
        return n === null ? 0 : paidHours(n, r);
      }
      default: return 0;
    }
  };

  PayCalc.prototype.days = function () {
    var len = monthLen(this.y, this.m);
    var out = [];
    if (this.period === 1) { for (var d = 1; d <= Math.min(15, len); d++) out.push(d); }
    else if (this.period === 2) { for (var d2 = 16; d2 <= len; d2++) out.push(d2); }
    else { for (var d3 = 1; d3 <= len; d3++) out.push(d3); }
    return out;
  };

  PayCalc.prototype.totals = function () {
    var self = this;
    var days = this.days();
    var total = 0, worked = 0, ot = 0, normal = 0;
    days.forEach(function (d) {
      total += self.amount(d);
      var st = self.statuses[d] || STATUS.UNSET;
      var wh = self.workHours(d);
      worked += (st === STATUS.HALF) ? 0.5 : (wh > 0 ? 1 : 0);
      var o = self.otHours(d);
      ot += o;
      normal += wh - o;
    });
    return { days: days, periodTotal: total, daysWorked: worked, totalOt: ot, normalHours: normal };
  };

  /* ---------- التنسيق ---------- */

  function fmtDays(x) { return x === Math.floor(x) ? String(x) : x.toFixed(1); }
  function fmtNum(x) {
    if (!isFinite(x)) return 'خطأ';
    var r = Math.round(x * 1e8) / 1e8;
    return (r === Math.floor(r) && Math.abs(r) < 1e15) ? String(r) : String(r);
  }
  function money(x) { return (Math.round(x * 100) / 100).toFixed(2); }
  function h1(x) { return x === Math.floor(x) ? String(x) : x.toFixed(1); }

  // 12-hour Arabic clock, same wording as the app: 12 بالليل / 12 الضهر / ص / م / الفجر
  function clockMin(h) {
    var m = Math.round(h * 60), hh = Math.floor(m / 60), mm = m % 60;
    var ms = mm === 0 ? '' : ':' + (mm < 10 ? '0' + mm : mm);
    if (hh % 24 === 0) return '12' + ms + ' بالليل';
    if (hh === 12) return '12' + ms + ' الضهر';
    if (hh > 24) return (hh - 24) + ms + ' ص';
    if (hh > 12) return (hh - 12) + ms + ' م';
    return hh + ms + ' ص';
  }

  function fmt12(h) {
    var total = Math.round(h * 2); // half hours
    var hh = Math.floor(total / 2);
    var mm = (total % 2 === 1) ? ':30' : '';
    var hod = hh % 24;
    if (hod === 0) return '12' + mm + ' بالليل';
    if (hod === 12) return '12' + mm + ' الضهر';
    if (hh >= 24) return hod + mm + ' الفجر';
    if (hod < 12) return hod + mm + ' ص';
    return (hod - 12) + mm + ' م';
  }

  function isHalfGrid(h) { return Math.abs(h * 2 - Math.round(h * 2)) < 1e-9; }
  function otClock(h) { return clockMin(h); }

  function dayLabel(status, time, r) {
    r = r || defaultRules();
    var n = parseHour(time);
    switch (status) {
      case STATUS.UNSET: return 'اختار الانصراف';
      case STATUS.ABSENT: return 'غايب';
      case STATUS.HALF: return '12 الضهر (نص يوم)';
      case STATUS.WORK: return n !== null ? 'خرجت ' + clockMin(n) : fmt12(r.otStart) + ' (يوم عمل كامل)';
      case STATUS.LATE: return '8 م (سهر)';
      case STATUS.LATE12: return '12 بالليل (سهر)';
      case STATUS.LATE3: return '3 ص (سهر)';
      case STATUS.OTX: return n === null ? 'سهر (اختار الساعة)' : otClock(n) + ' (سهر)';
      case STATUS.EARLY: return n === null ? 'انصراف (اختار الساعة)' : 'انصراف ' + (isHalfGrid(n) ? fmt12(n) : clockMin(n));
      default: return 'اختار الانصراف';
    }
  }

  // قائمة الانصراف بنفس ترتيب التطبيق
  function dayOptions(otAllowed, r) {
    r = r || defaultRules();
    var out = [];
    out.push({ label: 'لم يُسجل', status: STATUS.UNSET, time: null });
    out.push({ label: 'غايب', status: STATUS.ABSENT, time: null });
    out.push({ label: '12 الضهر (نص يوم)', status: STATUS.HALF, time: null });
    [13, 14, 15, 16].forEach(function (h) {
      out.push({ label: fmt12(h) + ' (انصراف)', status: STATUS.EARLY, time: h + ':00' });
    });
    out.push({ label: fmt12(r.otStart) + ' (يوم عمل كامل)', status: STATUS.WORK, time: null });
    if (otAllowed) {
      out.push({ label: '6 م (سهر)', status: STATUS.OTX, time: '18:00' });
      out.push({ label: '7 م (سهر)', status: STATUS.OTX, time: '19:00' });
      out.push({ label: '8 م (سهر)', status: STATUS.LATE, time: null });
      out.push({ label: '9 م (سهر)', status: STATUS.OTX, time: '21:00' });
      out.push({ label: '10 م (سهر)', status: STATUS.OTX, time: '22:00' });
      out.push({ label: '11 م (سهر)', status: STATUS.OTX, time: '23:00' });
      out.push({ label: '12 بالليل (سهر)', status: STATUS.LATE12, time: null });
      out.push({ label: '1 ص (سهر)', status: STATUS.OTX, time: '25:00' });
      out.push({ label: '2 ص (سهر)', status: STATUS.OTX, time: '26:00' });
      out.push({ label: '3 ص (سهر)', status: STATUS.LATE3, time: null });
    }
    return out;
  }

  // وقت مختار بإيده → (الحالة، الوقت المخزن)
  function customChoice(hour, minute, friday, r) {
    r = r || defaultRules();
    var t = hour + minute / 60;
    var hh = hour;
    if (t < r.shiftStart) { t += 24; hh += 24; }
    var str = hh + ':' + (minute < 10 ? '0' + minute : minute);
    if (Math.abs(t - r.otStart) < 1e-9) return { status: STATUS.WORK, time: null };
    if (t < r.otStart) return { status: STATUS.EARLY, time: str };
    if (friday) return { status: STATUS.WORK, time: str };
    return { status: STATUS.OTX, time: str };
  }

  /* ---------- تحليل ---------- */

  function analyticsOf(c, adv, totals) {
    totals = totals || c.totals();
    var st = c.statuses;
    var days = totals.days;
    var absent = 0, unrecorded = 0, present = 0, recorded = 0;
    days.forEach(function (d) {
      var s = st[d] || STATUS.UNSET;
      if (s === STATUS.ABSENT) absent++;
      if (s === STATUS.UNSET) unrecorded++;
      if (s !== STATUS.UNSET && s !== STATUS.ABSENT) present++;
      if (s !== STATUS.UNSET) recorded++;
    });
    return {
      attendedDays: totals.daysWorked,
      absentDays: absent,
      unrecordedDays: unrecorded,
      overtimeHours: totals.totalOt,
      gross: totals.periodTotal,
      advances: adv,
      attendancePercent: recorded > 0 ? Math.floor(present * 100 / recorded) : 0,
      net: totals.periodTotal - adv,
      averagePerAttendedDay: totals.daysWorked > 0 ? totals.periodTotal / totals.daysWorked : 0
    };
  }

  /* ---------- ملخص للكشف والمشاركة ---------- */

  function statusName(st) {
    switch (st) {
      case STATUS.WORK: return 'يوم كامل';
      case STATUS.HALF: return 'نص يوم';
      case STATUS.ABSENT: return 'غياب';
      case STATUS.EARLY: return 'انصراف بدري';
      case STATUS.LATE: return 'سهر 8';
      case STATUS.LATE12: return 'سهر 12';
      case STATUS.LATE3: return 'سهر 3';
      case STATUS.OTX: return 'سهر';
      default: return 'من غير تسجيل';
    }
  }

  function buildSummary(c, label, adv, who, totals) {
    totals = totals || c.totals();
    var days = totals.days;
    var st = c.statuses;
    var countWork = 0, countFri = 0, count8 = 0, count12 = 0, count3 = 0, countX = 0, countHalf = 0, countEarly = 0;
    days.forEach(function (d) {
      var s = st[d] || STATUS.UNSET;
      if (s === STATUS.WORK) { countWork++; if (c.fridayQualified(d)) countFri++; }
      if (s === STATUS.LATE) count8++;
      if (s === STATUS.LATE12) count12++;
      if (s === STATUS.LATE3) count3++;
      if (s === STATUS.OTX) countX++;
      if (s === STATUS.HALF) countHalf++;
      if (s === STATUS.EARLY) countEarly++;
    });
    var total = totals.periodTotal;
    var net = total - adv;
    var pdfRows = days.map(function (d) {
      return d + '|' + statusName(st[d] || STATUS.UNSET) + '|' + h1(c.workHours(d)) + '|' + money(c.amount(d));
    });
    function q(x) { return '"' + String(x).replace(/"/g, '""') + '"'; }
    var csv = '\uFEFF';
    csv += [q('الفترة'), q(label)].join(',') + '\r\n';
    csv += [q('اليوم'), q('التاريخ'), q('الحالة'), q('الحضور'), q('الانصراف'), q('ساعات'), q('سهر'), q('خصم تأخير'), q('المستحق')].join(',') + '\r\n';
    days.forEach(function (d) {
      csv += [d, c.y + '-' + (c.m < 10 ? '0' + c.m : c.m) + '-' + (d < 10 ? '0' + d : d), q(statusName(st[d] || STATUS.UNSET)),
        q(c.arrivals[d] || ''), q(c.times[d] || ''), h1(c.workHours(d)), h1(c.otHours(d)),
        money(c.lateCut(d)), money(c.amount(d))].join(',') + '\r\n';
    });
    csv += [q('أيام محسوبة'), h1(totals.daysWorked), q('الساعات'), h1(totals.normalHours), q('السهر'), h1(totals.totalOt)].join(',') + '\r\n';
    csv += [q('الإجمالي'), money(total)].join(',') + '\r\n';
    csv += [q('السلف والخصومات'), money(adv)].join(',') + '\r\n';
    csv += [q('الصافي'), money(net)].join(',') + '\r\n';

    var lines = [];
    if (who) lines.push(who);
    lines.push('ملخص الفترة: ' + label);
    lines.push('اليومية: ' + money(c.wage) + ' جنيه');
    lines.push('أيام عادية: ' + countWork + '، جمعة مضاعفة: ' + countFri);
    lines.push('سهر ٨: ' + count8 + '، سهر ١٢: ' + count12 + '، سهر ٣: ' + count3 + '، سهر بساعة: ' + countX);
    lines.push('نص يوم: ' + countHalf + '، انصراف بدري: ' + countEarly);
    lines.push('أيام الشغل: ' + h1(totals.daysWorked) + '، الساعات العادية: ' + h1(totals.normalHours) + '، ساعات السهر: ' + h1(totals.totalOt));
    lines.push('إجمالي المستحق: ' + money(total) + ' جنيه');
    if (adv > 0) {
      lines.push('سلف/خصومات: ' + money(adv) + ' جنيه');
      lines.push('الباقي: ' + money(net) + ' جنيه');
    }

    return {
      label: label,
      days: h1(totals.daysWorked),
      normal: h1(totals.normalHours),
      ot: h1(totals.totalOt),
      total: money(total),
      adv: money(adv),
      net: money(net),
      pdfRows: pdfRows,
      csv: csv,
      text: lines.join('\n'),
      counts: { work: countWork, fri: countFri, late8: count8, late12: count12, late3: count3, otx: countX, half: countHalf, early: countEarly }
    };
  }

  function periodLabel(period, y, m, monthName) {
    var len = monthLen(y, m);
    var range = period === 1 ? 'من 1 إلى 15' : (period === 2 ? 'من 16 إلى ' + len : 'الشهر كله من 1 إلى ' + len);
    return range + ' ' + monthName;
  }

  function periodRangeLabel(period, len) {
    if (period === 1) return '1 - 15';
    if (period === 2) return '16 - ' + len;
    return '1 - ' + len;
  }

  var API = {
    STATUS: STATUS, STATUS_LABEL: STATUS_LABEL, defaultRules: defaultRules,
    num: num, parseHour: parseHour, paidHours: paidHours, otFixed: otFixed, otHalfHours: otHalfHours,
    lateDeduct: lateDeduct, monthLen: monthLen, isoDow: isoDow, isFridayDate: isFridayDate,
    ymKey: ymKey, addMonths: addMonths, PayCalc: PayCalc,
    fmtDays: fmtDays, fmtNum: fmtNum, money: money, h1: h1,
    clockMin: clockMin, fmt12: fmt12, isHalfGrid: isHalfGrid, otClock: otClock, dayLabel: dayLabel,
    dayOptions: dayOptions, customChoice: customChoice, analyticsOf: analyticsOf,
    buildSummary: buildSummary, periodLabel: periodLabel, periodRangeLabel: periodRangeLabel, statusName: statusName
  };

  global.YawmiaCalc = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
/* حساب اليومية — نسخة الويب: النواة (تخزين، حالة، نوافذ، مشاركة، PDF، نسخ احتياطي) */
(function () {
  'use strict';
  var C = window.YawmiaCalc;
  var S = C.STATUS;

  /* ================= التخزين ================= */
  var LS = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { toast('مش قادر أحفظ على الجهاز: المساحة اتملت'); } },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) { } },
    keys: function () { var a = []; try { for (var i = 0; i < localStorage.length; i++) a.push(localStorage.key(i)); } catch (e) { } return a; }
  };

  function lsJson(k, def) {
    var raw = LS.get(k);
    if (!raw) return def;
    try { var v = JSON.parse(raw); return v === null ? def : v; } catch (e) { return def; }
  }
  function putJson(k, v) { LS.set(k, JSON.stringify(v)); }

  function ym(y, m) { return C.ymKey(y, m); }

  function loadStatuses(y, m) {
    var raw = LS.get('days_' + ym(y, m));
    var out = {};
    if (!raw) return out;
    try {
      var o = JSON.parse(raw);
      for (var d = 1; d <= C.monthLen(y, m); d++) {
        var v = o[String(d)];
        out[d] = (v && S[v]) ? v : S.UNSET;
      }
    } catch (e) { }
    return out;
  }
  function saveStatuses(y, m, map) {
    var o = {};
    Object.keys(map).forEach(function (d) { if (map[d] !== S.UNSET) o[d] = map[d]; });
    putJson('days_' + ym(y, m), o);
  }
  function loadStrings(key, y, m) {
    var o = lsJson(key + '_' + ym(y, m), {});
    var out = {};
    Object.keys(o || {}).forEach(function (k) { if (o[k] !== undefined && o[k] !== null) out[k] = String(o[k]); });
    return out;
  }
  function saveStrings(key, y, m, map) {
    var o = {};
    Object.keys(map).forEach(function (k) { if (map[k] !== undefined && map[k] !== null && map[k] !== '') o[k] = String(map[k]); });
    putJson(key + '_' + ym(y, m), o);
  }
  function loadBools(key, y, m) {
    var o = lsJson(key + '_' + ym(y, m), {});
    var out = {};
    Object.keys(o || {}).forEach(function (k) { if (o[k] === true || o[k] === 'true' || o[k] === 1 || o[k] === '1') out[k] = true; else if (o[k] === false || o[k] === 'false' || o[k] === 0 || o[k] === '0') out[k] = false; });
    return out;
  }
  function saveBools(key, y, m, map) { putJson(key + '_' + ym(y, m), map); }

  /* السلف: قائمة بالتاريخ والملاحظة، والقيمة القديمة بتتحول لعنصر واحد */
  function readAdvances(y, m, p) {
    var list = lsJson('adv_list_' + ym(y, m) + '_p' + p, null);
    if (Array.isArray(list)) {
      return list.map(function (o, i) {
        return { id: Number(o.id || i + 1), amount: Number(o.amount || 0), date: String(o.date || ''), note: String(o.note || '') };
      });
    }
    var legacy = C.num(LS.get('adv_' + ym(y, m) + '_p' + p));
    return (legacy && legacy > 0) ? [{ id: 1, amount: legacy, date: '', note: 'سلف سابقة' }] : [];
  }
  function writeAdvances(y, m, p, list) {
    putJson('adv_list_' + ym(y, m) + '_p' + p, list);
    var total = 0;
    list.forEach(function (a) { total += a.amount; });
    var legacy = total === 0 ? '' : (total === Math.floor(total) ? String(total) : total.toFixed(2));
    LS.set('adv_' + ym(y, m) + '_p' + p, legacy);
  }
  function advancesTotal(list) { var t = 0; list.forEach(function (a) { t += a.amount; }); return t; }

  function savedPeriods() {
    var a = lsJson('saved_periods', []);
    return Array.isArray(a) ? a : [];
  }
  function writeSavedPeriods(a) { putJson('saved_periods', a); }

  function resolveWage(y, m, p) {
    var key = ym(y, m);
    var prev = C.addMonths(y, m, -1);
    var v = LS.get('wage_' + key + '_p' + p);
    if (v !== null) return v;
    if (p === 2) {
      v = LS.get('wage_' + key + '_p1'); if (v !== null) return v;
      v = LS.get('wage_' + key); if (v !== null) return v;
    }
    if (p === 1) {
      v = LS.get('wage_' + ym(prev.y, prev.m) + '_p2'); if (v !== null) return v;
      v = LS.get('wage_' + key); if (v !== null) return v;
      v = LS.get('wage_' + ym(prev.y, prev.m)); if (v !== null) return v;
    }
    return '280';
  }

  function savePeriodMarker(y, m, p, total, days, adv) {
    var len = C.monthLen(y, m);
    var label = 'مخلص المدة ' + C.periodRangeLabel(p, len) + ' ' + monthName(y, m);
    var arr = savedPeriods();
    var found = false;
    arr.forEach(function (o) {
      if (o.y === y && o.m === m && o.p === p) {
        o.label = label; o.at = Date.now(); o.total = total; o.days = C.fmtDays(days); o.adv = adv;
        found = true;
      }
    });
    if (!found) arr.push({ y: y, m: m, p: p, label: label, at: Date.now(), total: total, days: C.fmtDays(days), adv: adv });
    writeSavedPeriods(arr);
  }

  /* ================= القواعد ================= */
  function loadRules() {
    var custom = LS.get('rules_mode') === 'custom';
    var lateOn = LS.get('late_on') === null ? true : LS.get('late_on') === '1';
    var grace = C.num(LS.get('late_grace'));
    if (grace === null || grace < 0 || grace > 240) grace = 0;
    var r = C.defaultRules();
    r.lateOn = lateOn; r.lateGrace = grace;
    if (!custom) return r;
    function d(k, def, lo, hi) { var v = C.num(LS.get(k)); return (v === null || v < lo || v > hi) ? def : v; }
    function b(k, def) { var v = LS.get(k); return v === null ? def : v === '1'; }
    r.custom = true;
    r.hours = d('r_hours', 8, 1, 24);
    r.shiftStart = d('r_start', 8, 0, 23);
    r.lunchStart = d('r_lunch_from', 12, 0, 24);
    r.lunchEnd = d('r_lunch_to', 13, 0, 24);
    r.otStart = d('r_ot_from', 17, 1, 30);
    r.otMult = d('r_ot_mult', 1.5, 1, 5);
    r.halfPct = d('r_half', 50, 0, 100) / 100;
    r.friday = b('r_friday', true);
    r.absPaid = b('r_abs_paid', false);
    return r;
  }

  /* ================= الحالة ================= */
  var now = new Date();
  var state = {
    tab: 0,
    y: now.getFullYear(),
    m: now.getMonth() + 1,
    period: now.getDate() <= 15 ? 1 : 2,
    filter: 'ALL',
    selDay: 0,
    dark: LS.get('dark_mode') === null ? true : LS.get('dark_mode') === 'true',
    reconPick: '',
    scroll: [0, 0, 0, 0]
  };

  /* ================= أدوات واجهة ================= */
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  var DAYS_FULL = ['الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'];
  var DAYS_SHORT = ['اثن', 'ثلا', 'أرب', 'خمي', 'جمع', 'سبت', 'أحد'];
  function monthName(y, m) { return MONTHS[m - 1] + ' ' + y; }
  function dowName(y, m, d) { return DAYS_FULL[C.isoDow(y, m, d) - 1]; }
  function dowShort(y, m, d) { return DAYS_SHORT[C.isoDow(y, m, d) - 1]; }

  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._h);
    toast._h = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  var ICONS = {
    home: 'M12 3 2 12h3v8h6v-6h2v6h6v-8h3z',
    days: 'M7 2v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2V2h-2v2H9V2zm12 8v10H5V10z',
    report: 'M5 3h9l5 5v13H5zm8 1.5V9h4.5zM7 12h10v1.6H7zm0 3.2h10v1.6H7zm0 3.2h7v1.6H7z',
    settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8m9 4-2.1-.6-.6-1.5 1.1-1.9-1.4-1.4-1.9 1.1-1.5-.6L14 5h-4l-.6 2.1-1.5.6L6 6.6 4.6 8l1.1 1.9-.6 1.5L3 12l.6 2.1.6 1.5-1.1 1.9L4.6 19l1.9-1.1 1.5.6L10 21h4l.6-2.1 1.5-.6 1.9 1.1 1.4-1.4-1.1-1.9.6-1.5z',
    sun: 'M11 1h2v3h-2zM11 20h2v3h-2zM1 11h3v2H1zM20 11h3v2h-3zM4.2 5.6 5.6 4.2l2.1 2.1L6.3 7.7zM16.3 17.7l1.4-1.4 2.1 2.1-1.4 1.4zM17.7 6.3l2.1-2.1 1.4 1.4-2.1 2.1zM5.6 19.8 4.2 18.4l2.1-2.1 1.4 1.4zM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10',
    moon: 'M12.7 2a9 9 0 1 0 9.3 12.2A7.5 7.5 0 0 1 12.7 2',
    calc: 'M4 2h16a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM6 5h12v4H6zM7 12h2v2H7zM11 12h2v2h-2zM15 12h2v2h-2zM7 16h2v2H7zM11 16h2v2h-2zM15 16h2v2h-2z',
    plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
    wallet: 'M3 6a2 2 0 0 1 2-2h12v2H5v12h14v-4h2v6H5a2 2 0 0 1-2-2zm16 2h2v6h-2a2 2 0 0 1 0-6',
    trend: 'M3 17 9 11l4 4 7-7v4h2V5h-7v2h3.6L12 13.6 8 9.6 3 14.6z',
    chart: 'M4 20h16v2H4zM6 10h3v8H6zm5-6h3v14h-3zm5 9h3v5h-3z',
    calendar: 'M7 2v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2V2h-2v2H9V2zm12 8v10H5V10z',
    alert: 'M12 2 1 21h22zm0 5 7.5 12h-15zM11 10h2v5h-2zm0 6h2v2h-2z',
    clock: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m1 5h-2v6l5 3 1-1.7-4-2.3z',
    car: 'M5 11 6.5 6h11L19 11h2v7h-2v2h-3v-2H8v2H5v-2H3v-7zm2.5 0h9L15.5 8h-7zM7 13a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3m10 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3',
    close: 'M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3 6.3-6.3z',
    share: 'M18 16a3 3 0 0 0-2.2 1L9 13.3a3 3 0 0 0 0-2.6l6.8-3.7A3 3 0 1 0 15 5c0 .2 0 .4.1.6L8.2 9.3a3 3 0 1 0 0 5.4l6.9 3.7c0 .2-.1.4-.1.6a3 3 0 1 0 3-3',
    image: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1m1 13h14l-4.5-6-3.5 4.5-2.5-3z',
    file: 'M6 2h8l6 6v14H6zm7 1.5V9h5.5zM8 13h8v1.6H8zm0 3h8v1.6H8z',
    save: 'M5 3h11l3 3v15H5zm3 1.5v5h8v-5zM7 13h10v6H7z',
    download: 'M11 3h2v9h3.5L12 17.5 7.5 12H11zM4 19h16v2H4z',
    tools: 'M14 2 12 4l3 3 2-2zm5 5-6 6-2-2 6-6zM4 20l5-1 9-9-4-4-9 9z',
    bell: 'M12 2a6 6 0 0 0-6 6v5l-2 3h16l-2-3V8a6 6 0 0 0-6-6m-2 17a2 2 0 0 0 4 0z',
    list: 'M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z',
    folder: 'M3 5h6l2 2h10v12H3z',
    edit: 'M4 17.2 15.4 5.8l2.8 2.8L6.8 20H4zM17 4.2 19.8 7 18 8.8 15.2 6z',
    check: 'M9 16.2 4.8 12 3.4 13.4 9 19 21 7l-1.4-1.4z',
    star: 'M12 2l3 6.6 7 .9-5 4.8 1.3 7L12 18l-6.3 3.3L7 14.3 2 9.5l7-.9z'
  };
  function svg(name, cls) {
    var d = ICONS[name] || '';
    return '<svg viewBox="0 0 24 24" class="' + (cls || '') + '" aria-hidden="true"><path d="' + d + '"/></svg>';
  }
  function iconText(name, text, cls) {
    return '<span class="row ' + (cls || '') + '" style="gap:6px;align-items:flex-start">' + svg(name) + '<span>' + text + '</span></span>';
  }

  /* ================= النوافذ ================= */
  function openModal(html, onMount) {
    var root = document.getElementById('modalRoot');
    root.innerHTML = '<div class="overlay" data-close="1"><div class="sheet" role="dialog">' + html + '</div></div>';
    var overlay = root.firstElementChild;
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) closeModal();
    });
    if (onMount) onMount(root.querySelector('.sheet'));
  }
  function closeModal() { document.getElementById('modalRoot').innerHTML = ''; }
  function modalOpen() { return !!document.querySelector('#modalRoot .sheet'); }

  function confirmDialog(title, bodyHtml, okLabel, onOk, cancelLabel) {
    openModal(
      '<h3>' + esc(title) + '</h3>' +
      '<div style="font-size:14px;display:flex;flex-direction:column;gap:4px">' + bodyHtml + '</div>' +
      '<div class="btns" style="margin-top:6px">' +
      '<button class="btn outline" data-x="cancel">' + esc(cancelLabel || 'لأ') + '</button>' +
      '<button class="btn" data-x="ok">' + esc(okLabel) + '</button></div>',
      function (sheet) {
        sheet.querySelector('[data-x=cancel]').onclick = closeModal;
        sheet.querySelector('[data-x=ok]').onclick = function () { closeModal(); onOk(); };
      });
  }

  /* منتقي وقت: hour/minute، ويرجع القيمة زي ما التطبيق بيخزنها */
  function pickTime(title, initialHour, initialMinute, onOk) {
    var h = initialHour === null || initialHour === undefined ? 17 : initialHour;
    var mi = initialMinute || 0;
    var val = (h < 10 ? '0' + h : h) + ':' + (mi < 10 ? '0' + mi : mi);
    openModal(
      '<h3>' + esc(title) + '</h3>' +
      '<div class="field"><label>الوقت</label><input type="time" id="tp" value="' + val + '" step="60"></div>' +
      '<div class="note">لو الوقت بعد نص الليل، اختاره زي ما هو (1 ص = 01:00) والتطبيق يفهمه صح.</div>' +
      '<div class="btns"><button class="btn outline" data-x="cancel">إلغاء</button><button class="btn" data-x="ok">تمام</button></div>',
      function (sheet) {
        sheet.querySelector('[data-x=cancel]').onclick = closeModal;
        sheet.querySelector('[data-x=ok]').onclick = function () {
          var v = sheet.querySelector('#tp').value || val;
          var p = v.split(':');
          var hh = parseInt(p[0], 10), mm = parseInt(p[1] || '0', 10);
          closeModal();
          onOk(hh, mm);
        };
      });
  }

  /* ================= الحاسبة ================= */
  function openCalc() {
    var disp = '0', acc = null, op = null, fresh = true;
    function apply(a, o, b) {
      if (o === '+') return a + b; if (o === '-') return a - b; if (o === '×') return a * b;
      if (o === '÷') return b === 0 ? NaN : a / b; return b;
    }
    function press(k) {
      if (k === 'C') { disp = '0'; acc = null; op = null; fresh = true; }
      else if (k === '⌫') { if (!fresh) disp = disp.length > 1 ? disp.slice(0, -1) : '0'; }
      else if (k === '+' || k === '-' || k === '×' || k === '÷') {
        var cur = parseFloat(disp) || 0;
        if (acc !== null && op && !fresh) { var r = apply(acc, op, cur); acc = r; disp = C.fmtNum(r); } else acc = cur;
        op = k; fresh = true;
      } else if (k === '=') {
        var cur2 = parseFloat(disp) || 0;
        if (acc !== null && op) { disp = C.fmtNum(apply(acc, op, cur2)); }
        acc = null; op = null; fresh = true;
      } else if (k === '.') { if (fresh) { disp = '0.'; fresh = false; } else if (disp.indexOf('.') < 0) disp += '.'; }
      else { if (fresh || disp === '0') disp = k; else disp += k; fresh = false; }
      var el = document.getElementById('calcDisp'); if (el) el.textContent = disp;
    }
    var keys = [['7', '8', '9', '÷'], ['4', '5', '6', '×'], ['1', '2', '3', '-'], ['.', '0', '⌫', '+'], ['C', '=']];
    var html = '<h3>آلة حاسبة</h3><div id="calcDisp" style="font-size:30px;font-weight:700;direction:ltr;text-align:left;padding:8px 4px">0</div>' +
      '<div style="display:flex;flex-direction:column;gap:6px;direction:ltr">';
    keys.forEach(function (row) {
      html += '<div class="btns">';
      row.forEach(function (k) {
        var isOp = '+−×÷='.indexOf(k) >= 0;
        html += '<button class="btn ' + (isOp ? '' : 'tonal') + '" style="min-height:54px;font-size:18px" data-k="' + k + '">' + k + '</button>';
      });
      html += '</div>';
    });
    html += '</div><div class="btns" style="margin-top:8px"><button class="btn outline" data-x="close">إغلاق</button></div>';
    openModal(html, function (sheet) {
      sheet.querySelectorAll('[data-k]').forEach(function (b) {
        b.onclick = function () { press(b.getAttribute('data-k')); };
      });
      sheet.querySelector('[data-x=close]').onclick = closeModal;
    });
  }

  /* ================= حاسبة الفترة ================= */
  function buildCalc(y, m, period) {
    var rules = loadRules();
    var statuses = loadStatuses(y, m);
    var arrivals = loadStrings('arr', y, m);
    var times = loadStrings('times', y, m);
    var carDelay = loadBools('car', y, m);
    var fri = loadBools('fri', y, m);
    var prev = C.addMonths(y, m, -1);
    var prevStatuses = loadStatuses(prev.y, prev.m);
    var prevLen = C.monthLen(prev.y, prev.m);
    function wageOfPeriod(p) { var v = C.num(resolveWage(y, m, p)); return v === null || v < 0 ? 0 : v; }
    return new C.PayCalc({
      rules: rules,
      y: y, m: m, period: period,
      wage: period === 0 ? 0 : wageOfPeriod(period),
      statuses: statuses, arrivals: arrivals, times: times, carDelay: carDelay,
      prevDay: function (d) {
        if (d >= 1) return statuses[d] || S.UNSET;
        var idx = prevLen + d; // 0 => آخر يوم في الشهر اللي فات
        return prevStatuses[idx] || S.UNSET;
      },
      wageOf: function (d) {
        if (period === 0) return wageOfPeriod(d <= 15 ? 1 : 2);
        return wageOfPeriod(period);
      },
      fridayOverride: fri
    });
  }

  /* ================= نسخ احتياطي ================= */
  function canonical(data, photo) {
    var keys = Object.keys(data).sort();
    var sb = '';
    keys.forEach(function (k) { sb += k + '\u0001' + String(data[k]) + '\n'; });
    sb += 'photo' + '\u0001' + photo;
    return sb;
  }
  function sha256(text) {
    if (!(window.crypto && crypto.subtle && crypto.subtle.digest)) return Promise.resolve('');
    var bytes = new TextEncoder().encode(text);
    return crypto.subtle.digest('SHA-256', bytes).then(function (buf) {
      var a = new Uint8Array(buf), s = '';
      for (var i = 0; i < a.length; i++) s += ('0' + a[i].toString(16)).slice(-2);
      return s;
    });
  }
  function backupData() {
    var data = {};
    LS.keys().forEach(function (k) {
      if (k.charAt(0) === '_') return;
      var v = LS.get(k);
      if (v === null) return;
      if (v === 'true') data[k] = true; else if (v === 'false') data[k] = false; else data[k] = v;
    });
    return data;
  }
  function exportBackup() {
    var data = backupData();
    var photo = LS.get('_photo_b64') || '';
    if (photo.length > 60000) photo = '';
    return sha256(canonical(data, photo)).then(function (sum) {
      var o = {
        _app: 'yawmia-backup', _v: 2, _at: stamp(), _ver: '7.9.0-web', _code: 0,
        _keys: Object.keys(data).length, _data: data
      };
      if (photo) o._photo_b64 = photo;
      o._sum = sum;
      return JSON.stringify(o);
    });
  }
  function stamp() {
    var d = new Date();
    function p(n) { return n < 10 ? '0' + n : n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function checkBackup(text) {
    var t = String(text || '').trim();
    if (!t) return Promise.resolve({ ok: false, why: 'مفيش نص. الصق النسخة الأول.' });
    var o;
    try { o = JSON.parse(t); } catch (e) { return Promise.resolve({ ok: false, why: 'النص ده مش نسخة احتياطية.' }); }
    if (!o || o._app !== 'yawmia-backup') return Promise.resolve({ ok: false, why: 'النص ده مش نسخة من التطبيق.' });
    var v = o._v === undefined ? 1 : Number(o._v);
    if (v > 2) return Promise.resolve({ ok: false, why: 'النسخة دي من إصدار أحدث من التطبيق. حدّث التطبيق الأول وبعدين استرجعها.' });
    var photo = o._photo_b64 || '';
    var data;
    if (v >= 2) {
      data = o._data;
      if (!data || typeof data !== 'object') return Promise.resolve({ ok: false, why: 'النسخة ناقصة: مفيش بيانات جواها.' });
      return sha256(canonical(data, photo)).then(function (sum) {
        if (!o._sum || o._sum !== sum) return { ok: false, why: 'النسخة ناقصة أو اتغيّرت وهي بتتبعت. مش هسترجعها عشان متخرّبش حسابك.' };
        return finish();
      });
    }
    data = {};
    Object.keys(o).forEach(function (k) { if (k.charAt(0) !== '_') data[k] = o[k]; });
    return Promise.resolve(finish());

    function finish() {
      if (Object.keys(data).length === 0) return { ok: false, why: 'النسخة فاضية، مفيش فيها بيانات.' };
      var bad = null;
      Object.keys(data).some(function (k) {
        var s = typeof data[k] === 'string' ? data[k] : null;
        if (s && s.trim().charAt(0) === '{') { try { JSON.parse(s); } catch (e) { bad = k; return true; } }
        return false;
      });
      if (bad) return { ok: false, why: 'فيه بيانات تالفة جوه النسخة. مش هسترجعها.' };
      var bits = [];
      if (o._ver) bits.push('إصدار ' + o._ver);
      if (o._at) bits.push('متخزنة ' + o._at);
      bits.push(Object.keys(data).length + ' بيان');
      return { ok: true, data: data, photo: photo, describe: 'النسخة سليمة ✓ — ' + bits.join('، ') + '.' };
    }
  }
  function safetySave() {
    var list = lsJson('_safety', []);
    return exportBackup().then(function (txt) {
      list.unshift({ at: stamp(), text: txt });
      while (list.length > 3) list.pop();
      putJson('_safety', list);
      return true;
    }).catch(function () { return false; });
  }
  function applyRestore(data, photo) {
    LS.keys().forEach(function (k) { if (k.charAt(0) !== '_') LS.del(k); });
    Object.keys(data).forEach(function (k) {
      var v = data[k];
      if (typeof v === 'boolean') LS.set(k, v ? 'true' : 'false');
      else LS.set(k, String(v));
    });
    if (photo) LS.set('_photo_b64', photo);
  }

  /* ================= مشاركة وتنزيل ================= */
  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
  }
  function canShareFiles(file) {
    try { return !!(navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) { return false; }
  }
  function deliver(blob, filename, okMsg) {
    var file;
    try { file = new File([blob], filename, { type: blob.type }); } catch (e) { file = null; }
    if (file && canShareFiles(file)) {
      return navigator.share({ files: [file] }).then(function () { }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        downloadBlob(blob, filename);
        toast(okMsg || 'الملف نزل على جهازك');
      });
    }
    downloadBlob(blob, filename);
    toast(okMsg || 'الملف نزل على جهازك');
  }
  function shareText(text) {
    if (navigator.share) {
      return navigator.share({ text: text }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        return copyText(text);
      });
    }
    return copyText(text);
  }
  function copyText(text) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('الملخص اتنسخ، الزقه في واتساب'); } catch (e) { toast('مش قادر أنسخ'); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { toast('الملخص اتنسخ، الزقه في واتساب'); }, fallback);
    }
    fallback();
    return Promise.resolve();
  }

  /* صورة الملخص — نفس تصميم makeSummaryBitmap */
  function summaryCanvas(s, withMoney) {
    var W = 1080;
    var rows = [
      ['عدد أيام الشغل', s.days, 'يوم'],
      ['الساعات العادية', s.normal, 'ساعة'],
      ['السهر', s.ot, 'ساعة']
    ];
    if (withMoney) {
      rows.push(['إجمالي المستحق', s.total, 'جنيه']);
      if (s.adv && s.adv !== '0.00') rows.push(['السلف والخصومات', s.adv, 'جنيه']);
      rows.push(['الصافي المستحق', s.net, 'جنيه']);
    }
    var headerH = 220, rowH = 190, gap = 24, top = headerH + 200;
    var cardH = rows.length * rowH + (rows.length - 1) * gap;
    var H = top + cardH + 190;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var c = cv.getContext('2d');
    c.fillStyle = '#F3F5F8'; c.fillRect(0, 0, W, H);
    c.fillStyle = '#1E3A8A'; c.fillRect(0, 0, W, headerH);
    c.textAlign = 'center'; c.fillStyle = '#FFFFFF';
    c.font = '800 84px Tajawal, sans-serif';
    c.fillText('حساب اليومية', W / 2, 140);
    c.fillStyle = '#1E3A8A'; c.font = '700 56px Tajawal, sans-serif';
    c.fillText(s.label, W / 2, headerH + 95);
    c.fillStyle = '#555555'; c.font = '400 44px Tajawal, sans-serif';
    if (s.who) c.fillText(s.who, W / 2, headerH + 160);
    rows.forEach(function (r, i) {
      var y = top + i * (rowH + gap);
      var isTotal = withMoney && i === rows.length - 1;
      c.fillStyle = isTotal ? '#1E3A8A' : '#FFFFFF';
      roundRect(c, 60, y, W - 120, rowH, 36); c.fill();
      if (!isTotal) { c.strokeStyle = '#DCE6FF'; c.lineWidth = 3; roundRect(c, 60, y, W - 120, rowH, 36); c.stroke(); }
      c.textAlign = 'right'; c.fillStyle = isTotal ? '#FFFFFF' : '#1E3A8A';
      c.font = '700 54px Tajawal, sans-serif';
      c.fillText(r[0], W - 110, y + rowH / 2 + 19);
      c.textAlign = 'left'; c.fillStyle = isTotal ? '#FFC93C' : '#111111';
      c.font = '800 76px Tajawal, sans-serif';
      c.fillText(r[1], 110, y + rowH / 2 + 26);
      var vw = c.measureText(r[1]).width;
      c.font = '400 40px Tajawal, sans-serif';
      c.fillStyle = isTotal ? '#DCE6FF' : '#777777';
      c.fillText(r[2], 110 + vw + 20, y + rowH / 2 + 26);
    });
    c.textAlign = 'center'; c.fillStyle = '#888888'; c.font = '400 36px Tajawal, sans-serif';
    c.fillText('تم إنشاؤها بواسطة تطبيق حساب اليومية', W / 2, H - 70);
    return cv;
  }
  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }
  function canvasBlob(cv) {
    return new Promise(function (res) { cv.toBlob(function (b) { res(b); }, 'image/png'); });
  }

  /* صفحة جدول الأيام للـPDF */
  function rowsCanvas(label, rows) {
    var W = 1240, H = 1754;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var c = cv.getContext('2d');
    c.fillStyle = '#FFFFFF'; c.fillRect(0, 0, W, H);
    c.textAlign = 'right'; c.direction = 'rtl';
    c.fillStyle = '#1E3A8A'; c.font = '700 44px Tajawal, sans-serif';
    c.fillText('تفاصيل أيام المدة - ' + label, W - 60, 100);
    c.fillStyle = '#000000'; c.font = '700 34px Tajawal, sans-serif';
    c.fillText('اليوم | الحالة | ساعات | المستحق', W - 60, 175);
    c.fillStyle = '#222222'; c.font = '400 32px Tajawal, sans-serif';
    var y = 245;
    rows.forEach(function (r) { c.fillText(String(r).split('|').join('  |  '), W - 60, y); y += 40; });
    return cv;
  }

  /* PDF بسيط: كل صفحة صورة JPEG */
  function buildPdf(canvases) {
    var enc = new TextEncoder();
    var chunks = [], len = 0;
    function push(x) {
      var b = (typeof x === 'string') ? enc.encode(x) : x;
      chunks.push(b); len += b.length;
    }
    var offsets = {};
    var pageW = 595.28, pageH = 841.89;
    var n = canvases.length;
    var imgs = canvases.map(function (cv) {
      var data = cv.toDataURL('image/jpeg', 0.88).split(',')[1];
      var bin = atob(data), arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return { w: cv.width, h: cv.height, bytes: arr };
    });
    push('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');
    function obj(num, dict, stream) {
      offsets[num] = len;
      push(num + ' 0 obj\n');
      if (stream) {
        push(dict.replace('>>', '/Length ' + stream.length + ' >>') + '\n');
        push('stream\n'); push(stream); push('\nendstream\nendobj\n');
      } else {
        push(dict + '\nendobj\n');
      }
    }
    var kids = [];
    for (var i = 0; i < n; i++) kids.push((3 + i * 3) + ' 0 R');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + n + ' >>');
    for (var p = 0; p < n; p++) {
      var pageNum = 3 + p * 3, contentNum = pageNum + 1, imgNum = pageNum + 2;
      var im = imgs[p];
      var scale = Math.min(pageW / im.w, pageH / im.h);
      var dw = (im.w * scale).toFixed(2), dh = (im.h * scale).toFixed(2);
      var dx = ((pageW - im.w * scale) / 2).toFixed(2), dy = ((pageH - im.h * scale) / 2).toFixed(2);
      obj(pageNum, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pageW + ' ' + pageH +
        '] /Resources << /XObject << /Im0 ' + imgNum + ' 0 R >> >> /Contents ' + contentNum + ' 0 R >>');
      var content = 'q ' + dw + ' 0 0 ' + dh + ' ' + dx + ' ' + dy + ' cm /Im0 Do Q';
      obj(contentNum, '<< >>', enc.encode(content));
      obj(imgNum, '<< /Type /XObject /Subtype /Image /Width ' + im.w + ' /Height ' + im.h +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode >>', im.bytes);
    }
    var maxObj = 2 + n * 3;
    var xrefStart = len;
    push('xref\n0 ' + (maxObj + 1) + '\n0000000000 65535 f \n');
    for (var o = 1; o <= maxObj; o++) {
      var off = String(offsets[o] || 0);
      while (off.length < 10) off = '0' + off;
      push(off + ' 00000 n \n');
    }
    push('trailer\n<< /Size ' + (maxObj + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefStart + '\n%%EOF\n');
    var out = new Uint8Array(len), pos = 0;
    chunks.forEach(function (ch) { out.set(ch, pos); pos += ch.length; });
    return new Blob([out], { type: 'application/pdf' });
  }

  function shareSummaryImage(s, withMoney, filename) {
    var cv = summaryCanvas(s, withMoney);
    return canvasBlob(cv).then(function (blob) { return deliver(blob, filename || 'hasab-summary.png'); });
  }
  function shareSummaryPdf(s, filename) {
    var pages = [summaryCanvas(s, true)];
    var chunk = [];
    s.pdfRows.forEach(function (r) {
      chunk.push(r);
      if (chunk.length === 40) { pages.push(rowsCanvas(s.label, chunk)); chunk = []; }
    });
    if (chunk.length) pages.push(rowsCanvas(s.label, chunk));
    var blob = buildPdf(pages);
    return deliver(blob, filename || 'hasab-summary.pdf');
  }
  function shareCsv(s, filename) {
    var blob = new Blob([s.csv], { type: 'text/csv;charset=utf-8' });
    return deliver(blob, filename || 'hasab-days.csv');
  }

  /* ================= واجهة عامة للنواة ================= */
  window.App = {
    C: C, S: S, LS: LS, state: state, ICONS: ICONS,
    esc: esc, svg: svg, iconText: iconText, toast: toast,
    monthName: monthName, dowName: dowName, dowShort: dowShort,
    loadStatuses: loadStatuses, saveStatuses: saveStatuses,
    loadStrings: loadStrings, saveStrings: saveStrings, loadBools: loadBools, saveBools: saveBools,
    readAdvances: readAdvances, writeAdvances: writeAdvances, advancesTotal: advancesTotal,
    savedPeriods: savedPeriods, writeSavedPeriods: writeSavedPeriods, savePeriodMarker: savePeriodMarker,
    resolveWage: resolveWage, loadRules: loadRules, buildCalc: buildCalc,
    openModal: openModal, closeModal: closeModal, modalOpen: modalOpen, confirmDialog: confirmDialog, pickTime: pickTime,
    openCalc: openCalc, summaryCanvas: summaryCanvas, buildPdf: buildPdf, rowsCanvas: rowsCanvas, summaryForTest: null,
    shareText: shareText, copyText: copyText, shareSummaryImage: shareSummaryImage, shareSummaryPdf: shareSummaryPdf,
    shareCsv: shareCsv, downloadBlob: downloadBlob, exportBackup: exportBackup, checkBackup: checkBackup,
    safetySave: safetySave, applyRestore: applyRestore, lsJson: lsJson, putJson: putJson
  };
})();
/* حساب اليومية — نسخة الويب: الهيكل، الرئيسية، الأيام */
(function () {
  'use strict';
  var A = window.App, C = A.C, S = A.S, st = A.state;
  var esc = A.esc, svg = A.svg, money = C.money, h1 = C.h1;

  var LOOK = {
    UNSET: { bg: '#F1F4F8', accent: '#77839A', sym: '•' },
    ABSENT: { bg: '#FFE2E2', accent: '#C62828', sym: '✕' },
    WORK: { bg: '#DBF2E3', accent: '#1B7F3B', sym: '✓' },
    OT: { bg: '#E9E2FB', accent: '#5B3EC8', sym: '☾' },
    HALF: { bg: '#FFEDC7', accent: '#B26A00', sym: '½' },
    EARLY: { bg: '#FFE3CC', accent: '#C2410C', sym: '◷' },
    FRI2: { bg: '#D8E6FF', accent: '#1251B5', sym: '×2' }
  };
  function look(status) {
    if (status === S.ABSENT) return LOOK.ABSENT;
    if (status === S.WORK) return LOOK.WORK;
    if (status === S.LATE || status === S.LATE12 || status === S.LATE3 || status === S.OTX) return LOOK.OT;
    if (status === S.HALF) return LOOK.HALF;
    if (status === S.EARLY) return LOOK.EARLY;
    return LOOK.UNSET;
  }

  /* ---------- حسابات الصفحة ---------- */
  function calc() { return A.buildCalc(st.y, st.m, st.period); }
  function totals(c) { return c.totals(); }
  function labelFor(y, m, p) { return C.periodLabel(p, y, m, A.monthName(y, m)); }
  function whoText() {
    var n = A.LS.get('profile_name') || '';
    var age = A.LS.get('profile_age') || '';
    var job = A.LS.get('profile_job') || '';
    return [n, age ? age + ' سنة' : '', job].filter(function (x) { return x; }).join(' - ');
  }
  function advFor(y, m, p) {
    if (p === 0) {
      var a = A.advancesTotal(A.readAdvances(y, m, 1)) + A.advancesTotal(A.readAdvances(y, m, 2));
      if (a > 0) return a;
      return C.num(A.LS.get('adv_' + C.ymKey(y, m) + '_p0')) || 0;
    }
    var list = A.readAdvances(y, m, p);
    if (list.length) return A.advancesTotal(list);
    return C.num(A.LS.get('adv_' + C.ymKey(y, m) + '_p' + p)) || 0;
  }
  function isSaved(y, m, p) {
    return A.savedPeriods().some(function (o) { return o.y === y && o.m === m && o.p === p; });
  }
  function periodClosed(c) {
    var len = C.monthLen(c.y, c.m);
    var endDay = c.period === 1 ? Math.min(15, len) : len;
    var end = new Date(c.y, c.m - 1, endDay, 23, 59, 59);
    return new Date() > end || isSaved(c.y, c.m, c.period);
  }
  function nowPeriod() { return new Date().getDate() <= 15 ? 1 : 2; }

  function warnings(c, t, adv) {
    var out = [];
    var zero = t.days.some(function (d) { return c.dayWage(d) <= 0; });
    if (zero) out.push('اليومية لسه صفر، فكل الحساب هيطلع صفر. اكتبها من كارت الشهر.');
    var big = t.days.some(function (d) { return c.dayWage(d) > 3000; });
    if (big) out.push('اليومية أكبر من ٣٠٠٠ جنيه. لو الرقم مش صح، صحّحه.');
    var today = new Date();
    var missing = t.days.filter(function (d) {
      return (c.statuses[d] || S.UNSET) === S.UNSET && new Date(c.y, c.m - 1, d) < new Date(today.getFullYear(), today.getMonth(), today.getDate());
    }).length;
    if (missing > 0) out.push(missing + ' يوم عدّوا من غير تسجيل. علّمهم غياب لو مكنتش شغال، عشان الحساب يبقى مظبوط.');
    var noTime = t.days.filter(function (d) {
      var s = c.statuses[d] || S.UNSET;
      return (s === S.OTX || s === S.EARLY) && C.parseHour(c.times[d]) === null;
    }).length;
    if (noTime > 0) out.push(noTime + ' يوم مسجّلين سهر من غير وقت انصراف، فالسهر مش محسوب. اضغط على اليوم واختار الساعة.');
    var friLate = t.days.filter(function (d) {
      return c.isFriday(d) && (c.statuses[d] || S.UNSET) === S.WORK && (C.parseHour(c.times[d]) || 0) > c.rules.otStart;
    }).length;
    if (friLate > 0) out.push(friLate + ' جمعة فيها انصراف بعد 5. مفيش قاعدة سهر للجمعة، فاليوم بيتحسب يوم كامل.');
    if (adv > t.periodTotal && adv > 0) out.push('السلف (' + money(adv) + ') أكتر من المستحق (' + money(t.periodTotal) + ')، فالصافي بالسالب.');
    return out;
  }

  /* ---------- عناصر مشتركة ---------- */
  function periodChips() {
    var len = C.monthLen(st.y, st.m);
    var opts = [[1, '1 - 15'], [2, '16 - ' + len], [0, 'الشهر كله']];
    return '<div class="btns">' + opts.map(function (o) {
      return '<button class="btn ' + (st.period === o[0] ? '' : 'outline') + ' small" data-act="period" data-p="' + o[0] + '" style="min-height:44px">' + o[1] + '</button>';
    }).join('') + '</div>';
  }
  function closePeriodBlock(c, t) {
    var saved = isSaved(c.y, c.m, c.period);
    var anyDay = t.days.some(function (d) { return (c.statuses[d] || S.UNSET) !== S.UNSET; });
    var longOt = t.days.filter(function (d) { return c.otHours(d) > 8; });
    return '<button class="btn block" data-act="closePeriod" ' + (anyDay && !saved ? '' : 'disabled') + '>' +
      (saved ? 'المدة دي محفوظة خلاص' : 'إنهاء المدة وحفظها') + '</button>' +
      '<div class="hint">بيحفظ المدة زي ما هي، وينقلك على المدة اللي بعدها، وتلاقيها في التقارير.</div>' +
      (longOt.length ? '<div class="small err">' + svg('alert') + ' سهر طويل في يوم ' + longOt.join(', ') + ': راجع ساعة الانصراف، السهر بيتحسب بالساعة والنص.</div>' : '');
  }
  function warnBlock(list) {
    if (!list.length) return '';
    return '<div class="warn"><h3>' + svg('alert') + ' تنبيهات</h3>' + list.map(function (w) { return '<div>• ' + esc(w) + '</div>'; }).join('') + '</div>';
  }
  function bars(values, labels) {
    var mx = Math.max.apply(null, values.concat([1]));
    var minPos = values.filter(function (v) { return v > 0; }).reduce(function (a, b) { return Math.min(a, b); }, Infinity);
    if (minPos === Infinity) minPos = 0;
    var zoom = minPos > 0 && (mx - minPos) / mx < 0.35;
    var base = zoom ? minPos * 0.85 : 0;
    var html = '<div class="bars">';
    values.forEach(function (v) {
      var pct = Math.max(0, Math.min(1, (v - base) / (mx - base))) * 100;
      html += '<div class="b" title="' + esc(h1(v)) + '"><i style="height:' + pct.toFixed(1) + '%"></i></div>';
    });
    html += '</div>';
    if (labels) html += '<div class="row between tiny muted"><span>' + esc(labels[0]) + '</span><span>' + esc(labels[1]) + '</span><span>' + esc(labels[2]) + '</span></div>';
    return html;
  }
  function miniBarChart(items) {
    if (!items.length) return '';
    var mx = Math.max.apply(null, items.map(function (i) { return i[1]; }).concat([1]));
    var minPos = items.map(function (i) { return i[1]; }).filter(function (v) { return v > 0; }).reduce(function (a, b) { return Math.min(a, b); }, Infinity);
    if (minPos === Infinity) minPos = 0;
    var base = (minPos > 0 && mx > minPos * 1.001 && (mx - minPos) / mx < 0.35) ? minPos * 0.85 : 0;
    var span = Math.max(1e-9, mx - base);
    var html = '<div class="barchart">';
    items.forEach(function (it) {
      var v = it[1];
      var hh = Math.max(0, Math.min(1, (v - base) / span)) * 100;
      var shown = v <= 0 ? '-' : (v >= 1000 ? (v / 1000).toFixed(1).replace('.0', '') + ' ألف' : String(Math.round(v)));
      html += '<div class="col"><div class="v">' + shown + '</div><div class="track"><i style="height:' + hh.toFixed(1) + '%"></i></div><div class="lab">' + esc(it[0]) + '</div></div>';
    });
    html += '</div>';
    if (base > 0) html += '<div class="tiny muted">المقياس بيبدأ من ' + Math.round(base) + ' مش من صفر</div>';
    return html;
  }
  function summaryLines(rows) {
    return rows.map(function (r) {
      var v = money(r[1]);
      return '<div class="kv"><span>' + esc(r[0]) + '</span><span' + (r[2] ? ' style="font-weight:700"' : '') + '>' + (v.charAt(0) === '-' ? '\u2066' + v + '\u2069' : v) + ' جنيه</span></div>';
    }).join('');
  }

  /* ---------- الهيدر ---------- */
  function renderHeader() {
    var c = calc(), t = totals(c);
    document.documentElement.setAttribute('data-theme', st.dark ? 'dark' : 'light');
    var themeColor = document.querySelector('meta[name=theme-color]');
    if (themeColor) themeColor.setAttribute('content', '#1E3A8A');
    document.getElementById('salaryCard').innerHTML =
      '<div class="salarycard">' +
      '<div class="top"><div><div class="lbl">إجمالي المرتب</div><div class="sub">' + esc(labelFor(c.y, c.m, c.period)) + '</div></div>' +
      '<div class="total">' + money(t.periodTotal) + ' جنيه</div></div>' +
      '<div class="tiles">' +
      '<div class="tile"><div class="k">الأيام</div><div class="v">' + h1(t.daysWorked) + '</div><div class="u">يوم</div></div>' +
      '<div class="tile"><div class="k">الساعات</div><div class="v">' + h1(t.normalHours) + '</div><div class="u">ساعة</div></div>' +
      '<div class="tile"><div class="k">ساعات السهر</div><div class="v">' + h1(t.totalOt) + '</div><div class="u">ساعة</div></div>' +
      '</div></div>';

    var today = new Date();
    var viewingOld = !(st.y === today.getFullYear() && st.m === today.getMonth() + 1) || (st.period !== 0 && st.period !== nowPeriod());
    document.getElementById('oldBanner').innerHTML = viewingOld ?
      '<div class="oldbanner">' + svg('alert') + '<span class="grow">بتشوف مدة قديمة: ' + esc(labelFor(c.y, c.m, c.period)) + '</span>' +
      '<button data-act="backToCurrent">المدة الحالية</button></div>' : '';

    document.getElementById('themeBtn').innerHTML = svg(st.dark ? 'sun' : 'moon');
    document.getElementById('calcBtn').innerHTML = svg('calc');
    document.getElementById('themeBtn').onclick = function () {
      st.dark = !st.dark;
      A.LS.set('dark_mode', st.dark ? 'true' : 'false');
      render();
    };
    document.getElementById('calcBtn').onclick = A.openCalc;

    var tabs = [['home', 'الرئيسية'], ['days', 'الأيام'], ['report', 'التقارير'], ['settings', 'الإعدادات']];
    var bar = document.getElementById('tabbar');
    bar.querySelectorAll('button').forEach(function (b, i) {
      b.innerHTML = svg(tabs[i][0]) + '<span>' + tabs[i][1] + '</span>';
      b.className = st.tab === i ? 'on' : '';
      b.onclick = function () {
        if (st.tab === i) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
        st.scroll[st.tab] = window.scrollY;
        st.tab = i;
        render();
        window.scrollTo(0, st.scroll[i] || 0);
      };
    });
  }

  /* ---------- الرئيسية ---------- */
  function screenHome() {
    var c = calc(), t = totals(c);
    var adv = advFor(c.y, c.m, c.period);
    var html = '';

    var name = A.LS.get('profile_name') || '';
    var age = A.LS.get('profile_age') || '';
    var job = A.LS.get('profile_job') || '';
    var photo = A.LS.get('_photo_b64');
    html += '<div class="card tight"><div class="row" data-act="profile" style="cursor:pointer">' +
      (photo ? '<img src="' + esc(photo) + '" alt="" style="width:56px;height:56px;border-radius:50%;object-fit:cover">'
        : '<div style="width:56px;height:56px;border-radius:50%;background:linear-gradient(135deg,#2563EB,#1E3A8A);display:grid;place-items:center;color:#fff">' + svg('check') + '</div>') +
      '<div class="grow">' +
      (name ? '<div style="font-weight:800">' + esc(name) + '</div>' +
        ((job || age) ? '<div class="small muted">' + esc([job, age ? age + ' سنة' : ''].filter(function (x) { return x; }).join(' · ')) + '</div>' : '')
        : '<div style="font-weight:800">أهلاً بيك</div><div class="small muted">اضغط وضيف اسمك وصورتك</div>') +
      '</div>' + svg('edit') + '</div></div>';

    // تسجيل النهارده
    var today = new Date();
    if (c.y === today.getFullYear() && c.m === today.getMonth() + 1) {
      var d = today.getDate();
      var cur = c.statuses[d] || S.UNSET;
      var isFri = c.isFriday(d);
      html += '<div class="card"><h3>' + svg('check') + ' سجّل النهارده</h3>' +
        '<div class="hint">' + d + ' ' + esc(A.monthName(c.y, c.m)) + ' - ' + A.dowName(c.y, c.m, d) + '. ضغطة واحدة، والضغط تاني بيشيل الحالة.</div>' +
        '<div class="row between"><b' + (cur === S.UNSET ? ' class="muted"' : ' style="color:var(--primary)"') + '>' +
        esc(cur === S.UNSET ? 'لسه مش مسجّل' : C.dayLabel(cur, c.times[d], c.rules)) + '</b>' +
        (cur !== S.UNSET ? '<b>' + money(c.amount(d)) + ' جنيه</b>' : '') + '</div>' +
        '<div class="chips">' +
        [[S.WORK, 'يوم كامل'], [S.HALF, 'نص يوم'], [S.ABSENT, 'غياب'], [S.EARLY, 'انصراف بدري']].map(function (o) {
          return '<button class="chip ' + (cur === o[0] ? 'on' : '') + '" data-act="quick" data-s="' + o[0] + '">' + o[1] + '</button>';
        }).join('') +
        (isFri ? '' : '<button class="chip ' + (cur === S.OTX ? 'on' : '') + '" data-act="quick" data-s="' + S.OTX + '">سهر</button>') +
        '</div>' +
        '<div class="tiny muted">' + (isFri ? 'النهارده جمعة، فمفيش سهر. اليوم بيتحسب كامل.' : 'السهر بيتحسب لما تحدد وقت الانصراف من صفحة الأيام.') + '</div></div>';
    }

    html += '<div class="card tight">' + periodChips() + closePeriodBlock(c, t) + '</div>';

    var absentN = t.days.filter(function (d) { return (c.statuses[d] || S.UNSET) === S.ABSENT; }).length;
    html += '<div class="card tight" style="gap:10px">' +
      '<div class="stats">' +
      '<div class="stat"><div class="k">الحضور</div><div class="v" style="color:#16A34A">' + h1(t.daysWorked) + '</div></div>' +
      '<div class="stat"><div class="k">الغياب</div><div class="v" style="color:' + (absentN > 0 ? '#DC2626' : 'var(--onvar)') + '">' + absentN + '</div></div>' +
      '<div class="stat"><div class="k">السهر ساعة</div><div class="v" style="color:#3B82F6">' + h1(t.totalOt) + '</div></div>' +
      '<div class="stat"><div class="k">السلف</div><div class="v" style="color:#EA580C">' + Math.round(adv) + '</div></div>' +
      '</div>' +
      '<div class="btns"><button class="btn" data-act="tab" data-i="1">' + svg('plus') + ' سجّل يوم</button>' +
      '<button class="btn outline" data-act="tab" data-i="2">' + svg('wallet') + ' سلفة</button></div></div>';

    // تقدم المرتب
    var vals = t.days.map(function (d) { return c.amount(d); });
    html += '<div class="card"><h3>' + svg('trend') + ' تقدّم المرتب خلال الفترة</h3>';
    if (vals.every(function (v) { return v <= 0; })) {
      html += '<div class="empty"><div>' + svg('trend') + '</div><div><b>مفيش أيام متسجلة في المدة دي</b>أول يوم تسجّله هيظهر هنا كعمود، وتقدر تقارن أيامك جنب بعض.</div></div>';
    } else {
      var mx = Math.max.apply(null, vals.concat([1]));
      var minPos = vals.filter(function (v) { return v > 0; }).reduce(function (a, b) { return Math.min(a, b); }, Infinity);
      if (minPos === Infinity) minPos = 0;
      var base = (minPos > 0 && (mx - minPos) / mx < 0.35) ? minPos * 0.85 : 0;
      html += bars(vals, ['يوم ' + t.days[0], base > 0 ? 'المقياس من ' + Math.round(base) + ' لـ ' + Math.round(mx) + ' جنيه' : 'أعلى يوم: ' + Math.round(mx) + ' جنيه', 'يوم ' + t.days[t.days.length - 1]]);
    }
    html += '</div>';

    // كارت الشهر واليومية
    var wageText = A.resolveWage(c.y, c.m, st.period === 0 ? 1 : st.period);
    var wageNum = C.num(wageText) || 0;
    var r = c.rules;
    html += '<div class="card"><h3>' + svg('calendar') + ' الشهر</h3>' +
      '<div class="row"><button class="btn outline small" data-act="month" data-d="-1">السابق</button>' +
      '<div class="grow center" style="font-weight:700">' + esc(A.monthName(c.y, c.m)) + '</div>' +
      '<button class="btn outline small" data-act="month" data-d="1">التالي</button></div>' +
      '<div class="row"><button class="btn outline small" data-act="year" data-d="-1">سنة قبل</button>' +
      '<div class="grow center" style="font-weight:700">سنة ' + c.y + '</div>' +
      '<button class="btn outline small" data-act="year" data-d="1">سنة بعد</button></div>' +
      '<div class="field"><label>اليومية بالجنيه (للفترة المختارة)</label>' +
      '<input type="text" inputmode="decimal" id="wageInput" data-inp="wage" value="' + esc(wageText) + '" ' + (st.period === 0 ? 'disabled' : '') + '></div>' +
      '<div class="small" style="font-weight:700">أجر الساعة = اليومية ÷ ' + h1(r.hours) + ' = ' + money(wageNum / r.hours) + ' جنيه</div>' +
      '<div class="tiny muted">سهر ٨ = ' + money(wageNum + C.otFixed(20, r) * r.otMult * wageNum / r.hours) +
      ' | سهر ١٢ = ' + money(wageNum + C.otFixed(24, r) * r.otMult * wageNum / r.hours) +
      ' | سهر ٣ = ' + money(wageNum + C.otFixed(27, r) * r.otMult * wageNum / r.hours) + '</div>' +
      '<div class="tiny muted">لكل فترة (١-١٥ و١٦-آخر الشهر) يومية مستقلة. لو غيّرتها بتتغير الفترة دي بس، وأي فترة تانية اتسجل فيها أيام قبل كده بتفضل زي ما هي. الفترة الجديدة بتبدأ بيومية اللي قبلها.</div></div>';

    // ملخص المرتب
    var closed = periodClosed(c);
    var friNormal = t.days.filter(function (d) { return c.isFriday(d) && !c.fridayQualified(d) && c.full(c.statuses[d] || S.UNSET); }).length;
    var countFri = t.days.filter(function (d) { return c.fridayQualified(d) && (c.statuses[d] || S.UNSET) === S.WORK; }).length;
    var countHalf = t.days.filter(function (d) { return (c.statuses[d] || S.UNSET) === S.HALF; }).length;
    var countEarly = t.days.filter(function (d) { return (c.statuses[d] || S.UNSET) === S.EARLY; }).length;
    html += '<div class="hero"><h3>' + svg('wallet') + ' ملخص المرتب</h3>' +
      '<div style="font-weight:700">' + (closed ? 'الفترة خلصت (' : 'الفترة لسه شغالة (') + esc(labelFor(c.y, c.m, c.period)) + ')</div>' +
      '<div class="big">هتستلم: ' + money(t.periodTotal) + ' جنيه</div>' +
      (closed ? '<button class="btn block" data-act="nextPeriod">' + (st.period === 0 ? 'ابدأ الشهر اللي بعده' : 'ابدأ الفترة اللي بعدها') + '</button>' : '') +
      '<div>حضرت ' + h1(t.daysWorked) + ' أيام</div>' +
      '<div>جمعة عادية: ' + friNormal + ' &nbsp; جمع مضاعفة: ' + countFri + '</div>' +
      '<div>إجمالي ساعات السهر: ' + h1(t.totalOt) + ' ساعة</div>' +
      '<div>إجمالي ساعات العمل: ' + h1(t.normalHours) + ' ساعة</div>' +
      '<div>نص يوم: ' + countHalf + ' &nbsp; انصراف بدري: ' + countEarly + '</div>' +
      '<div class="tiny">الفترة دي بس، من غير الفترة التانية.</div></div>';

    // التحليل المالي
    var an = C.analyticsOf(c, adv, t);
    html += '<div class="card"><h3>' + svg('chart') + ' التحليل المالي</h3>' +
      '<div class="hint">أرقام الفترة المختارة، محسوبة من نفس الحاسبة اللي بتحسب المرتب.</div>' +
      '<div class="stats">' +
      '<div class="stat"><div class="k">نسبة الحضور</div><div class="v">' + an.attendancePercent + '%</div></div>' +
      '<div class="stat"><div class="k">متوسط اليوم</div><div class="v">' + Math.round(an.averagePerAttendedDay) + ' ج</div></div></div>' +
      '<div class="stats">' +
      '<div class="stat"><div class="k">أيام الغياب</div><div class="v">' + an.absentDays + '</div></div>' +
      '<div class="stat"><div class="k">أيام غير مسجلة</div><div class="v">' + an.unrecordedDays + '</div></div></div>' +
      '<div class="stats">' +
      '<div class="stat"><div class="k">ساعات السهر</div><div class="v">' + h1(an.overtimeHours) + '</div></div>' +
      '<div class="stat"><div class="k">أيام محسوبة</div><div class="v">' + h1(an.attendedDays) + '</div></div></div>' +
      '<div class="sep"></div>' +
      summaryLines([['الدخل قبل السلف', an.gross], ['السلف والخصومات', an.advances], ['الصافي', an.net, true]]) +
      '</div>';

    html += warnBlock(warnings(c, t, adv));
    return html;
  }

  /* ---------- الأيام ---------- */
  function screenDays() {
    var c = calc(), t = totals(c);
    var html = '';
    html += '<div class="card tight">' + periodChips() + closePeriodBlock(c, t) + '</div>';

    // التقويم
    var len = C.monthLen(c.y, c.m);
    var lead = (C.isoDow(c.y, c.m, 1) + 1) % 7; // السبت أول الأسبوع
    var cells = [];
    for (var i = 0; i < lead; i++) cells.push(0);
    for (var d = 1; d <= len; d++) cells.push(d);
    var dows = ['سبت', 'أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'];
    var cal = '<div class="cal">' + dows.map(function (x) { return '<div class="dow">' + x + '</div>'; }).join('');
    cells.forEach(function (d) {
      if (!d) { cal += '<div class="empty"></div>'; return; }
      var s = c.statuses[d] || S.UNSET;
      var isFri2 = s === S.WORK && c.fridayQualified(d);
      var lk = isFri2 ? LOOK.FRI2 : look(s);
      var p2 = d > 15;
      var cls = 'cell' + (p2 ? ' p2' : '') + (s !== S.UNSET ? ' set' : '') + (st.selDay === d ? ' sel' : '');
      var style = s === S.UNSET ? '' : 'background:' + lk.accent + ';';
      cal += '<button class="' + cls + '" style="' + style + '" data-act="cal" data-d="' + d + '">' + d +
        (isFri2 ? '<span class="x2">×2</span>' : '') + '<span class="mk"></span></button>';
    });
    cal += '</div>';
    var selInfo = '';
    if (st.selDay) {
      var sd = st.selDay;
      var sst = c.statuses[sd] || S.UNSET;
      var arrTxt = C.parseHour(c.arrivals[sd]) !== null ? ' · وصلت ' + C.clockMin(C.parseHour(c.arrivals[sd])) : '';
      selInfo = '<div class="sep"></div><div style="font-weight:600">يوم ' + sd + ' - ' + A.dowName(c.y, c.m, sd) + ': ' +
        esc(C.dayLabel(sst, c.times[sd], c.rules)) + arrTxt + '</div>' +
        '<div class="small muted">المستحق: ' + money(t.days.indexOf(sd) >= 0 ? c.amount(sd) : 0) + ' جنيه' +
        (t.days.indexOf(sd) < 0 ? ' (خارج الفترة المختارة)' : '') + '</div>';
    }
    html += '<div class="card"><h3>' + svg('calendar') + ' ' + esc(A.monthName(c.y, c.m)) + '</h3>' + cal +
      '<div class="legend"><span><i style="background:var(--tint1);border-color:var(--mark1)"></i>الفترة الأولى 1 - 15</span>' +
      '<span><i style="background:var(--tint2);border-color:var(--mark2)"></i>الفترة الثانية 16 - ' + len + '</span></div>' + selInfo + '</div>';

    // رسم ساعات العمل
    var hrs = t.days.filter(function (d) { return c.workHours(d) > 0; }).slice(-12).map(function (d) { return [String(d), c.workHours(d)]; });
    if (hrs.length) {
      var avg = hrs.reduce(function (a, b) { return a + b[1]; }, 0) / hrs.length;
      html += '<div class="card"><h3>' + svg('chart') + ' ساعات العمل اليومية</h3>' +
        '<div class="hint">آخر ' + hrs.length + ' يوم فيه شغل، والطول على قد الساعات. متوسط اليوم ' + avg.toFixed(1) + ' ساعة.</div>' +
        miniBarChart(hrs) + '</div>';
    }

    // الفلتر
    var FILTERS = [['ALL', 'الكل'], ['ATTENDED', 'حضور'], ['ABSENT', 'غياب'], ['OVERTIME', 'سهر'], ['UNRECORDED', 'غير مسجل']];
    function match(f, s) {
      if (f === 'ALL') return true;
      if (f === 'ATTENDED') return s !== S.UNSET && s !== S.ABSENT;
      if (f === 'ABSENT') return s === S.ABSENT;
      if (f === 'OVERTIME') return s === S.OTX || s === S.LATE || s === S.LATE12 || s === S.LATE3;
      return s === S.UNSET;
    }
    var shown = t.days.filter(function (d) { return match(st.filter, c.statuses[d] || S.UNSET); });
    html += '<div class="card tight"><h3>' + svg('calendar') + ' أيام الفترة</h3><div class="chips">' +
      FILTERS.map(function (f) {
        return '<button class="chip ' + (st.filter === f[0] ? 'on' : '') + '" data-act="filter" data-f="' + f[0] + '">' + f[1] + '</button>';
      }).join('') + '</div>' +
      (st.filter !== 'ALL' ? '<div class="tiny muted">عرض ' + shown.length + ' من ' + t.days.length + ' يوم</div>' : '') + '</div>';

    // مفتاح الحالات
    html += '<div class="card tight"><div class="legend2">' +
      [['يوم عادي', LOOK.WORK.accent], ['سهر', LOOK.OT.accent], ['غياب', LOOK.ABSENT.accent], ['نص يوم', LOOK.HALF.accent], ['انصراف بدري', LOOK.EARLY.accent], ['جمعة بيومين ×2', LOOK.FRI2.accent]]
        .map(function (x) { return '<span><b style="background:' + x[1] + '"></b>' + x[0] + '</span>'; }).join('') +
      '</div></div>';

    // كروت الأيام
    shown.forEach(function (d) {
      var s = c.statuses[d] || S.UNSET;
      var bonus = c.fridayQualified(d) && s === S.WORK;
      var lk = (c.isFriday(d) && c.fridayQualified(d) && (s === S.WORK || s === S.EARLY)) ? LOOK.FRI2 : look(s);
      var accent = lk.accent;
      var bg = 'color-mix(in srgb, ' + accent + ' ' + (st.dark ? 16 : 10) + '%, var(--surface))';
      var border = st.selDay === d ? 'var(--primary)' : 'color-mix(in srgb, ' + accent + ' 45%, transparent)';
      var arr = C.parseHour(c.arrivals[d]);
      var cut = c.lateCut(d);
      var byCar = c.carDelay[d] === true;
      html += '<div class="day" style="background:' + bg + ';border-color:' + border + '" id="daycard-' + d + '">' +
        '<div class="head">' +
        '<div class="dot" style="background:' + accent + '">' + esc(lk.sym) + '</div>' +
        '<div class="grow"><div class="ttl">' + d + ' - ' + A.dowName(c.y, c.m, d) + '</div>' +
        '<div class="amt' + (bonus ? ' bonus' : '') + '">' + money(c.amount(d)) + ' جنيه' + (bonus ? '  ×2' : '') + '</div>' +
        (c.isFriday(d) && s === S.WORK && !bonus ? '<div class="tiny muted">محتاجة ٦ أيام كاملة قبلها عشان تتضاعف</div>' : '') +
        '</div>' +
        '<button class="pick" style="border-color:' + accent + ';color:' + accent + '" data-act="dayopt" data-d="' + d + '">' +
        esc(C.dayLabel(s, c.times[d], c.rules)) + '</button></div>' +
        '<div class="foot">' +
        (cut > 0 ? '<span class="err small">خصم تأخير ' + money(cut) + '</span>' : '') +
        '<span class="grow"></span>' +
        (arr !== null ? '<span class="small muted">وصلت ' + C.clockMin(arr) + '</span><button class="mini" data-act="arrclear" data-d="' + d + '">' + svg('close') + '</button>' : '') +
        '<button class="mini" data-act="arr" data-d="' + d + '">' + svg('clock') + '</button>' +
        '</div>' +
        (arr !== null && arr - c.rules.shiftStart > 1e-9 ?
          '<div class="row"><button class="car' + (byCar ? ' on' : '') + '" data-act="car" data-d="' + d + '">' + svg('car') + ' التأخير بسبب العربية</button>' +
          (byCar ? '<span class="small" style="color:var(--primary)">بدون خصم</span>' : '') + '</div>' : '') +
        (c.isFriday(d) && (s === S.WORK || s === S.LATE || s === S.LATE12 || s === S.LATE3 || s === S.HALF || s === S.EARLY) ?
          '<div class="frierow"><span class="grow">الشركة حسبت الجمعة ضعف (×2)</span>' +
          '<label class="switch"><input type="checkbox" data-inp="fri" data-d="' + d + '" ' + (c.fridayQualified(d) ? 'checked' : '') + '><span></span></label></div>' : '') +
        '</div>';
    });

    html += '<div class="card"><div class="note">ملاحظة: قدام كل يوم اختار ساعة الانصراف. 5 م = يوم كامل. سهر = كل ساعة كاملة بعد الساعة 5 بتتحسب بساعة ونص (السهر متاح من السبت للخميس، والجمعة بيخلص 5). الانصراف قبل 5 = اليومية ÷ 8 × ساعات الشغل الفعلية (من 8 لـ 12 و من 1 لـ 5، وساعة الغدا من 12 لـ 1 مش بتتحسب). نص يوم = نص اليومية. الجمعة بتتضاعف بس لو السبت للخميس كلهم كاملين (انصراف 5 م أو سهر، من غير نص يوم ولا انصراف قبل 5 ولا غياب)، وبعدها نص يوم الجمعة = يوم واحد. غير كده الجمعة بيوم واحد، ونص يوم الجمعة = نص يوم.<br><br>الجمعة تُحسب في الفترة اللي فيها تاريخها، وتتضاعف حتى لو أيام الأسبوع اللي قبلها في الفترة التانية.</div></div>';

    return html;
  }

  /* ---------- الرسم ---------- */
  function render() {
    renderHeader();
    var view = document.getElementById('view');
    var html = st.tab === 0 ? screenHome() : st.tab === 1 ? screenDays() : '';
    if (html) view.innerHTML = html;
    if (window.App.screenReports && st.tab === 2) view.innerHTML = window.App.screenReports();
    if (window.App.screenSettings && st.tab === 3) view.innerHTML = window.App.screenSettings();
    if (window.App.afterRender) window.App.afterRender();
  }

  window.App.render = render;
  window.App.look = look;
  window.App.LOOK = LOOK;
  window.App.calcNow = calc;
  window.App.totalsOf = totals;
  window.App.labelFor = labelFor;
  window.App.whoText = whoText;
  window.App.advFor = advFor;
  window.App.isSaved = isSaved;
  window.App.periodClosed = periodClosed;
  window.App.nowPeriod = nowPeriod;
  window.App.periodChips = periodChips;
  window.App.closePeriodBlock = closePeriodBlock;
  window.App.warnBlock = warnBlock;
  window.App.miniBarChart = miniBarChart;
  window.App.summaryLines = summaryLines;
  window.App.warnList = warnings;
})();
/* حساب اليومية — نسخة الويب: التقارير والإعدادات */
(function () {
  'use strict';
  var A = window.App, C = A.C, S = A.S, st = A.state;
  var esc = A.esc, svg = A.svg, money = C.money, h1 = C.h1;

  /* ---------- التقارير ---------- */
  function screenReports() {
    var c = A.calcNow(), t = A.totalsOf(c);
    var adv = A.advFor(c.y, c.m, c.period);
    var html = '<div class="card tight">' + A.periodChips() + A.closePeriodBlock(c, t) + '</div>';

    var closed = A.periodClosed(c);
    var friNormal = t.days.filter(function (d) { return c.isFriday(d) && !c.fridayQualified(d) && c.full(c.statuses[d] || S.UNSET); }).length;
    var countFri = t.days.filter(function (d) { return c.fridayQualified(d) && (c.statuses[d] || S.UNSET) === S.WORK; }).length;
    var countHalf = t.days.filter(function (d) { return (c.statuses[d] || S.UNSET) === S.HALF; }).length;
    var countEarly = t.days.filter(function (d) { return (c.statuses[d] || S.UNSET) === S.EARLY; }).length;
    html += '<div class="hero"><h3>' + svg('wallet') + ' ملخص المرتب</h3>' +
      '<div style="font-weight:700">' + (closed ? 'الفترة خلصت (' : 'الفترة لسه شغالة (') + esc(A.labelFor(c.y, c.m, c.period)) + ')</div>' +
      '<div class="big">هتستلم: ' + money(t.periodTotal) + ' جنيه</div>' +
      (closed ? '<button class="btn block" data-act="nextPeriod">' + (st.period === 0 ? 'ابدأ الشهر اللي بعده' : 'ابدأ الفترة اللي بعدها') + '</button>' : '') +
      '<div>حضرت ' + h1(t.daysWorked) + ' أيام</div>' +
      '<div>جمعة عادية: ' + friNormal + ' &nbsp; جمع مضاعفة: ' + countFri + '</div>' +
      '<div>إجمالي ساعات السهر: ' + h1(t.totalOt) + ' ساعة</div>' +
      '<div>إجمالي ساعات العمل: ' + h1(t.normalHours) + ' ساعة</div>' +
      '<div>نص يوم: ' + countHalf + ' &nbsp; انصراف بدري: ' + countEarly + '</div>' +
      '<div class="tiny">الفترة دي بس، من غير الفترة التانية.</div></div>';

    // تصفية المدة
    var otSum = 0;
    t.days.forEach(function (d) { if (c.otHours(d) > 0) otSum += Math.max(0, c.amountRaw(d) - c.dayWage(d)); });
    var baseSum = t.days.reduce(function (a, d) { return a + c.amountRaw(d); }, 0) - otSum;
    var cutSum = Math.max(0, baseSum + otSum - t.periodTotal);
    var fullDays = t.days.filter(function (d) { return c.full(c.statuses[d] || S.UNSET); }).length;
    html += '<div class="card"><h3>' + svg('calc') + ' تصفية المدة</h3>' +
      '<div class="hint">الأرقام اللي بتفرق في القبض، من غير أي تواريخ.</div>' +
      A.summaryLines([['الأيام (' + fullDays + ' يوم)', baseSum], ['السلف', -adv], ['الخصومات', -cutSum], ['السهر', otSum]]) +
      '<div class="sep"></div>' + A.summaryLines([['الصافي', t.periodTotal - adv, true]]) + '</div>';

    // راجعلي القبض
    html += reconCard();

    // المدد المحفوظة
    html += savedPeriodsCard();

    // الدخل حسب الشهر
    var hist = [];
    for (var b = 5; b >= 0; b--) {
      var mm = C.addMonths(c.y, c.m, -b);
      var p1 = A.buildCalc(mm.y, mm.m, 1).totals().periodTotal;
      var p2 = A.buildCalc(mm.y, mm.m, 2).totals().periodTotal;
      hist.push([A.monthName(mm.y, mm.m).split(' ')[0], p1 + p2]);
    }
    html += '<div class="card"><h3>' + svg('trend') + ' الدخل حسب الشهر</h3>' +
      '<div class="hint">آخر ٦ شهور، كل شهر = الفترتين مع بعض من نفس الحاسبة.</div>' +
      A.miniBarChart(hist);
    var curM = hist[hist.length - 1], prevM = hist[hist.length - 2];
    if (curM && prevM) {
      if (prevM[1] > 0) {
        var diff = curM[1] - prevM[1];
        html += '<div class="small muted">الشهر اللي فات: ' + Math.round(prevM[1]) + ' جنيه — الفرق ' + (diff >= 0 ? '+' : '-') + Math.round(Math.abs(diff)) + ' جنيه</div>';
      } else {
        html += '<div class="small muted">الشهر اللي فات مكنش فيه دخل مسجّل، فمفيش حاجة نقارن بيها.</div>';
      }
    }
    var best = hist.reduce(function (a, x) { return x[1] > a[1] ? x : a; }, ['', 0]);
    if (best[1] > 0) html += '<div class="small muted">أعلى شهر: ' + esc(best[0]) + ' — ' + Math.round(best[1]) + ' جنيه</div>';
    html += '</div>';

    // توزيع أيام الفترة
    var ds = t.days.map(function (d) { return c.statuses[d] || S.UNSET; });
    var parts = [
      ['شغل', ds.filter(function (s) { return s === S.WORK || s === S.EARLY; }).length, 'var(--primary)'],
      ['سهر', ds.filter(function (s) { return s === S.OTX || s === S.LATE || s === S.LATE12 || s === S.LATE3; }).length, 'var(--secondary)'],
      ['نص يوم', ds.filter(function (s) { return s === S.HALF; }).length, 'var(--tertiary)'],
      ['غياب', ds.filter(function (s) { return s === S.ABSENT; }).length, 'var(--error)'],
      ['غير مسجل', ds.filter(function (s) { return s === S.UNSET; }).length, 'var(--line)']
    ];
    var tot = ds.length;
    html += '<div class="card"><h3>' + svg('chart') + ' توزيع أيام الفترة</h3>' +
      '<div class="hint">كل يوم في الفترة داخل خانة واحدة، والمجموع ' + tot + ' يوم.</div>' +
      '<div class="splitbar">' + parts.filter(function (p) { return p[1] > 0; }).map(function (p) {
        return '<i style="width:' + (p[1] * 100 / tot).toFixed(2) + '%;background:' + p[2] + '"></i>';
      }).join('') + '</div>' +
      '<div class="legend2">' + parts.map(function (p) {
        return '<span><b style="background:' + p[2] + '"></b>' + p[0] + ' ' + p[1] + '</span>';
      }).join('') + '</div></div>';

    // سجل الحضور
    var logged = t.days.filter(function (d) { return (c.statuses[d] || S.UNSET) !== S.UNSET; }).sort(function (a, b) { return b - a; });
    html += '<div class="card"><h3>' + svg('list') + ' سجل الحضور</h3>' +
      '<div class="hint">كل يوم مسجّل في الفترة: الدخول والخروج والساعات والمستحق.</div>';
    if (!logged.length) {
      html += '<div class="empty"><div>' + svg('list') + '</div><div><b>مفيش أيام مسجلة</b>سجّل أول يوم من صفحة الأيام، وهيظهر هنا بتفاصيله.</div></div>';
    } else {
      html += '<table class="tbl"><tr><th>اليوم</th><th>الحالة</th><th>ساعات</th><th>المستحق</th></tr>';
      logged.forEach(function (d) {
        var s = c.statuses[d] || S.UNSET;
        var inn = C.parseHour(c.arrivals[d]);
        var out = C.parseHour(c.times[d]);
        var extra = [inn !== null ? 'من ' + C.clockMin(inn) : '', out !== null ? 'لـ ' + C.clockMin(out) : ''].filter(function (x) { return x; }).join(' ');
        html += '<tr><td><b>' + d + '</b></td><td>' + esc(C.STATUS_LABEL[s]) +
          (extra ? '<div class="tiny muted">' + extra + '</div>' : '') + '</td><td class="n">' + h1(c.workHours(d)) +
          '</td><td class="n">' + money(c.amount(d)) + '</td></tr>';
      });
      html += '</table><div class="tiny muted">إجمالي المسجل: ' + logged.length + ' يوم · ' +
        h1(logged.reduce(function (a, d) { return a + c.workHours(d); }, 0)) + ' ساعة عمل</div>';
    }
    html += '</div>';

    // تفاصيل الفترة
    var absentN = t.days.filter(function (d) { return (c.statuses[d] || S.UNSET) === S.ABSENT; }).length;
    html += '<div class="card"><h3>' + svg('list') + ' تفاصيل الفترة</h3>' +
      A.summaryLines([
        ['أيام العمل', t.daysWorked], ['ساعات السهر', t.totalOt], ['إجمالي المستحق', t.periodTotal],
        ['السلف والخصومات', adv], ['الصافي', t.periodTotal - adv, true]
      ]) +
      '<div class="kv"><span>جمعة مضاعفة</span><span>' + countFri + '</span></div>' +
      '<div class="kv"><span>غياب</span><span>' + absentN + ' يوم</span></div></div>';

    // السلف والمشاركة
    html += advancesAndShare(c, t, adv);

    html += A.warnBlock(window.App.warnList ? window.App.warnList(c, t, adv) : []);
    return html;
  }

  function reconCard() {
    var c = A.calcNow();
    var saved = A.savedPeriods();
    var pick = st.reconPick;
    var rc = c, ry = c.y, rm = c.m, rp = st.period;
    if (pick) {
      var parts = pick.split('-');
      var y = parseInt(parts[0], 10), m = parseInt(parts[1], 10), p = parseInt(parts[2], 10);
      if (y && m && p) { ry = y; rm = m; rp = p; rc = A.buildCalc(y, m, p); }
    }
    var rt = A.totalsOf(rc);
    var rAdvList = A.readAdvances(ry, rm, rp);
    var rAdv = rAdvList.length ? A.advancesTotal(rAdvList) : (C.num(A.LS.get('adv_' + C.ymKey(ry, rm) + '_p' + rp)) || 0);
    var paidKey = 'paid_' + C.ymKey(ry, rm) + '_p' + rp;
    var paidText = A.LS.get(paidKey) || '';
    var tol = C.num(A.LS.get('rec_tolerance')) || 0;
    var paid = C.num(paidText);
    var netDue = rt.periodTotal - rAdv;
    var otSum = 0;
    rt.days.forEach(function (d) { if (rc.otHours(d) > 0) otSum += Math.max(0, rc.amountRaw(d) - rc.dayWage(d)); });
    var baseSum = rt.days.reduce(function (a, d) { return a + rc.amountRaw(d); }, 0) - otSum;
    var cutSum = Math.max(0, baseSum + otSum - rt.periodTotal);
    var workedDays = rt.days.filter(function (d) { return rc.full(rc.statuses[d] || S.UNSET); });
    var lateDays = rt.days.filter(function (d) { return rc.lateCut(d) > 0; });
    var otDays = rt.days.filter(function (d) { return rc.otHours(d) > 0; });

    var html = '<div class="card"><h3>' + svg('calc') + ' راجعلي القبض</h3>' +
      '<div class="hint">اختار المدة اللي عايز تراجعها، اكتب المبلغ اللي الشركة دفعته، والتطبيق يفكّك الفرق.</div>' +
      '<div class="tiny" style="font-weight:700">المدة اللي بتراجعها</div><div class="chips">' +
      '<button class="chip ' + (pick ? '' : 'on') + '" data-act="recon" data-key="">المدة الحالية</button>';
    saved.slice().reverse().forEach(function (o) {
      var key = o.y + '-' + o.m + '-' + o.p;
      var len = C.monthLen(o.y, o.m);
      html += '<button class="chip ' + (pick === key ? 'on' : '') + '" data-act="recon" data-key="' + key + '">' +
        C.periodRangeLabel(o.p, len) + ' ' + esc(A.monthName(o.y, o.m)) + '</button>';
    });
    html += '</div>';
    if (pick) {
      html += '<div class="tiny muted">بتراجع مدة محفوظة: ' + esc(A.labelFor(ry, rm, rp)) + '. الأرقام بتتحسب من أيام المدة دي، مش من المدة اللي شغال عليها.</div>';
    }
    html += '<div class="field"><label>المبلغ اللي استلمته (جنيه)</label>' +
      '<input type="text" inputmode="decimal" data-inp="paid" data-key="' + paidKey + '" value="' + esc(paidText) + '"></div>';
    html += '<div class="small" style="font-weight:700">الأيام المحسوبة (' + workedDays.length + ')</div>';
    if (!workedDays.length) html += '<div class="small muted">مفيش أيام محسوبة في الفترة دي.</div>';
    workedDays.forEach(function (d) {
      html += '<div class="tiny">' + d + ' ' + A.dowShort(ry, rm, d) + ' - ' + esc(C.dayLabel(rc.statuses[d] || S.UNSET, rc.times[d], rc.rules)) + ': ' + money(rc.amount(d)) + ' جنيه</div>';
    });
    if (lateDays.length) {
      html += '<div class="small" style="font-weight:700">خصومات التأخير (' + lateDays.length + ')</div>';
      lateDays.forEach(function (d) {
        html += '<div class="tiny err">' + d + ': وصلت ' + esc(rc.arrivals[d] || '') + ' - خصم ' + money(rc.lateCut(d)) + ' جنيه' +
          (rc.carDelay[d] === true ? ' (بسبب العربية)' : '') + '</div>';
      });
    }
    if (otDays.length) {
      html += '<div class="small" style="font-weight:700">السهر (' + otDays.length + ')</div>';
      otDays.forEach(function (d) {
        html += '<div class="tiny">' + d + ': ' + h1(rc.otHours(d)) + ' ساعة سهر - اليوم كله ' + money(rc.amount(d)) + ' جنيه</div>';
      });
    }
    if (rAdv > 0) {
      html += '<div class="small" style="font-weight:700">السلف (' + rAdvList.length + ')</div>';
      rAdvList.forEach(function (a) {
        html += '<div class="tiny">' + esc(a.date || 'من غير تاريخ') + ': ' + money(a.amount) + ' جنيه' + (a.note ? ' - ' + esc(a.note) : '') + '</div>';
      });
    }
    html += '<div class="sep"></div>' +
      A.summaryLines([['الأيام', baseSum], ['خصومات التأخير', -cutSum], ['السهر', otSum], ['المستحق', rt.periodTotal]]);
    if (rAdv > 0) html += A.summaryLines([['السلف', -rAdv]]);
    html += A.summaryLines([['الصافي المستحق', netDue, true]]) + '<div class="sep"></div>';
    if (paid === null) {
      html += '<div class="small muted">اكتب المبلغ اللي استلمته فوق، وأنا أقولك الفرق فكك.</div>';
    } else {
      var diff = paid - netDue;
      if (Math.abs(diff) <= tol + 1e-7) {
        html += '<div class="small" style="font-weight:700;color:var(--primary)">الحساب مظبوط</div>';
      } else {
        html += '<div class="small" style="font-weight:700;color:' + (diff < 0 ? 'var(--error)' : '#34D399') + '">' +
          (diff < 0 ? 'ناقص ' + money(-diff) + ' جنيه' : 'زيادة ' + money(diff) + ' جنيه') + '</div>' +
          '<div class="tiny muted">' + (diff < 0
            ? 'المدفوع أقل من الصافي المستحق. بص على الأيام اللي فوق: يمكن يوم مش متعلّم، أو خصم تأخير، أو سلفة مش مسجلة.'
            : 'المدفوع أكتر من الصافي المستحق. يمكن فيه يوم مش مسجّل، أو سلفة اتخصمتش.') + '</div>';
      }
      html += '<div class="tiny muted">الفرق = المدفوع - الصافي المستحق. الفرق المسموح ' + h1(tol) + ' جنيه، وبتغيّره من الإعدادات.</div>';
    }
    html += '</div>';
    return html;
  }

  function savedPeriodsCard() {
    var saved = A.savedPeriods();
    var html = '<div class="card"><h3>' + svg('folder') + ' المدد المحفوظة</h3>';
    if (!saved.length) {
      html += '<div class="empty"><div>' + svg('folder') + '</div><div><b>مفيش مدد محفوظة</b>من صفحة الأيام دوس «إنهاء المدة وحفظها»، وهتلاقي ملخصها هنا.</div></div></div>';
      return html;
    }
    saved.slice().reverse().forEach(function (o) {
      html += '<div class="card tight" style="background:var(--surface2);border:0">' +
        '<div style="font-weight:700">' + esc(o.label) + '</div>' +
        (o.total !== undefined ? '<div class="small">وقت الإقفال: ' + money(Number(o.total)) + ' جنيه، ' + esc(o.days || '') + ' يوم</div>' : '') +
        '<div class="tiny muted">ملخص المدة جاهز للمشاركة أو للتعديل</div>' +
        '<button class="btn outline small" data-act="openSaved" data-y="' + o.y + '" data-m="' + o.m + '" data-p="' + o.p + '">افتح المدة وأيامها</button>' +
        '<div class="btns">' +
        '<button class="btn outline small" data-act="savedShare" data-kind="pdf" data-y="' + o.y + '" data-m="' + o.m + '" data-p="' + o.p + '">PDF</button>' +
        '<button class="btn outline small" data-act="savedShare" data-kind="img" data-y="' + o.y + '" data-m="' + o.m + '" data-p="' + o.p + '">صورة</button>' +
        '<button class="btn outline small" data-act="savedShare" data-kind="txt" data-y="' + o.y + '" data-m="' + o.m + '" data-p="' + o.p + '">نص</button>' +
        '</div></div>';
    });
    html += '</div>';
    return html;
  }

  function advancesAndShare(c, t, adv) {
    var items = A.readAdvances(c.y, c.m, c.period);
    var html = '<div class="card"><h3>' + svg('wallet') + ' السلف والمشاركة</h3>';
    if (st.period === 0) {
      html += '<div style="font-weight:700">السلف في الشهر كله بتتجمع من الفترتين: ' + money(adv) + ' جنيه</div>';
    } else {
      if (items.length) {
        html += '<div class="small" style="font-weight:700">سجل السلف</div>';
        items.forEach(function (it) {
          html += '<div class="row"><span class="grow small">' + esc(it.date || 'من غير تاريخ') + ' · ' + esc(it.note || 'سلفة') + '</span>' +
            '<span class="small">' + Math.round(it.amount) + ' جنيه</span>' +
            '<button class="btn small outline" data-act="delAdv" data-id="' + it.id + '">حذف</button></div>';
        });
        html += '<div class="small" style="font-weight:700">إجمالي السلف: ' + money(adv) + ' جنيه</div>';
      } else {
        html += '<div class="field"><label>سلف / خصومات اخدتها في الفترة دي (جنيه)</label>' +
          '<input type="text" inputmode="decimal" data-inp="adv" value="' + esc(A.LS.get('adv_' + C.ymKey(c.y, c.m) + '_p' + c.period) || '') + '"></div>';
      }
      html += '<div class="row"><div class="field grow"><label>مبلغ السلفة</label><input type="text" inputmode="decimal" id="advAmt" placeholder="0"></div>' +
        '<div class="field grow"><label>التاريخ</label><input type="date" id="advDate" value="' + new Date().toISOString().slice(0, 10) + '"></div></div>' +
        '<div class="field"><label>ملاحظة</label><input type="text" id="advNote" placeholder="سلفة"></div>' +
        '<button class="btn block" data-act="addAdv">' + svg('plus') + ' أضف سلفة</button>';
    }
    html += '<div style="font-weight:700">الباقي: ' + money(t.periodTotal - adv) + ' جنيه</div>' +
      '<button class="btn block" data-act="share" data-kind="txt">' + svg('share') + ' شارك ملخص الفترة (نص)</button>' +
      '<button class="btn outline block" data-act="share" data-kind="img">' + svg('image') + ' شارك صورة: الأيام والساعات (من غير فلوس)</button>' +
      '<button class="btn block" data-act="share" data-kind="imgmoney">' + svg('image') + ' ابعته صورة على واتساب</button>' +
      '<button class="btn outline block" data-act="share" data-kind="pdf">' + svg('file') + ' ابعته PDF</button>' +
      '<button class="btn outline block" data-act="share" data-kind="csv">' + svg('chart') + ' صدّر جدول Excel (CSV)</button>' +
      '</div>';
    return html;
  }

  /* ---------- الإعدادات ---------- */
  function screenSettings() {
    var c = A.calcNow();
    var r = c.rules;
    var wage = C.num(A.resolveWage(c.y, c.m, st.period === 0 ? 1 : st.period)) || 0;
    var html = '';

    var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
    if (!standalone) {
      html += '<div class="card"><h3>' + svg('plus') + ' ضيفه على الشاشة الرئيسية</h3>' +
        '<div class="small">على الآيفون من <b>سفاري</b>: دوس زرار المشاركة (المربع اللي فيه سهم فوق) → <b>إضافة إلى الشاشة الرئيسية</b> → إضافة.</div>' +
        '<div class="tiny muted">بعد كده هتلاقي أيقونة «حساب اليومية» على شاشتك، وتفتح زي التطبيق بالظبط من غير إنترنت.</div>' +
        '<div class="small">على أندرويد من كروم: القائمة (⋮) → <b>إضافة إلى الشاشة الرئيسية</b>.</div></div>';
    }
    html += '<div class="card"><h3>' + svg('tools') + ' المظهر</h3>' +
      '<div class="btns">' +
      '<button class="btn ' + (!st.dark ? '' : 'outline') + '" data-act="theme" data-v="light">' + svg('sun') + ' فاتح</button>' +
      '<button class="btn ' + (st.dark ? '' : 'outline') + '" data-act="theme" data-v="dark">' + svg('moon') + ' داكن</button></div>' +
      '<button class="btn outline block" data-act="calc">' + svg('calc') + ' افتح الآلة الحاسبة</button>' +
      '<div class="tiny muted">حساب اليومية — نسخة الويب 7.9.0 · نفس مفاتيح البيانات والحسابات بتاعة نسخة الأندرويد.</div></div>';

    html += '<div class="card"><h3>' + svg('bell') + ' تذكير تسجيل اليوم</h3>' +
      '<div class="small muted">التذكير اليومي محتاج تطبيق مثبّت على النظام، ونسخة الويب مش بتقدر تنبّهك والتطبيق مقفول. لو محتاجه، استخدم تذكير في تطبيق التقويم على تليفونك.</div></div>';

    // نظام الشغل
    html += '<div class="card"><h3>' + svg('tools') + ' نظام الشغل</h3>' +
      '<div class="btns">' +
      '<button class="btn ' + (!r.custom ? '' : 'outline') + ' small" data-act="rulesMode" data-v="atrim" style="min-height:52px">أتريم Atrim<br>(أساسي)</button>' +
      '<button class="btn ' + (r.custom ? '' : 'outline') + ' small" data-act="rulesMode" data-v="custom" style="min-height:52px">مخصص<br>Custom</button></div>' +
      '<div class="row"><span class="grow">خصم التأخير: كل ساعة تأخير بتتخصم ساعتين</span>' +
      '<label class="switch"><input type="checkbox" data-inp="lateOn" ' + (r.lateOn ? 'checked' : '') + '><span></span></label></div>' +
      (r.lateOn ? '<div class="field"><label>سماح التأخير بالدقايق (الخصم بعد السماح بس)</label>' +
        '<input type="text" inputmode="decimal" data-inp="lateGrace" value="' + esc(A.LS.get('late_grace') || '0') + '"></div>' +
        '<div class="tiny muted">لو وصلت متأخر: كل ساعة تأخير بتتخصم ساعتين من يومك (مثلاً 9 ص = ساعتين). الدوام الأساسي 8 ص، ووقت الوصول بتسجله من الساعة الصغيرة تحت اليوم. لو التأخير بسبب العربية، اضغط «التأخير بسبب العربية» ومفيش خصم.</div>' : '');
    if (!r.custom) {
      html += '<div class="tiny muted">الحساب دلوقتي بنظام أتريم (Atrim): اليومية ÷ 8 ساعات، الدوام من 8 ص لـ 5 م بين 12 و1 الضهر راحة، السهر بساعة ونص، والجمعة بيومين لو كملت الأسبوع. ده الأساس ومش بيتغير.</div>';
    } else {
      html += '<div class="tiny muted">اكتب شروط شركتك. الساعات بتتكتب بنظام 24 (مثلا 17 = 5 م) وبتظهر تحتها بالـ 12 ساعة.</div>' +
        ruleField('ساعات اليوم الكامل', 'r_hours', '8') +
        ruleField('بداية الدوام', 'r_start', '8') +
        ruleField('بداية الراحة', 'r_lunch_from', '12') +
        ruleField('نهاية الراحة', 'r_lunch_to', '13') +
        ruleField('السهر بيبدأ بعد', 'r_ot_from', '17') +
        ruleField('معامل ساعة السهر (1.5 = ساعة ونص)', 'r_ot_mult', '1.5') +
        ruleField('أجر نص اليوم %', 'r_half', '50') +
        '<div class="row"><span class="grow">الجمعة بيومين بعد أسبوع كامل</span><label class="switch"><input type="checkbox" data-inp="r_friday" ' + (r.friday ? 'checked' : '') + '><span></span></label></div>' +
        '<div class="row"><span class="grow">الغياب بأجر (إجازة مدفوعة)</span><label class="switch"><input type="checkbox" data-inp="r_abs_paid" ' + (r.absPaid ? 'checked' : '') + '><span></span></label></div>' +
        '<div class="small" style="font-weight:600">مثال بيومية ' + money(wage) + ': أجر الساعة ' + money(wage / r.hours) + ' جنيه، ساعة السهر ' + money(wage / r.hours * r.otMult) + ' جنيه، نص اليوم ' + money(wage * r.halfPct) + ' جنيه.</div>';
    }
    html += '</div>';

    html += '<div class="card"><h3>' + svg('check') + ' قفل التطبيق</h3>' +
      '<div class="small muted">قفل البصمة مش متاح في نسخة الويب: سفاري مش بيسمح للصفحة تسأل عن بصمة أو نمط التلفون. لو التطبيق متضاف على الشاشة الرئيسية، بياناته محفوظة على تليفونك بس ومش مرفوعة على أي سيرفر.</div></div>';

    html += '<div class="card"><h3>' + svg('calc') + ' المطابقة</h3>' +
      '<div class="hint">الفرق المسموح في «راجعلي القبض» قبل ما يتقال إن الحساب مظبوط.</div>' +
      '<div class="field"><label>الفرق المسموح (جنيه)</label>' +
      '<input type="text" inputmode="decimal" data-inp="tol" value="' + esc(A.LS.get('rec_tolerance') || '0') + '"></div></div>';

    // نسخة احتياطية
    html += '<div class="card"><h3>' + svg('save') + ' نسخة احتياطية</h3>' +
      '<div class="small muted">احفظ بياناتك كلها في ملف على تليفونك، أو في رسالة لنفسك على واتساب. النسخة بتبقى معاها رقم إصدارها وتاريخها وبصمة بتتأكد قبل الاسترجاع، والنسخ القديمة بتشتغل عادي. نفس صيغة نسخة الأندرويد، فتقدر تسترجع نسخة التطبيق هنا والعكس.</div>' +
      '<button class="btn block" data-act="backupSave">' + svg('save') + ' احفظ نسخة في ملف</button>' +
      '<button class="btn outline block" data-act="backupRestoreFile">' + svg('download') + ' استرجع من ملف</button>' +
      '<button class="btn outline block" data-act="backupShare">' + svg('share') + ' احفظ نسخة في رسالة</button>' +
      '<button class="btn outline block" data-act="backupPaste">' + svg('download') + ' استرجع من نص ملزوق</button>' +
      '<input type="file" id="backupFile" accept=".txt,.json,text/plain,application/json" style="display:none">' +
      safetyRow() +
      '</div>';

    html += '<div class="credit">' +
      '<div>اعداد وتنفيذ Abdallah Hamdy</div>' +
      '<div class="links">' +
      '<a href="https://www.facebook.com/share/19AHpJvfwM/" target="_blank" rel="noopener">فيسبوك</a>' +
      '<a href="https://www.instagram.com/abdallah_hamdy2000" target="_blank" rel="noopener">إنستجرام</a>' +
      '<a href="https://wa.me/qr/DKLWS32CQHPLN1" target="_blank" rel="noopener">واتساب</a>' +
      '<a href="tel:+201149693246">اتصال</a>' +
      '</div><div>0114 969 3246</div></div>';

    return html;
  }

  function ruleField(label, key, def) {
    var v = A.LS.get(key);
    if (v === null) v = def;
    var n = C.parseHour(v);
    var suffix = (n !== null && n >= 0 && n <= 30) ? ' <span class="tiny muted">= ' + C.fmt12(n) + '</span>' : '';
    return '<div class="field"><label>' + esc(label) + suffix + '</label>' +
      '<input type="text" inputmode="decimal" data-inp="rule" data-k="' + key + '" value="' + esc(v) + '"></div>';
  }

  function safetyRow() {
    var list = A.lsJson('_safety', []);
    if (!list.length) return '';
    return '<div class="row"><span class="grow tiny muted">آخر نسخة أمان: ' + esc(list[0].at) + '</span>' +
      '<button class="btn small outline" data-act="safetyRestore">رجّع اللي قبلها</button></div>';
  }

  window.App.screenReports = screenReports;
  window.App.screenSettings = screenSettings;
  window.App.reconCard = reconCard;
  window.App.savedPeriodsCard = savedPeriodsCard;
  window.App.advancesAndShare = advancesAndShare;
})();
/* حساب اليومية — نسخة الويب: الأحداث والتشغيل */
(function () {
  'use strict';
  var A = window.App, C = A.C, S = A.S, st = A.state;
  var esc = A.esc, svg = A.svg, money = C.money;

  function saveStatusesNow() { }

  function setStatus(c, d, status, time) {
    var map = A.loadStatuses(c.y, c.m);
    map[d] = status;
    A.saveStatuses(c.y, c.m, map);
    var times = A.loadStrings('times', c.y, c.m);
    if (time) times[d] = time; else delete times[d];
    A.saveStrings('times', c.y, c.m, times);
    A.render();
  }

  function summaryFor(c, label, adv) {
    var t = A.totalsOf(c);
    var s = C.buildSummary(c, label, adv, A.whoText(), t);
    s.who = A.whoText();
    return s;
  }

  /* ---------- نافذة اختيار حالة اليوم ---------- */
  function openDayOptions(day) {
    var c = A.calcNow();
    var cur = c.statuses[day] || S.UNSET;
    var curTime = c.times[day] || null;
    var isFri = c.isFriday(day);
    var opts = C.dayOptions(!isFri, c.rules);
    var html = '<h3>يوم ' + day + ': اختار الانصراف</h3><div style="max-height:56vh;overflow:auto">';
    opts.forEach(function (o, i) {
      var on = o.status === cur && ((o.time || null) === (curTime || null));
      html += '<button class="opt ' + (on ? 'on' : '') + '" data-i="' + i + '">' + esc(o.label) + '</button>';
    });
    html += '<button class="opt" data-x="time" style="color:var(--primary);font-weight:700">⏱ وقت تاني...</button>';
    html += '</div><div class="btns" style="margin-top:8px"><button class="btn outline" data-x="cancel">إلغاء</button></div>';
    A.openModal(html, function (sheet) {
      sheet.querySelectorAll('[data-i]').forEach(function (b) {
        b.onclick = function () {
          var o = opts[parseInt(b.getAttribute('data-i'), 10)];
          A.closeModal();
          setStatus(c, day, o.status, o.time);
        };
      });
      sheet.querySelector('[data-x=cancel]').onclick = A.closeModal;
      sheet.querySelector('[data-x=time]').onclick = function () {
        A.closeModal();
        var curH = C.parseHour(curTime);
        var h = curH !== null ? Math.floor(curH) % 24 : 17;
        var mi = curH !== null ? Math.round((curH % 1) * 60) : 0;
        A.pickTime('وقت الانصراف', h, mi, function (hh, mm) {
          var ch = C.customChoice(hh, mm, isFri, c.rules);
          setStatus(c, day, ch.status, ch.time);
        });
      };
    });
  }

  /* ---------- نافذة البروفايل ---------- */
  function openProfile() {
    var name = A.LS.get('profile_name') || '';
    var age = A.LS.get('profile_age') || '';
    var job = A.LS.get('profile_job') || '';
    var photo = A.LS.get('_photo_b64') || '';
    var html = '<h3>بياناتك</h3>' +
      '<div class="row">' +
      (photo ? '<img id="pvPhoto" src="' + esc(photo) + '" alt="" style="width:64px;height:64px;border-radius:50%;object-fit:cover">'
        : '<div id="pvPhoto" style="width:64px;height:64px;border-radius:50%;background:linear-gradient(135deg,#2563EB,#1E3A8A)"></div>') +
      '<button class="btn small outline" data-x="pick">' + (photo ? 'غيّر الصورة' : 'ضيف صورتك') + '</button>' +
      (photo ? '<button class="btn small outline" data-x="del">شيل</button>' : '') +
      '<input type="file" accept="image/*" id="photoFile" style="display:none">' +
      '</div>' +
      '<div class="field"><label>الاسم</label><input type="text" id="pfName" value="' + esc(name) + '"></div>' +
      '<div class="row"><div class="field grow"><label>السن</label><input type="text" inputmode="numeric" id="pfAge" value="' + esc(age) + '"></div>' +
      '<div class="field grow"><label>الشغلانة</label><input type="text" id="pfJob" value="' + esc(job) + '"></div></div>' +
      '<div class="tiny muted">بياناتك وصورتك بتتحفظ على تليفونك بس.</div>' +
      '<div class="btns"><button class="btn outline" data-x="cancel">إلغاء</button><button class="btn" data-x="ok">حفظ</button></div>';
    A.openModal(html, function (sheet) {
      var file = sheet.querySelector('#photoFile');
      sheet.querySelector('[data-x=pick]').onclick = function () { file.click(); };
      var delBtn = sheet.querySelector('[data-x=del]');
      if (delBtn) delBtn.onclick = function () { A.LS.del('_photo_b64'); A.closeModal(); openProfile(); A.render(); };
      file.onchange = function () {
        var f = file.files && file.files[0];
        if (!f) return;
        shrinkPhoto(f).then(function (dataUrl) {
          if (!dataUrl) { A.toast('مش قادر أقرا الصورة، جرّب صورة تانية'); return; }
          A.LS.set('_photo_b64', dataUrl);
          A.render();
          A.closeModal();
          openProfile();
        });
      };
      sheet.querySelector('[data-x=cancel]').onclick = A.closeModal;
      sheet.querySelector('[data-x=ok]').onclick = function () {
        A.LS.set('profile_name', sheet.querySelector('#pfName').value.trim());
        A.LS.set('profile_age', sheet.querySelector('#pfAge').value.trim());
        A.LS.set('profile_job', sheet.querySelector('#pfJob').value.trim());
        A.closeModal();
        A.render();
      };
    });
  }

  function shrinkPhoto(file) {
    return new Promise(function (res) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var side = Math.min(img.width, img.height);
          var size = Math.min(512, side);
          var cv = document.createElement('canvas');
          cv.width = size; cv.height = size;
          var ctx = cv.getContext('2d');
          ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
          URL.revokeObjectURL(url);
          res(cv.toDataURL('image/jpeg', 0.9));
        } catch (e) { res(null); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); res(null); };
      img.src = url;
    });
  }

  /* ---------- إقفال المدة ---------- */
  function closePeriod() {
    var c = A.calcNow(), t = A.totalsOf(c);
    var adv = A.advFor(c.y, c.m, c.period);
    var unmarked = t.days.filter(function (d) { return (c.statuses[d] || S.UNSET) === S.UNSET; }).length;
    var body = '<div>المدة: ' + esc(A.labelFor(c.y, c.m, c.period)) + '</div>' +
      '<div>الإجمالي: ' + money(t.periodTotal) + ' جنيه</div>' +
      '<div>أيام محسوبة: ' + C.fmtDays(t.daysWorked) + ' يوم</div>' +
      '<div>سلف وخصومات: ' + money(adv) + ' جنيه، والصافي ' + money(t.periodTotal - adv) + ' جنيه</div>' +
      (unmarked > 0 ? '<div class="err">فيه ' + unmarked + ' يوم لسه من غير تسجيل في المدة دي.</div>' : '') +
      '<div class="tiny muted">هتتحفظ بالأرقام دي، وتقدر تفتحها وتعدلها بعدين.</div>';
    A.confirmDialog('إنهاء المدة وحفظها', body, 'احفظ وكمّل', function () {
      A.savePeriodMarker(c.y, c.m, c.period, t.periodTotal, t.daysWorked, adv);
      if (st.period === 1) { st.period = 2; }
      else { var nm = C.addMonths(c.y, c.m, 1); st.y = nm.y; st.m = nm.m; st.period = 1; }
      A.render();
      A.toast('المدة اتحفظت، ودلوقتي على المدة اللي بعدها');
    });
  }

  /* ---------- نسخ احتياطي ---------- */
  function backupSave() {
    A.exportBackup().then(function (txt) {
      var blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
      var d = new Date();
      function p(n) { return n < 10 ? '0' + n : n; }
      var name = 'yawmia-backup-' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '.txt';
      A.downloadBlob(blob, name);
      A.toast('النسخة اتحفظت في ملف');
    });
  }
  function backupShare() {
    A.exportBackup().then(function (txt) { return A.shareText(txt); });
  }
  function openRestoreText(txt) {
    var html = '<h3>استرجاع بياناتك</h3>' +
      '<div class="small muted">الصق هنا النسخة الاحتياطية اللي حفظتها (الرسالة اللي بعتّها لنفسك).</div>' +
      '<textarea id="rsText" placeholder="yawmia-backup...">' + esc(txt || '') + '</textarea>' +
      '<div id="rsMsg" class="small"></div>' +
      '<button class="btn outline block" data-x="check">افحص النسخة</button>' +
      '<div id="rsInfo" class="tiny muted"></div>' +
      '<div class="btns"><button class="btn outline" data-x="cancel">إلغاء</button>' +
      '<button class="btn" data-x="ok" disabled>استرجع</button></div>';
    var ready = null;
    A.openModal(html, function (sheet) {
      var ta = sheet.querySelector('#rsText');
      var msg = sheet.querySelector('#rsMsg');
      var info = sheet.querySelector('#rsInfo');
      var ok = sheet.querySelector('[data-x=ok]');
      sheet.querySelector('[data-x=cancel]').onclick = A.closeModal;
      sheet.querySelector('[data-x=check]').onclick = function () {
        ready = null; ok.disabled = true;
        A.checkBackup(ta.value).then(function (r) {
          if (r.ok) {
            ready = r;
            msg.className = 'small'; msg.style.color = 'var(--primary)'; msg.textContent = r.describe;
            info.textContent = 'هتسترجع البيانات دي مكان اللي في التطبيق دلوقتي. قبل الاستبدال بيتحفظ نسخة أمان من بياناتك الحالية، وتقدر ترجعها بزر واحد.';
            ok.disabled = false;
          } else {
            msg.className = 'small err'; msg.textContent = r.why;
          }
        });
      };
      ok.onclick = function () {
        if (!ready) return;
        A.safetySave().then(function () {
          A.applyRestore(ready.data, ready.photo);
          A.closeModal();
          A.toast('رجعت البيانات، بجدد الصفحة');
          setTimeout(function () { location.reload(); }, 700);
        });
      };
    });
  }

  /* ---------- مشاركة ---------- */
  function doShare(kind) {
    var c = A.calcNow();
    var adv = A.advFor(c.y, c.m, c.period);
    var s = summaryFor(c, A.labelFor(c.y, c.m, c.period), adv);
    if (kind === 'txt') return A.shareText(s.text);
    if (kind === 'img') return A.shareSummaryImage(s, false, 'hasab-days.png');
    if (kind === 'imgmoney') return A.shareSummaryImage(s, true, 'hasab-summary.png');
    if (kind === 'pdf') return A.shareSummaryPdf(s, 'hasab-summary.pdf');
    if (kind === 'csv') return A.shareCsv(s, 'hasab-days.csv');
  }
  function shareSaved(y, m, p, kind) {
    var c = A.buildCalc(y, m, p);
    var adv = A.readAdvances(y, m, p);
    var advTotal = adv.length ? A.advancesTotal(adv) : (C.num(A.LS.get('adv_' + C.ymKey(y, m) + '_p' + p)) || 0);
    var label = 'مخلص المدة ' + C.periodRangeLabel(p, C.monthLen(y, m)) + ' ' + A.monthName(y, m);
    var s = summaryFor(c, label, advTotal);
    if (kind === 'txt') return A.shareText(s.text);
    if (kind === 'img') return A.shareSummaryImage(s, true, 'hasab-summary.png');
    if (kind === 'pdf') return A.shareSummaryPdf(s, 'hasab-summary.pdf');
  }

  /* ---------- الأحداث ---------- */
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) return;
    var act = el.getAttribute('data-act');
    var c = A.calcNow();
    switch (act) {
      case 'tab':
        st.scroll[st.tab] = window.scrollY;
        st.tab = parseInt(el.getAttribute('data-i'), 10);
        A.render();
        window.scrollTo(0, 0);
        break;
      case 'theme':
        st.dark = el.getAttribute('data-v') === 'dark';
        A.LS.set('dark_mode', st.dark ? 'true' : 'false');
        A.render();
        break;
      case 'calc': A.openCalc(); break;
      case 'period':
        st.period = parseInt(el.getAttribute('data-p'), 10);
        st.selDay = 0;
        A.render();
        window.scrollTo(0, 0);
        break;
      case 'month': {
        var d = parseInt(el.getAttribute('data-d'), 10);
        var nm = C.addMonths(st.y, st.m, d);
        st.y = nm.y; st.m = nm.m; st.selDay = 0;
        A.render();
        break;
      }
      case 'year':
        st.y += parseInt(el.getAttribute('data-d'), 10);
        st.selDay = 0;
        A.render();
        break;
      case 'backToCurrent': {
        var today = new Date();
        st.y = today.getFullYear(); st.m = today.getMonth() + 1; st.period = A.nowPeriod(); st.tab = 1;
        A.render();
        window.scrollTo(0, 0);
        break;
      }
      case 'nextPeriod':
        if (st.period === 1) st.period = 2;
        else { var nx = C.addMonths(st.y, st.m, 1); st.y = nx.y; st.m = nx.m; st.period = 1; }
        A.render();
        window.scrollTo(0, 0);
        break;
      case 'profile': openProfile(); break;
      case 'quick': {
        var day = new Date().getDate();
        var cur = c.statuses[day] || S.UNSET;
        var want = el.getAttribute('data-s');
        setStatus(c, day, cur === want ? S.UNSET : want, null);
        break;
      }
      case 'dayopt': openDayOptions(parseInt(el.getAttribute('data-d'), 10)); break;
      case 'arr': {
        var dd = parseInt(el.getAttribute('data-d'), 10);
        var curA = C.parseHour(c.arrivals[dd]);
        A.pickTime('وقت الوصول', curA !== null ? Math.floor(curA) % 24 : c.rules.shiftStart, curA !== null ? Math.round((curA % 1) * 60) : 0, function (hh, mm) {
          var map = A.loadStrings('arr', c.y, c.m);
          map[dd] = hh + ':' + (mm < 10 ? '0' + mm : mm);
          A.saveStrings('arr', c.y, c.m, map);
          A.render();
        });
        break;
      }
      case 'arrclear': {
        var dcl = parseInt(el.getAttribute('data-d'), 10);
        var m2 = A.loadStrings('arr', c.y, c.m);
        delete m2[dcl];
        A.saveStrings('arr', c.y, c.m, m2);
        A.render();
        break;
      }
      case 'car': {
        var dc = parseInt(el.getAttribute('data-d'), 10);
        var cars = A.loadBools('car', c.y, c.m);
        cars[dc] = !(cars[dc] === true);
        A.saveBools('car', c.y, c.m, cars);
        A.render();
        break;
      }
      case 'filter':
        st.filter = el.getAttribute('data-f');
        A.render();
        break;
      case 'cal': {
        var ds = parseInt(el.getAttribute('data-d'), 10);
        st.selDay = ds;
        A.render();
        var card = document.getElementById('daycard-' + ds);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      }
      case 'closePeriod': closePeriod(); break;
      case 'recon':
        st.reconPick = el.getAttribute('data-key') || '';
        A.render();
        break;
      case 'openSaved': {
        st.y = parseInt(el.getAttribute('data-y'), 10);
        st.m = parseInt(el.getAttribute('data-m'), 10);
        st.period = parseInt(el.getAttribute('data-p'), 10);
        st.tab = 1;
        A.render();
        window.scrollTo(0, 0);
        break;
      }
      case 'savedShare':
        shareSaved(parseInt(el.getAttribute('data-y'), 10), parseInt(el.getAttribute('data-m'), 10),
          parseInt(el.getAttribute('data-p'), 10), el.getAttribute('data-kind'));
        break;
      case 'addAdv': {
        var amtEl = document.getElementById('advAmt');
        var dateEl = document.getElementById('advDate');
        var noteEl = document.getElementById('advNote');
        var amt = C.num(amtEl.value);
        if (amt === null || amt <= 0) { A.toast('اكتب مبلغ السلفة الأول'); break; }
        var list = A.readAdvances(c.y, c.m, st.period);
        list.push({ id: Date.now(), amount: amt, date: (dateEl.value || '').trim(), note: (noteEl.value || '').trim() });
        A.writeAdvances(c.y, c.m, st.period, list);
        A.render();
        A.toast('السلفة اتضافت');
        break;
      }
      case 'delAdv': {
        var id = Number(el.getAttribute('data-id'));
        var list2 = A.readAdvances(c.y, c.m, st.period).filter(function (x) { return x.id !== id; });
        A.writeAdvances(c.y, c.m, st.period, list2);
        A.render();
        break;
      }
      case 'share': doShare(el.getAttribute('data-kind')); break;
      case 'rulesMode':
        A.LS.set('rules_mode', el.getAttribute('data-v'));
        A.render();
        break;
      case 'backupSave': backupSave(); break;
      case 'backupShare': backupShare(); break;
      case 'backupPaste': openRestoreText(''); break;
      case 'backupRestoreFile': {
        var f = document.getElementById('backupFile');
        if (f) f.click();
        break;
      }
      case 'safetyRestore': {
        var list3 = A.lsJson('_safety', []);
        if (!list3.length) { A.toast('مفيش نسخة أمان'); break; }
        A.checkBackup(list3[0].text).then(function (r) {
          if (!r.ok) { A.toast(r.why); return; }
          A.applyRestore(r.data, r.photo);
          A.toast('رجعت بيانات ما قبل آخر استرجاع');
          setTimeout(function () { location.reload(); }, 700);
        });
        break;
      }
    }
  });

  /* تغيير القيم */
  document.addEventListener('change', function (e) {
    var el = e.target;
    if (!el || !el.getAttribute) return;
    var inp = el.getAttribute('data-inp');
    var c = A.calcNow();
    if (inp === 'wage') {
      if (st.period !== 0) A.LS.set('wage_' + C.ymKey(c.y, c.m) + '_p' + st.period, el.value.trim());
      A.render();
    } else if (inp === 'fri') {
      var d = parseInt(el.getAttribute('data-d'), 10);
      var fri = A.loadBools('fri', c.y, c.m);
      fri[d] = el.checked;
      A.saveBools('fri', c.y, c.m, fri);
      A.render();
    } else if (inp === 'paid') {
      A.LS.set(el.getAttribute('data-key'), el.value.trim());
      A.render();
    } else if (inp === 'adv') {
      A.LS.set('adv_' + C.ymKey(c.y, c.m) + '_p' + c.period, el.value.trim());
      A.render();
    } else if (inp === 'tol') {
      A.LS.set('rec_tolerance', el.value.trim());
      A.render();
    } else if (inp === 'lateOn') {
      A.LS.set('late_on', el.checked ? '1' : '0');
      A.render();
    } else if (inp === 'lateGrace') {
      A.LS.set('late_grace', el.value.trim());
      A.render();
    } else if (inp === 'r_friday') {
      A.LS.set('r_friday', el.checked ? '1' : '0');
      A.render();
    } else if (inp === 'r_abs_paid') {
      A.LS.set('r_abs_paid', el.checked ? '1' : '0');
      A.render();
    } else if (inp === 'rule') {
      A.LS.set(el.getAttribute('data-k'), el.value.trim());
      A.render();
    }
  });

  document.addEventListener('change', function (e) {
    if (e.target && e.target.id === 'backupFile') {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () { openRestoreText(String(reader.result || '')); };
      reader.readAsText(file);
      e.target.value = '';
    }
  });

  /* ---------- تشغيل ---------- */
  var hash = (location.hash || '').replace('#', '');
  if (hash === 'days') st.tab = 1;
  else if (hash === 'reports') st.tab = 2;
  else if (hash === 'settings') st.tab = 3;
  A.render();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(function () { });
  }
})();
