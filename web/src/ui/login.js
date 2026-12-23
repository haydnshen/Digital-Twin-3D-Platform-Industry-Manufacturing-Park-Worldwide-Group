// 登录 / 注册弹窗(可关闭)。游客默认只读；写操作仍需后端 JWT。
import { apiBase } from '../data/data-client.js';
import { login, register } from '../data/auth-client.js';
import { openModal } from './modal.js';

export function openLogin() {
  const modal = openModal({
    title: '登录',
    html: `
      <p class="note">不登录也可浏览全部三维与数据(只读)。上传模型、厂家接入等写操作需要登录。</p>
      <div class="auth-tabs" hidden><button type="button" data-mode="login" aria-pressed="true">登录</button><button type="button" data-mode="register" aria-pressed="false">注册</button></div>
      <form data-form="login">
        <label class="field">用户名<input name="username" autocomplete="username" required /></label>
        <label class="field">密码<input name="password" type="password" autocomplete="current-password" required /></label>
        <button class="primary-btn" type="submit">登录</button>
      </form>
      <form data-form="register" hidden>
        <label class="field">用户名<input name="username" autocomplete="username" placeholder="字母/数字/下划线" required /></label>
        <label class="field">密码<input name="password" type="password" autocomplete="new-password" placeholder="至少 8 位" minlength="8" required /></label>
        <label class="field">显示名(可选)<input name="displayName" placeholder="例如：张工" /></label>
        <button class="primary-btn" type="submit">注册</button>
      </form>
      <div class="status" aria-live="polite">账号由管理员开通。</div>`,
  });
  const { body } = modal;
  const status = body.querySelector('.status');
  const show = (mode) => {
    body.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    body.querySelectorAll('[data-form]').forEach((f) => { f.hidden = f.dataset.form !== mode; });
  };
  body.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => show(b.dataset.mode)));
  // 后端允许自助注册时才显示「注册」
  fetch(`${apiBase()}/api/auth/options`).then((r) => (r.ok ? r.json() : null)).then((o) => {
    if (!o?.allowRegister) return;
    body.querySelector('.auth-tabs').hidden = false;
    status.textContent = '新注册账号默认为「只读」权限，可联系管理员提权。';
  }).catch(() => {});
  body.querySelector('[data-form="login"]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    status.textContent = '正在登录…';
    try {
      await login(apiBase(), String(f.get('username')).trim(), String(f.get('password')));
      const url = new URL(location.href);
      url.searchParams.delete('login');
      location.replace(url);
    } catch (err) {
      status.textContent = `登录失败：${err.message}`;
    }
  });
  body.querySelector('[data-form="register"]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const username = String(f.get('username')).trim();
    try {
      await register(apiBase(), { username, password: String(f.get('password')), displayName: String(f.get('displayName')).trim() });
      body.querySelector('[data-form="login"] [name="username"]').value = username;
      show('login');
      status.textContent = '注册成功，请登录。';
    } catch (err) {
      status.textContent = `注册失败：${err.message}`;
    }
  });
}
