'use strict';

/* ============================
   Constants
   ============================ */

const STORAGE_KEY = 'bizplan_v1';

const DEFAULTS = {
  price:      1500,
  sales:      100,
  varCost:    500,
  fixedCost:  50000,
  investment: 200000,
  growth:     5,
  period:     12,
};

const FIELD_RULES = [
  { id: 'price',      min: 0 },
  { id: 'sales',      min: 0,    integer: true },
  { id: 'varCost',    min: 0 },
  { id: 'fixedCost',  min: 0 },
  { id: 'investment', min: 0 },
  { id: 'growth',     min: -100, max: 1000 },
  { id: 'period',     min: 1,    max: 60, integer: true },
];

/* ============================
   Formatters
   ============================ */

const currFmt = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  maximumFractionDigits: 0,
});

const numFmt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

const fmt   = (n) => currFmt.format(n);
const fmtN  = (n) => numFmt.format(n);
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
    const input  = document.getElementById(rule.id);
    const errEl  = document.getElementById('err-' + rule.id);
    const raw    = input.value.trim();
    const error  = validateField(rule, raw);

    if (error) {
      input.classList.add('invalid');
      errEl.textContent = error;
      valid = false;
    } else {
      input.classList.remove('invalid');
      errEl.textContent = '';
      data[rule.id] = Number(raw);
    }
  }

  return valid ? data : null;
}

/* ============================
   Business Logic
   ============================ */

function calculateModel(d) {
  const rows = [];
  let cumProfit    = -d.investment;
  let breakEvenMonth = null;

  for (let i = 0; i < d.period; i++) {
    const qty        = d.sales * Math.pow(1 + d.growth / 100, i);
    const revenue    = d.price * qty;
    const varCosts   = d.varCost * qty;
    const totalCosts = varCosts + d.fixedCost;
    const profit     = revenue - totalCosts;
    cumProfit       += profit;

    if (breakEvenMonth === null && cumProfit >= 0) {
      breakEvenMonth = i + 1;
    }

    rows.push({ month: i + 1, qty, revenue, varCosts, fixedCosts: d.fixedCost, totalCosts, profit, cumProfit });
  }

  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
  const totalProfit  = rows.reduce((s, r) => s + r.profit,  0);
  const roi = d.investment > 0
    ? (totalProfit / d.investment) * 100
    : (totalProfit > 0 ? Infinity : 0);

  return { rows, totalRevenue, totalProfit, roi, breakEvenMonth };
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

function buildScales() {
  const axis = (extra = {}) => ({
    grid:   { color: '#1e293b' },
    border: { color: '#334155' },
    ticks:  {
      color: '#64748b',
      maxTicksLimit: 10,
      callback(v) {
        const abs = Math.abs(v);
        if (abs >= 1e6) return (v / 1e6).toFixed(1) + 'M';
        if (abs >= 1e3) return (v / 1e3).toFixed(0) + 'K';
        return v;
      },
    },
    ...extra,
  });
  return { x: axis({ ticks: { color: '#64748b', maxTicksLimit: 12 } }), y: axis() };
}

function initCharts() {
  Chart.defaults.font.family = 'system-ui, -apple-system, sans-serif';
  Chart.defaults.font.size   = 11;

  const common = {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 350 },
    plugins: { legend: { display: false }, tooltip: buildTooltip() },
    scales: buildScales(),
  };

  // Revenue — line
  charts.revenue = new Chart(document.getElementById('revenueChart'), {
    type: 'line',
    data: {
      labels: [],
      datasets: [{
        label: 'Выручка',
        data: [],
        borderColor: '#3b82f6',
        backgroundColor: 'rgba(59,130,246,0.08)',
        fill: true,
        tension: 0.4,
        borderWidth: 2,
        pointRadius: 3,
        pointHoverRadius: 5,
      }],
    },
    options: common,
  });

  // Profit — bars with conditional color
  charts.profit = new Chart(document.getElementById('profitChart'), {
    type: 'bar',
    data: {
      labels: [],
      datasets: [{
        label: 'Прибыль',
        data: [],
        backgroundColor: [],
        borderRadius: 3,
      }],
    },
    options: common,
  });

  // Cumulative — line with zero-line plugin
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

  charts.cumulative = new Chart(document.getElementById('cumulativeChart'), {
    type: 'line',
    data: {
      labels: [],
      datasets: [{
        label: 'Кумулятивная прибыль',
        data: [],
        borderColor: '#8b5cf6',
        backgroundColor: 'rgba(139,92,246,0.08)',
        fill: true,
        tension: 0.4,
        borderWidth: 2,
        pointRadius: 3,
        pointHoverRadius: 5,
      }],
    },
    options: {
      ...common,
      plugins: {
        legend: { display: true, labels: { color: '#94a3b8', boxWidth: 10, padding: 12, font: { size: 11 } } },
        tooltip: buildTooltip(),
      },
    },
    plugins: [zeroLinePlugin],
  });
}

function updateCharts(result) {
  const labels  = result.rows.map(r => `М${r.month}`);
  const rev     = result.rows.map(r => Math.round(r.revenue));
  const profits = result.rows.map(r => Math.round(r.profit));
  const cum     = result.rows.map(r => Math.round(r.cumProfit));

  charts.revenue.data.labels = labels;
  charts.revenue.data.datasets[0].data = rev;
  charts.revenue.update();

  charts.profit.data.labels = labels;
  charts.profit.data.datasets[0].data = profits;
  charts.profit.data.datasets[0].backgroundColor = profits.map(p =>
    p >= 0 ? 'rgba(16,185,129,0.65)' : 'rgba(239,68,68,0.65)'
  );
  charts.profit.update();

  charts.cumulative.data.labels = labels;
  charts.cumulative.data.datasets[0].data = cum;
  charts.cumulative.update();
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
  const { totalRevenue, totalProfit, roi, breakEvenMonth } = result;

  const elRevenue   = document.getElementById('m-revenue');
  const elProfit    = document.getElementById('m-profit');
  const elROI       = document.getElementById('m-roi');
  const elBreakeven = document.getElementById('m-breakeven');

  elRevenue.textContent = fmt(totalRevenue);

  elProfit.textContent  = fmt(totalProfit);
  elProfit.style.color  = totalProfit >= 0 ? 'var(--green)' : 'var(--red)';

  elROI.textContent    = fmtPct(roi);
  elROI.style.color    = roi >= 0 ? 'var(--purple)' : 'var(--red)';

  if (breakEvenMonth) {
    elBreakeven.textContent = `Месяц ${breakEvenMonth}`;
    elBreakeven.style.color = 'var(--amber)';
  } else {
    elBreakeven.textContent = 'Не достигнута';
    elBreakeven.style.color = 'var(--red)';
  }

  [elRevenue, elProfit, elROI, elBreakeven].forEach(animatePop);
}

function updateTable(result) {
  const tbody = document.getElementById('tableBody');

  if (!result.rows.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="table-empty">Нет данных</td></tr>';
    return;
  }

  tbody.innerHTML = result.rows.map(r => {
    const isBreakEven = r.month === result.breakEvenMonth;
    const rowCls   = isBreakEven ? ' class="breakeven-row"' : '';
    const profitCls = r.profit   >= 0 ? 'profit-positive' : 'profit-negative';
    const cumCls    = r.cumProfit >= 0 ? 'profit-positive' : 'profit-negative';

    return `<tr${rowCls}>
      <td>${r.month}${isBreakEven ? ' ✓' : ''}</td>
      <td>${fmtN(r.qty)}</td>
      <td>${fmt(r.revenue)}</td>
      <td>${fmt(r.varCosts)}</td>
      <td>${fmt(r.fixedCosts)}</td>
      <td>${fmt(r.totalCosts)}</td>
      <td class="${profitCls}">${fmt(r.profit)}</td>
      <td class="${cumCls}">${fmt(r.cumProfit)}</td>
    </tr>`;
  }).join('');
}

function renderAll(data) {
  const result = calculateModel(data);
  updateMetrics(result);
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

  const saved = loadData() || DEFAULTS;
  populateForm(saved);

  const initial = getFormData();
  if (initial) renderAll(initial);

  // Live recalculation as user types
  const onInput = debounce(() => {
    const data = getFormData();
    if (data) { saveData(data); renderAll(data); }
  }, 280);

  document.getElementById('bizForm').addEventListener('input', onInput);

  // Reset
  document.getElementById('resetBtn').addEventListener('click', () => {
    if (!confirm('Сбросить все данные к значениям по умолчанию?')) return;
    localStorage.removeItem(STORAGE_KEY);
    populateForm(DEFAULTS);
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
