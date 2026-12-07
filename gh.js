// Conversa com a API do GitHub a partir da página.
// O token fica só neste navegador (localStorage) e é enviado apenas para api.github.com.
const API = 'https://api.github.com';
const LS = 'radar.github';

export function ghConfig() {
  const saved = JSON.parse(localStorage.getItem(LS) || '{}');
  // https://<dono>.github.io/<repositorio>/ -> dono/repositorio
  const m = location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i);
  const guess = m ? { owner: m[1], repo: location.pathname.split('/').filter(Boolean)[0] || `${m[1]}.github.io` } : {};
  return { owner: saved.owner || guess.owner || '', repo: saved.repo || guess.repo || '', token: saved.token || '', branch: saved.branch || 'main' };
}

export function saveGhConfig(patch) {
  const cur = JSON.parse(localStorage.getItem(LS) || '{}');
  localStorage.setItem(LS, JSON.stringify({ ...cur, ...patch }));
}

export const canWrite = () => { const c = ghConfig(); return !!(c.owner && c.repo && c.token); };

async function call(path, { method = 'GET', body, accept = 'application/vnd.github+json', raw = false } = {}) {
  const c = ghConfig();
  if (!c.token) throw new Error('Configure o token do GitHub em Ajustes.');
  const res = await fetch(`${API}/repos/${c.owner}/${c.repo}${path}`, {
    method, cache: 'no-store',
    headers: { Authorization: `Bearer ${c.token}`, Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    const err = new Error(res.status === 401 ? 'Token do GitHub inválido ou vencido.' : res.status === 403 ? `Sem permissão no GitHub: ${j.message || ''}` : res.status === 404 ? 'not_found' : `GitHub ${res.status}: ${j.message || res.statusText}`);
    err.status = res.status;
    throw err;
  }
  return raw ? res.text() : res.json();
}

const b64encode = (str) => {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

// Lê um arquivo do repositório direto pela API (sem o atraso do GitHub Pages)
export async function readRepoJson(path) {
  try {
    const txt = await call(`/contents/${path}?ref=${ghConfig().branch}`, { accept: 'application/vnd.github.raw+json', raw: true });
    return JSON.parse(txt);
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

// Altera um arquivo JSON: lê, aplica `change` e grava. Repete se alguém gravou no meio.
export async function updateRepoJson(path, change, message, fallback = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let sha;
    let cur = structuredClone(fallback);
    try {
      const meta = await call(`/contents/${path}?ref=${ghConfig().branch}`);
      sha = meta.sha;
      const txt = meta.content ? new TextDecoder().decode(Uint8Array.from(atob(meta.content.replace(/\n/g, '')), (ch) => ch.charCodeAt(0)))
        : await call(`/contents/${path}?ref=${ghConfig().branch}`, { accept: 'application/vnd.github.raw+json', raw: true });
      cur = JSON.parse(txt);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    const next = change(cur);
    try {
      await call(`/contents/${path}`, { method: 'PUT', body: { message, content: b64encode(`${JSON.stringify(next, null, 1)}\n`), sha, branch: ghConfig().branch } });
      return next;
    } catch (e) {
      if (e.status !== 409 && e.status !== 422) throw e;
    }
  }
  throw new Error(`Não consegui gravar ${path}: o arquivo mudou várias vezes. Tente de novo.`);
}

export async function dispatch(workflow, inputs = {}) {
  await call(`/actions/workflows/${workflow}/dispatches`, { method: 'POST', body: { ref: ghConfig().branch, inputs } });
}

export async function lastRun(workflow) {
  const j = await call(`/actions/workflows/${workflow}/runs?per_page=1`);
  return j.workflow_runs?.[0] || null;
}

export async function checkAccess() {
  const repo = await call('');
  return { name: repo.full_name, private: repo.private, push: !!repo.permissions?.push };
}

export const actionsUrl = () => { const c = ghConfig(); return `https://github.com/${c.owner}/${c.repo}/actions`; };
