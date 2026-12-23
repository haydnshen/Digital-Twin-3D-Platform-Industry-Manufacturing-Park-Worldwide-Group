const TOKEN_KEY = 'dt_auth_token';
const USER_KEY = 'dt_auth_user';

// 只认真实的 JWT：旧版遗留的 'demo-guest' 或已过期令牌一律按游客处理。
export function getAuthToken() {
  try {
    const token = localStorage.getItem(TOKEN_KEY) || '';
    if (!token) return '';
    if (token === 'demo-guest' || isExpired(token)) {
      logout();
      return '';
    }
    return token;
  } catch {
    return '';
  }
}

function isExpired(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return Number.isFinite(payload.exp) && payload.exp * 1000 < Date.now();
  } catch {
    return false; // 无法解析时交给后端判定
  }
}

export function authHeaders(extra = {}) {
  const token = getAuthToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

export function getAuthUser() {
  if (!getAuthToken()) return null;
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || 'null');
  } catch {
    return null;
  }
}

// 待改密的令牌除改密外一律被后端拒绝，不算有效的管理员登录
export const isAdmin = () => {
  const user = getAuthUser();
  return ['ADMIN', 'SUPER_ADMIN'].includes(user?.role) && !user.mustChangePassword;
};

export async function login(apiBase, username, password) {
  const res = await fetch(`${apiBase}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 401 ? '用户名或密码错误' : data.message || `服务返回 ${res.status}`);
  // 首次登录须先改密：此时的令牌只能用于改密，不保存
  if (data.user?.mustChangePassword) return data;
  localStorage.setItem(TOKEN_KEY, data.token);
  localStorage.setItem(USER_KEY, JSON.stringify(data.user || {}));
  return data;
}

export async function changePassword(apiBase, token, oldPassword, newPassword) {
  const res = await fetch(`${apiBase}/api/auth/change-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ oldPassword, newPassword }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `服务返回 ${res.status}`);
}

export async function register(apiBase, { username, password, displayName }) {
  const res = await fetch(`${apiBase}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, displayName }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || `服务返回 ${res.status}`);
  return data;
}

export function logout() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch { /* 隐私模式下忽略 */ }
}
