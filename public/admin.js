'use strict';

const element = id => document.getElementById(id);
const formatNumber = new Intl.NumberFormat('zh-CN');
const formatDate = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Hong_Kong'
});
const message = element('message');
const days = element('days');
let currentPage = 1;
let busy = false;

function showMessage(text) {
  message.textContent = text;
  message.hidden = !text;
}

function loggedIn(active) {
  element('login').hidden = active;
  element('dashboard').hidden = !active;
  element('logout').hidden = !active;
}

async function request(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

function row(values) {
  const result = document.createElement('tr');
  for (const value of values) {
    const cell = result.insertCell();
    cell.textContent = value;
  }
  return result;
}

function renderStats(data) {
  for (const [key, value] of Object.entries({ total: data.total, today: data.today, ...data.channels })) {
    element(key).textContent = formatNumber.format(value);
  }
  const max = Math.max(1, ...data.series.map(point => point.count));
  element('chart').replaceChildren(...data.series.map(point => {
    const bar = document.createElement('div');
    bar.className = 'day-bar';
    bar.title = `${point.date}　${formatNumber.format(point.count)} 人`;
    const fill = document.createElement('span');
    fill.style.height = point.count ? `${100 * point.count / max}%` : '1px';
    bar.append(fill);
    return bar;
  }));
  element('dailyRows').replaceChildren(...data.series.map(point => row([point.date, point.count])));
}

function renderRegistrations(data) {
  const body = element('registrations');
  body.replaceChildren(...data.rows.map(item => row([
    item.id, item.email, item.source === 'google' ? 'Google' : '邮箱',
    item.googleVerified ? '已验证' : '—', formatDate.format(item.createdAt)
  ])));
  if (!data.rows.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = 5;
    cell.textContent = '暂无预约记录';
  }
  currentPage = data.page;
  const pages = Math.max(1, Math.ceil(data.total / data.perPage));
  element('page').textContent = `${currentPage} / ${pages}`;
  element('previous').disabled = currentPage <= 1;
  element('next').disabled = currentPage >= pages;
}

async function refresh(page = currentPage) {
  if (busy) return;
  busy = true;
  days.disabled = true;
  showMessage('');
  try {
    const [stats, registrations] = await Promise.all([
      request('/api/admin/stats?days=' + days.value),
      request('/api/admin/registrations?page=' + page)
    ]);
    renderStats(stats);
    renderRegistrations(registrations);
    loggedIn(true);
  } catch (error) {
    if (error.status === 401) loggedIn(false);
    else {
      if (element('dashboard').hidden) loggedIn(false);
      showMessage('暂时无法加载预约数据。请刷新页面重试。');
    }
  } finally {
    busy = false;
    days.disabled = false;
  }
}

element('loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  const password = element('password');
  button.disabled = true;
  showMessage('');
  try {
    await request('/api/admin/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: password.value })
    });
    password.value = '';
    await refresh(1);
  } catch (error) {
    const hints = {
      401: '密码错误。',
      429: '尝试次数较多，请稍后再试。',
      503: '后台登录尚未配置。'
    };
    showMessage(hints[error.status] || '登录失败，请重试。');
  } finally {
    button.disabled = false;
  }
});

element('logout').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await request('/api/admin/logout', { method: 'POST' });
    location.reload();
  } catch (error) {
    if (error.status === 401) location.reload();
    else showMessage('退出失败，请重试。');
  } finally {
    button.disabled = false;
  }
});
days.addEventListener('change', () => refresh());
element('previous').addEventListener('click', () => refresh(currentPage - 1));
element('next').addEventListener('click', () => refresh(currentPage + 1));
refresh();
