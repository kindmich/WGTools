(() => {
  const $ = id => document.getElementById(id);
  const error = message => {
    const el = $('auth-error');
    if (!el) return;
    el.hidden = !message;
    el.textContent = message || '';
  };

  async function submit(endpoint, payload) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  $('setup-user-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    error('');
    const password = $('auth-password').value;
    if (password !== $('auth-password-repeat').value) {
      error(document.documentElement.lang === 'ru' ? 'Пароли не совпадают.' : 'Passwords do not match.');
      return;
    }
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await submit('/api/auth/setup', {username: $('auth-username').value.trim(), password});
      location.replace('/');
    } catch (e) {
      error(e.message);
      button.disabled = false;
    }
  });

  $('login-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    error('');
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await submit('/api/auth/login', {username: $('auth-username').value.trim(), password: $('auth-password').value});
      const next = new URLSearchParams(location.search).get('next');
      location.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/');
    } catch (e) {
      error(document.documentElement.lang === 'ru' && e.message === 'Invalid username or password' ? 'Неверный логин или пароль.' : e.message);
      button.disabled = false;
    }
  });
})();
