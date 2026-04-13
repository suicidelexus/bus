'use strict';

/* ============================
   Constants
   ============================ */

const STORAGE_KEY = 'retailplan_v1';

const DEFAULTS = {
  // CAPEX
  renovation:  300000,
  furniture:   150000,
  firstStock:  500000,
  transport:    30000,
  otherCapex:   50000,
  // OPEX
  rent:        120000,
  utilities:    15000,
  marketing:    20000,
  otherOpex:    25000,
  // Revenue
  salesPerDay:      10,
  avgCheck:       3000,
  margin:           50,
  workingDays:      26,
  period:           12,
};

const SCENARIOS = {
  pessimistic: { salesMult: 0.6,  checkMult: 0.9,  marginMult: 0.9  },
  realistic:   { salesMult: 1.0,  checkMult: 1.0,  marginMult: 1.0  },
  optimistic:  { salesMult: 1.5,  checkMult: 1.1,  marginMult: 1.05 },
};

const FIELD_RULES = [
  { id: 'renovation',  min: 0 },
  { id: 'furniture',   min: 0 },
  { id: 'firstStock',  min: 0 },
  { id: 'transport',   min: 0 },
  { id: 'otherCapex',  min: 0 },
  { id: 'rent',        min: 0 },
  { id: 'utilities',   min: 0 },
  { id: 'marketing',   min: 0 },
  { id: 'otherOpex',   min: 0 },
  { id: 'salesPerDay', min: 0,  integer: true },
  { id: 'avgCheck',    min: 0 },
  { id: 'margin',      min: 1,  max: 99 },
  { id: 'workingDays', min: 1,  max: 31, integer: true },
  { id: 'period',      min: 1,  max: 60, integer: true },
];

let currentScenario = 'realistic';

/* ============================
   Formatters
   ============================ */

const currFmt = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 });
const numFmt  = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });

const fmt    = (n) => currFmt.format(n);
const fmtN   = (n) => numFmt.format(n);
const fmtPct = (n) => {
  if (!isFinite(n)) return '∞';
  return (n >= 0 ? '+' : '') + n.toFixed(1) + '%';
};

/* ============================
   Validation
   ============================ */

function validateField(rule, raw) {
  if (raw === '' || raw === null) return 'Обязательное поле';
  const v = Number(raw);
  if (isNaN(v)) return 'Введите число';
  if (v < rule.min) return `Минимум: ${rule.min}`;
  if (rule.max !== undefined && v > rule.max) return `Максимум: ${rule.max}`;
  if (rule.integer && !Number.isInteger(v)) return 'Целое число';
  return null;
}

function getFormData() {
  const data = {};
  let valid = true;

  for (const rule of FIELD_RULES) {
    const input = document.getElementById(rule.id);
    const errEl = document.getElementById('err-' + rule.id);
    const raw   = input.value.trim();
    const error = validateField(rule, raw);

    if (error) {
      input.classList.add('invalid');
      if (errEl) errEl.textContent = error;
      valid = false;
    } else {
      input.classList.remove('invalid');
      if (errEl) errEl.textContent = '';
      data[rule.id] = Number(raw);
    }
  }

  return valid ? data : null;
}

/* ============================
   Business Logic
   ============================ */

function calculateModel(d, scenarioKey = 'realistic') {
  const s = SCENARIOS[scenarioKey];

  const effSales  = d.salesPerDay * s.salesMult;
  const effCheck  = d.avgCheck    * s.checkMult;
  const effMargin = (d.margin     * s.marginMult) / 100; // decimal
  const effMarginPct = d.margin   * s.marginMult;        // for display

  const capex = d.renovation + d.furniture + d.firstStock + d.transport + d.otherCapex;
  const opex  = d.rent + d.utilities + d.marketing + d.otherOpex;

  const clientsPerMonth = effSales * d.workingDays;
  const revenue         = clientsPerMonth * effCheck;
  const grossProfit     = revenue * effMargin;
  const cogs            = revenue - grossProfit;
  const netProfit       = grossProfit - opex;

  // Break-even using BASE (not scenario) inputs so it's a stable target
  const baseRevenue = d.salesPerDay * d.workingDays * d.avgCheck;
  const baseMargin  = d.margin / 100;

  const bevenSales  = (d.workingDays > 0 && d.avgCheck > 0 && baseMargin > 0)
    ? opex / (d.workingDays * d.avgCheck * baseMargin) : 0;
  const bevenCheck  = (d.salesPerDay > 0 && d.workingDays > 0 && baseMargin > 0)
    ? opex / (d.salesPerDay * d.workingDays * baseMargin) : 0;
  const bevenMargin = baseRevenue > 0 ? (opex / baseRevenue) * 100 : 0;

  // Burn rate & runway
  const burnRate = netProfit < 0 ? -netProfit : 0;
  const runway   = burnRate > 0 ? capex / burnRate : Infinity;

  // Rent-to-revenue ratio (always base for AI analysis)
  const rentRatio = baseRevenue > 0 ? (d.rent / baseRevenue) * 100 : 0;

  // Monthly rows (flat, no growth)
  const rows = [];
  let cumCashflow = -capex;
  let breakEvenMonth = null;

  for (let i = 0; i < d.period; i++) {
    cumCashflow += netProfit;
    if (breakEvenMonth === null && cumCashflow >= 0) breakEvenMonth = i + 1;
    rows.push({ month: i + 1, revenue, cogs, grossProfit, opex, netProfit, cumCashflow });
  }

  const totalNetProfit = netProfit * d.period;
  const roi = capex > 0 ? (totalNetProfit / capex) * 100 : (totalNetProfit > 0 ? Infinity : 0);

  return {
    capex, opex,
    clientsPerMonth, revenue, cogs, grossProfit, netProfit,
    effMarginPct, effSales, effCheck,
    bevenSales, bevenCheck, bevenMargin,
    burnRate, runway,
    rentRatio, roi, totalNetProfit,
    breakEvenMonth, rows,
  };
}

/* ============================
   AI Analysis (Rule-based)
   ============================ */

function generateAIAnalysis(result, d) {
  const { netProfit, roi, runway, breakEvenMonth, rentRatio, capex, opex } = result;

  const checks = [];
  const issues = [];
  const recs   = [];

  // — Rent ratio —
  if (rentRatio > 30) {
    checks.push({ type: 'error', text: `Аренда ${rentRatio.toFixed(0)}% от выручки — критически высоко (норма: ≤ 20%)` });
    issues.push('Аренда съедает слишком большую долю выручки — главная угроза бизнесу.');
    recs.push({ title: '🏠 Пересмотрите аренду', text: 'Ищите помещение чуть менее проходное, рассмотрите субаренду или соседство с другим арендатором. Цель — аренда ≤ 15–20% выручки.' });
  } else if (rentRatio > 22) {
    checks.push({ type: 'warn', text: `Аренда ${rentRatio.toFixed(0)}% от выручки — немного выше нормы для fashion` });
  } else {
    checks.push({ type: 'ok', text: `Аренда ${rentRatio.toFixed(0)}% от выручки — в норме` });
  }

  // — Margin —
  if (d.margin < 35) {
    checks.push({ type: 'error', text: `Маржа ${d.margin}% — ниже нормы для одежды (норма: 40–60%)` });
    issues.push('Слишком низкая маржа. Прибыль с продажи не покрывает операционные расходы.');
    recs.push({ title: '📦 Повысьте маржинальность', text: 'Ищите прямых поставщиков из Китая или Турции, исключайте посредников. Собственная марка даёт маржу 60–70%. Цель: маржа ≥ 45%.' });
  } else if (d.margin >= 55) {
    checks.push({ type: 'ok', text: `Маржа ${d.margin}% — отличный показатель` });
  } else {
    checks.push({ type: 'ok', text: `Маржа ${d.margin}% — в норме для сегмента fashion` });
  }

  // — Sales per day —
  if (d.salesPerDay < 5) {
    checks.push({ type: 'error', text: `${d.salesPerDay} продаж/день — очень низкий трафик` });
    issues.push('Менее 5 продаж в день не покроют аренду даже при высоком чеке.');
    recs.push({ title: '🚶 Увеличьте трафик', text: 'Оформите яркую витрину, запустите TikTok/Instagram с примерками, раздавайте флаеры в радиусе 500м при открытии. Минимальная цель: 10 продаж/день.' });
  } else if (d.salesPerDay >= 15) {
    checks.push({ type: 'ok', text: `${d.salesPerDay} продаж/день — хороший трафик для небольшого магазина` });
  } else {
    checks.push({ type: 'ok', text: `${d.salesPerDay} продаж/день — реалистично для старта` });
  }

  // — Average check —
  if (d.avgCheck < 1500) {
    checks.push({ type: 'warn', text: `Средний чек ${fmt(d.avgCheck)} — ниже среднего по рынку` });
    recs.push({ title: '💳 Поднимите средний чек', text: 'Добавьте аксессуары (ремни, украшения, шарфы) — допродажи поднимают чек на 15–25%. Предлагайте готовые образы. Цель: чек ≥ ₽2 500.' });
  } else if (d.avgCheck >= 4000) {
    checks.push({ type: 'ok', text: `Средний чек ${fmt(d.avgCheck)} — хороший показатель` });
  } else {
    checks.push({ type: 'ok', text: `Средний чек ${fmt(d.avgCheck)} — в норме` });
  }

  // — Runway —
  const runwayMonths = runway === Infinity ? Infinity : Math.floor(runway);
  if (netProfit < 0) {
    if (runwayMonths < 3) {
      checks.push({ type: 'error', text: `Runway ${runwayMonths} мес. — критически мало до банкротства` });
      issues.push('При текущем burn rate бизнес закроется раньше, чем выйдет на окупаемость.');
      recs.push({ title: '✂️ Сократите CAPEX', text: 'Минимальный ремонт, меньше товара при открытии (дозакупка через 2–3 мес.). Цель — runway ≥ 6 мес. Лучше открыться скромно, чем закрыться досрочно.' });
    } else if (runwayMonths < 6) {
      checks.push({ type: 'warn', text: `Runway ${runwayMonths} мес. — маловато для уверенного старта` });
    } else {
      checks.push({ type: 'ok', text: `Runway ${runwayMonths} мес. — достаточно для выхода на окупаемость` });
    }
  } else {
    checks.push({ type: 'ok', text: 'Бизнес прибыльный с первого месяца — runway не критичен' });
  }

  // — Break-even —
  if (breakEvenMonth !== null) {
    if (breakEvenMonth > 24) {
      checks.push({ type: 'warn', text: `Окупаемость CAPEX — ${breakEvenMonth} мес. — высокий риск` });
      issues.push(`Долгая окупаемость (${breakEvenMonth} мес.) существенно повышает риск не вернуть вложения.`);
    } else {
      checks.push({ type: 'ok', text: `Окупаемость CAPEX — ${breakEvenMonth} мес.${breakEvenMonth <= 12 ? ' — отличный результат' : ''}` });
    }
  } else {
    checks.push({ type: 'error', text: 'CAPEX не окупается в горизонте планирования' });
    issues.push('Бизнес не возвращает стартовые вложения за выбранный период. Нужно пересмотреть модель.');
  }

  // — Generic always-shown recommendation —
  recs.push({ title: '🔄 Внедрите программу лояльности', text: 'Карта постоянного клиента (даже в Telegram-боте) увеличивает повторные покупки на 20–30%. Скидка 5% от 3-й покупки — дешевле любого платного трафика.' });

  // — Risk level —
  const errorCount = checks.filter(c => c.type === 'error').length;
  const warnCount  = checks.filter(c => c.type === 'warn').length;
  let riskLevel = 'низкий';
  let riskCls   = 'green';
  if (errorCount >= 2 || (errorCount >= 1 && warnCount >= 2)) { riskLevel = 'высокий'; riskCls = 'red'; }
  else if (errorCount >= 1 || warnCount >= 2) { riskLevel = 'средний'; riskCls = 'amber'; }

  return { checks, issues, recs, riskLevel, riskCls, isProfitable: netProfit > 0 };
}

function renderAIOutput(analysis) {
  const { checks, issues, recs, riskLevel, riskCls, isProfitable } = analysis;

  const checksHTML = checks.map(c => `
    <div class="ai-check check-${c.type}">
      <span class="check-icon">${c.type === 'ok' ? '✓' : c.type === 'warn' ? '⚠' : '✕'}</span>
      <span>${c.text}</span>
    </div>`).join('');

  const issuesSection = issues.length > 0 ? `
    <div class="ai-section">
      <div class="ai-section-title">Ключевые проблемы</div>
      ${issues.map(i => `<div class="ai-issue">⚠ ${i}</div>`).join('')}
    </div>` : '';

  const recsHTML = recs.map(r => `
    <div class="ai-rec">
      <div class="rec-title">${r.title}</div>
      <div class="rec-text">${r.text}</div>
    </div>`).join('');

  document.getElementById('aiOutput').innerHTML = `
    <div class="ai-verdict">
      <div class="verdict-badge verdict-${isProfitable ? 'profit' : 'loss'}">
        ${isProfitable ? '✓ ПРИБЫЛЬНАЯ МОДЕЛЬ' : '✕ УБЫТОЧНАЯ МОДЕЛЬ'}
      </div>
      <div class="verdict-risk risk-${riskCls}">Риск: ${riskLevel.toUpperCase()}</div>
    </div>

    <div class="ai-section">
      <div class="ai-section-title">Оценка показателей</div>
      <div class="ai-checks">${checksHTML}</div>
    </div>

    ${issuesSection}

    <div class="ai-section">
      <div class="ai-section-title">Отраслевые бенчмарки — магазин одежды (Россия)</div>
      <div class="ai-table-wrap">
        <table class="ai-table">
          <thead><tr><th>Сценарий</th><th>Прод./день</th><th>Средний чек</th><th>Маржа</th><th>Выручка / мес.</th></tr></thead>
          <tbody>
            <tr><td>Консервативный</td><td>5–8 шт.</td><td>₽1 500–2 500</td><td>40%</td><td>≈ ₽200 000</td></tr>
            <tr><td>Реалистичный</td><td>10–18 шт.</td><td>₽2 500–4 000</td><td>50%</td><td>≈ ₽650 000</td></tr>
            <tr><td>Агрессивный</td><td>20+ шт.</td><td>₽4 000–7 000</td><td>55%+</td><td>≈ ₽2 000 000+</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="ai-section">
      <div class="ai-section-title">Рекомендации</div>
      <div class="ai-recs">${recsHTML}</div>
    </div>
  `;
}

/* ============================
   Charts
   ============================ */

let charts = {};

function buildTooltip() {
  return {
    backgroundColor: '#1e293b',
    borderColor: '#334155',
    borderWidth: 1,
    titleColor: '#94a3b8',
    bodyColor: '#f1f5f9',
    padding: 10,
    callbacks: { label: (ctx) => '  ' + fmt(ctx.parsed.y) },
  };
}

function buildScales(yTickCb) {
  const tickCb = yTickCb || ((v) => {
    const abs = Math.abs(v);
    if (abs >= 1e6) return (v / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return (v / 1e3).toFixed(0) + 'K';
    return v;
  });
  return {
    x: { grid: { color: '#1e293b' }, border: { color: '#334155' }, ticks: { color: '#64748b', maxTicksLimit: 12 } },
    y: { grid: { color: '#1e293b' }, border: { color: '#334155' }, ticks: { color: '#64748b', callback: tickCb } },
  };
}

function initCharts() {
  Chart.defaults.font.family = 'system-ui, -apple-system, sans-serif';
  Chart.defaults.font.size   = 11;

  const basePlugins = { legend: { display: false }, tooltip: buildTooltip() };
  const baseOpts    = { responsive: true, maintainAspectRatio: false, animation: { duration: 350 }, plugins: basePlugins, scales: buildScales() };

  charts.revenue = new Chart(document.getElementById('revenueChart'), {
    type: 'line',
    data: { labels: [], datasets: [{ label: 'Выручка', data: [], borderColor: '#3b82f6', backgroundColor: 'rgba(59,130,246,0.08)', fill: true, tension: 0.4, borderWidth: 2, pointRadius: 3, pointHoverRadius: 5 }] },
    options: baseOpts,
  });

  charts.profit = new Chart(document.getElementById('profitChart'), {
    type: 'bar',
    data: { labels: [], datasets: [{ label: 'Чистая прибыль', data: [], backgroundColor: [], borderRadius: 3 }] },
    options: baseOpts,
  });

  const zeroLinePlugin = {
    id: 'zeroLine',
    afterDraw(chart) {
      const yScale = chart.scales.y;
      if (!yScale) return;
      const zero = yScale.getPixelForValue(0);
      if (zero < chart.chartArea.top || zero > chart.chartArea.bottom) return;
      const ctx = chart.ctx;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(chart.chartArea.left, zero);
      ctx.lineTo(chart.chartArea.right, zero);
      ctx.strokeStyle = 'rgba(239,68,68,0.55)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.restore();
    },
  };

  charts.cashflow = new Chart(document.getElementById('cashflowChart'), {
    type: 'line',
    data: { labels: [], datasets: [{ label: 'Кумулятивный cashflow', data: [], borderColor: '#8b5cf6', backgroundColor: 'rgba(139,92,246,0.08)', fill: true, tension: 0, borderWidth: 2, pointRadius: 3, pointHoverRadius: 5 }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 350 },
      plugins: { legend: { display: true, labels: { color: '#94a3b8', boxWidth: 10, padding: 12, font: { size: 11 } } }, tooltip: buildTooltip() },
      scales: buildScales(),
    },
    plugins: [zeroLinePlugin],
  });
}

function updateCharts(result) {
  const labels  = result.rows.map(r => `М${r.month}`);
  const revs    = result.rows.map(r => Math.round(r.revenue));
  const profits = result.rows.map(r => Math.round(r.netProfit));
  const cflows  = result.rows.map(r => Math.round(r.cumCashflow));

  charts.revenue.data.labels = labels;
  charts.revenue.data.datasets[0].data = revs;
  charts.revenue.update();

  charts.profit.data.labels = labels;
  charts.profit.data.datasets[0].data = profits;
  charts.profit.data.datasets[0].backgroundColor = profits.map(p =>
    p >= 0 ? 'rgba(16,185,129,0.65)' : 'rgba(239,68,68,0.65)'
  );
  charts.profit.update();

  charts.cashflow.data.labels = labels;
  charts.cashflow.data.datasets[0].data = cflows;
  charts.cashflow.update();
}

/* ============================
   UI Updates
   ============================ */

function animatePop(el) {
  el.classList.remove('updated');
  void el.offsetWidth;
  el.classList.add('updated');
}

function updateMetrics(result) {
  const { netProfit, roi, runway, effMarginPct } = result;

  const elProfit  = document.getElementById('m-profit');
  const elROI     = document.getElementById('m-roi');
  const elRunway  = document.getElementById('m-runway');
  const elMargin  = document.getElementById('m-margin');
  const elProfitH = document.getElementById('m-profit-hint');
  const elRunwayH = document.getElementById('m-runway-hint');

  elProfit.textContent = fmt(netProfit);
  elProfit.style.color = netProfit >= 0 ? 'var(--green)' : 'var(--red)';
  elProfitH.textContent = netProfit >= 0 ? 'бизнес прибыльный' : `burn rate ${fmt(-netProfit)}/мес.`;

  elROI.textContent = fmtPct(roi);
  elROI.style.color = roi >= 0 ? 'var(--purple)' : 'var(--red)';

  if (netProfit >= 0) {
    elRunway.textContent = '∞';
    elRunway.style.color = 'var(--green)';
    elRunwayH.textContent = 'прибыль с первого месяца';
  } else {
    const r = runway === Infinity ? Infinity : Math.floor(runway);
    elRunway.textContent = r === Infinity ? '∞' : `${r} мес.`;
    elRunway.style.color = r < 3 ? 'var(--red)' : r < 6 ? 'var(--amber)' : 'var(--amber)';
    elRunwayH.textContent = 'месяцев на CAPEX';
  }

  elMargin.textContent = effMarginPct.toFixed(1) + '%';

  [elProfit, elROI, elRunway, elMargin].forEach(animatePop);
}

function updateBreakeven(result) {
  document.getElementById('be-sales').textContent  = fmtN(result.bevenSales) + ' шт.';
  document.getElementById('be-check').textContent  = fmt(result.bevenCheck);
  document.getElementById('be-margin').textContent = result.bevenMargin.toFixed(1) + '%';
  document.getElementById('be-payback').textContent = result.breakEvenMonth
    ? `Месяц ${result.breakEvenMonth}` : 'Не достигнута';
}

function updateTotals(result, d) {
  document.getElementById('capex-total').textContent   = fmt(result.capex);
  document.getElementById('opex-total').textContent    = fmt(result.opex);
  document.getElementById('revenue-total').textContent = fmt(result.revenue);
}

function updateTable(result) {
  const tbody = document.getElementById('tableBody');

  tbody.innerHTML = result.rows.map(r => {
    const isBE       = r.month === result.breakEvenMonth;
    const rowCls     = isBE ? ' class="breakeven-row"' : '';
    const profitCls  = r.netProfit   >= 0 ? 'profit-positive' : 'profit-negative';
    const cashflowCls = r.cumCashflow >= 0 ? 'profit-positive' : 'profit-negative';

    return `<tr${rowCls}>
      <td>${r.month}${isBE ? ' ✓' : ''}</td>
      <td>${fmt(r.revenue)}</td>
      <td>${fmt(r.cogs)}</td>
      <td>${fmt(r.grossProfit)}</td>
      <td>${fmt(r.opex)}</td>
      <td class="${profitCls}">${fmt(r.netProfit)}</td>
      <td class="${cashflowCls}">${fmt(r.cumCashflow)}</td>
    </tr>`;
  }).join('');
}

function renderAll(data) {
  const result = calculateModel(data, currentScenario);
  updateMetrics(result);
  updateBreakeven(result);
  updateTotals(result, data);
  updateCharts(result);
  updateTable(result);
}

/* ============================
   LocalStorage
   ============================ */

function saveData(data) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch {}
}

function loadData() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch { return null; }
}

function populateForm(data) {
  for (const rule of FIELD_RULES) {
    const el = document.getElementById(rule.id);
    if (el && data[rule.id] !== undefined) el.value = data[rule.id];
  }
}

/* ============================
   Utilities
   ============================ */

function debounce(fn, ms) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}

/* ============================
   Bootstrap
   ============================ */

function init() {
  initCharts();

  // Populate form
  const saved = loadData() || DEFAULTS;
  populateForm(saved);

  // Initial render
  const initial = getFormData();
  if (initial) renderAll(initial);

  // Live recalculation
  const onInput = debounce(() => {
    const data = getFormData();
    if (data) { saveData(data); renderAll(data); }
  }, 280);
  document.addEventListener('input', onInput);

  // Scenarios
  document.querySelectorAll('.scenario-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.scenario-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentScenario = btn.dataset.scenario;
      const data = getFormData();
      if (data) renderAll(data);
    });
  });

  // Tabs
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById('panel-' + tab.dataset.tab).classList.add('active');
    });
  });

  // AI Analysis button
  document.getElementById('runAIBtn').addEventListener('click', () => {
    const data = getFormData();
    if (!data) return;
    const result   = calculateModel(data, currentScenario);
    const analysis = generateAIAnalysis(result, data);
    renderAIOutput(analysis);
  });

  // Reset
  document.getElementById('resetBtn').addEventListener('click', () => {
    if (!confirm('Сбросить все данные к значениям по умолчанию?')) return;
    localStorage.removeItem(STORAGE_KEY);
    populateForm(DEFAULTS);
    document.getElementById('aiOutput').innerHTML = '';
    const data = getFormData();
    if (data) renderAll(data);
  });

  // Help modal
  const overlay = document.getElementById('overlay');
  const openModal  = () => { overlay.setAttribute('aria-hidden', 'false'); document.body.style.overflow = 'hidden'; };
  const closeModal = () => { overlay.setAttribute('aria-hidden', 'true');  document.body.style.overflow = ''; };

  document.getElementById('helpBtn').addEventListener('click', openModal);
  document.getElementById('modalClose').addEventListener('click', closeModal);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlay.getAttribute('aria-hidden') === 'false') closeModal();
  });
}

document.addEventListener('DOMContentLoaded', init);
